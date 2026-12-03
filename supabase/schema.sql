-- Onlyrooms: common room booking
-- Run this once in Supabase: Dashboard -> SQL Editor -> New query -> paste -> Run.
-- All booking rules are enforced here, in the database, so they cannot be skipped from the browser.

create extension if not exists btree_gist;

-- ---------------------------------------------------------------
-- Settings (management can change these values in Table Editor)
-- ---------------------------------------------------------------
create table if not exists public.settings (
  id int primary key default 1 check (id = 1),
  room_name text not null default 'Common Room',
  max_hours int not null default 6,          -- longest single booking
  max_active int not null default 2,         -- upcoming bookings per resident
  days_ahead int not null default 14,        -- how far ahead residents can book
  -- The building's public internet address(es), e.g. {203.0.113.10/32}.
  -- Anyone signing up from one of these networks (the Navale Wi-Fi) is approved automatically.
  -- Leave empty and every sign-up waits for management to approve it instead.
  building_networks cidr[] not null default '{}'
);
insert into public.settings (id) values (1) on conflict do nothing;
alter table public.settings add column if not exists building_networks cidr[] not null default '{}';

-- ---------------------------------------------------------------
-- Residents
-- ---------------------------------------------------------------
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null,
  first_name text not null check (char_length(btrim(first_name)) between 1 and 40),
  apartment text not null check (char_length(btrim(apartment)) between 1 and 12),
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  is_admin boolean not null default false,
  created_at timestamptz not null default now()
);
-- one active account per apartment (studios are single occupancy)
create unique index if not exists one_account_per_apartment
  on public.profiles (lower(btrim(apartment))) where status <> 'rejected';

-- ---------------------------------------------------------------
-- Bookings (resident bookings and management events)
-- ---------------------------------------------------------------
create table if not exists public.bookings (
  id bigint generated always as identity primary key,
  user_id uuid references public.profiles(id) on delete cascade,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  purpose text not null default 'Other',
  people text,
  is_event boolean not null default false,
  event_title text,
  cancelled_at timestamptz,
  cancel_reason text,
  created_at timestamptz not null default now(),
  constraint ends_after_start check (ends_at > starts_at),
  -- two active bookings can never overlap, whatever the browser sends
  constraint no_overlap exclude using gist (tstzrange(starts_at, ends_at) with &&) where (cancelled_at is null)
);
create index if not exists bookings_user on public.bookings (user_id);

alter table public.settings enable row level security;
alter table public.profiles enable row level security;
alter table public.bookings enable row level security;

-- Nobody reads or writes the tables directly; everything goes through the functions below.
-- Exceptions: everyone may read settings, a resident may read their own profile.
drop policy if exists settings_read on public.settings;
create policy settings_read on public.settings for select using (true);
drop policy if exists own_profile_read on public.profiles;
create policy own_profile_read on public.profiles for select using (id = auth.uid());

-- ---------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------
create or replace function public.is_approved() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from profiles where id = auth.uid() and status = 'approved');
$$;

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from profiles where id = auth.uid() and is_admin and status = 'approved');
$$;

-- The caller's internet address as seen by Supabase (set by its Cloudflare edge, not by the browser)
create or replace function public.caller_ip() returns inet
language plpgsql stable security definer set search_path = public as $$
declare h json; v text;
begin
  h := nullif(current_setting('request.headers', true), '')::json;
  v := coalesce(h->>'cf-connecting-ip', split_part(h->>'x-forwarded-for', ',', 1));
  return nullif(btrim(v), '')::inet;
exception when others then return null;
end $$;

create or replace function public.on_building_network() returns boolean
language sql stable security definer set search_path = public as $$
  -- null = no building network configured yet (management approves sign-ups by hand)
  select case when (select cardinality(building_networks) from settings where id = 1) = 0 then null
         else coalesce((select bool_or(public.caller_ip() <<= net)
                        from settings, unnest(building_networks) as net where id = 1), false) end;
$$;

-- ---------------------------------------------------------------
-- Sign-up: the logged-in user registers name + apartment (approved automatically on the building Wi-Fi)
-- ---------------------------------------------------------------
drop function if exists public.register(text, text);
create or replace function public.register(p_first_name text, p_apartment text) returns text
language plpgsql security definer set search_path = public as $$
declare v_email text; v_status text; v_checking boolean;
begin
  if auth.uid() is null then raise exception 'Please log in first.'; end if;
  select cardinality(building_networks) > 0 into v_checking from settings where id = 1;
  if v_checking and not public.on_building_network() then
    raise exception 'To create your account, connect to the Navale Wi-Fi and try again.';
  end if;
  v_status := case when v_checking then 'approved' else 'pending' end;
  select email into v_email from auth.users where id = auth.uid();
  begin
    insert into profiles (id, email, first_name, apartment, status)
    values (auth.uid(), v_email, btrim(p_first_name), upper(btrim(p_apartment)), v_status)
    on conflict (id) do update
      set first_name = excluded.first_name, apartment = excluded.apartment,
          -- someone management removed always needs a manager to let them back in
          status = case when profiles.status = 'rejected' then 'pending' else excluded.status end
      where profiles.status <> 'approved';
  exception when unique_violation then
    raise exception 'Apartment % already has an account. Ask reception if this is wrong.', upper(btrim(p_apartment));
  end;
  select status into v_status from profiles where id = auth.uid();
  return v_status;
end $$;

-- ---------------------------------------------------------------
-- Schedule: anyone can see when the room is taken.
-- Names are only shown to approved residents; visitors see "Booked".
-- ---------------------------------------------------------------
create or replace function public.get_schedule(p_from timestamptz, p_to timestamptz)
returns table (id bigint, starts_at timestamptz, ends_at timestamptz, label text, purpose text, mine boolean, is_event boolean)
language sql stable security definer set search_path = public as $$
  select b.id, b.starts_at, b.ends_at,
         case when b.is_event then coalesce(b.event_title, 'Residence event')
              when b.user_id = auth.uid() then 'You'
              when public.is_approved() then p.first_name
              else 'Booked' end,
         case when public.is_approved() or b.is_event then b.purpose else null end,
         coalesce(b.user_id = auth.uid(), false),
         b.is_event
  from bookings b left join profiles p on p.id = b.user_id
  where b.cancelled_at is null and tstzrange(b.starts_at, b.ends_at) && tstzrange(p_from, p_to)  -- uses the no-overlap index
  order by b.starts_at;
$$;

-- ---------------------------------------------------------------
-- Book
-- ---------------------------------------------------------------
create or replace function public.create_booking(p_start timestamptz, p_end timestamptz, p_purpose text, p_people text)
returns bigint
language plpgsql security definer set search_path = public as $$
declare s settings; v_active int; v_id bigint; v_clash record;
begin
  if not public.is_approved() then raise exception 'Your account is not approved yet.'; end if;
  select * into s from settings where id = 1;
  if p_end <= p_start then raise exception 'End time must be after start time.'; end if;
  if p_end - p_start > make_interval(hours => s.max_hours) then
    raise exception 'A booking can be at most % hours.', s.max_hours; end if;
  if p_start < now() - interval '15 minutes' then raise exception 'That time has already passed.'; end if;
  if p_start > now() + make_interval(days => s.days_ahead) then
    raise exception 'You can book up to % days ahead.', s.days_ahead; end if;
  select count(*) into v_active from bookings
    where user_id = auth.uid() and cancelled_at is null and not is_event and ends_at > now();
  if v_active >= s.max_active then
    raise exception 'You already have % upcoming bookings. Cancel one first.', s.max_active; end if;
  select b.starts_at, b.ends_at into v_clash from bookings b
    where b.cancelled_at is null and tstzrange(b.starts_at, b.ends_at) && tstzrange(p_start, p_end) limit 1;
  if found then raise exception 'That time is already taken.'; end if;
  begin
    insert into bookings (user_id, starts_at, ends_at, purpose, people)
    values (auth.uid(), p_start, p_end, coalesce(nullif(btrim(p_purpose), ''), 'Other'), p_people)
    returning id into v_id;
  exception when exclusion_violation then
    raise exception 'That time was just taken by someone else.';
  end;
  return v_id;
end $$;

-- ---------------------------------------------------------------
-- My bookings + cancel
-- ---------------------------------------------------------------
create or replace function public.my_bookings()
returns table (id bigint, starts_at timestamptz, ends_at timestamptz, purpose text, people text, cancelled_at timestamptz, cancel_reason text)
language sql stable security definer set search_path = public as $$
  select id, starts_at, ends_at, purpose, people, cancelled_at, cancel_reason
  from bookings
  where user_id = auth.uid() and ends_at > now() - interval '1 day'
    and (cancelled_at is null or cancel_reason is not null)
  order by starts_at;
$$;

create or replace function public.cancel_booking(p_id bigint) returns void
language plpgsql security definer set search_path = public as $$
begin
  update bookings set cancelled_at = now()
   where id = p_id and cancelled_at is null
     and (user_id = auth.uid() or public.is_admin());
  if not found then raise exception 'Booking not found.'; end if;
end $$;

-- ---------------------------------------------------------------
-- Management
-- ---------------------------------------------------------------
create or replace function public.admin_residents()
returns table (id uuid, email text, first_name text, apartment text, status text, is_admin boolean, created_at timestamptz)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Management only.'; end if;
  return query select p.id, p.email, p.first_name, p.apartment, p.status, p.is_admin, p.created_at
    from profiles p order by (p.status = 'pending') desc, p.created_at desc;
end $$;

create or replace function public.admin_set_status(p_user uuid, p_status text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Management only.'; end if;
  if p_status not in ('pending', 'approved', 'rejected') then raise exception 'Unknown status.'; end if;
  update profiles set status = p_status where id = p_user;
  if p_status = 'rejected' then
    update bookings set cancelled_at = now(), cancel_reason = 'Account removed by management'
     where user_id = p_user and cancelled_at is null and ends_at > now();
  end if;
end $$;

-- Block the room for a residence event. Overlapping resident bookings are cancelled
-- and the resident sees the event name as the reason under "My bookings".
create or replace function public.admin_block(p_start timestamptz, p_end timestamptz, p_title text) returns int
language plpgsql security definer set search_path = public as $$
declare v_cancelled int;
begin
  if not public.is_admin() then raise exception 'Management only.'; end if;
  if p_end <= p_start then raise exception 'End time must be after start time.'; end if;
  update bookings set cancelled_at = now(), cancel_reason = 'Cancelled by management: ' || btrim(p_title)
   where cancelled_at is null and tstzrange(starts_at, ends_at) && tstzrange(p_start, p_end);
  get diagnostics v_cancelled = row_count;
  insert into bookings (user_id, starts_at, ends_at, purpose, is_event, event_title)
  values (auth.uid(), p_start, p_end, 'Event', true, btrim(p_title));
  return v_cancelled;
end $$;

-- ---------------------------------------------------------------
-- Who may call what
-- ---------------------------------------------------------------
revoke all on function public.is_approved(), public.is_admin(), public.register(text, text), public.caller_ip(), public.on_building_network(),
  public.get_schedule(timestamptz, timestamptz), public.create_booking(timestamptz, timestamptz, text, text),
  public.my_bookings(), public.cancel_booking(bigint), public.admin_residents(),
  public.admin_set_status(uuid, text), public.admin_block(timestamptz, timestamptz, text) from public;
grant execute on function public.get_schedule(timestamptz, timestamptz), public.on_building_network() to anon, authenticated;
grant execute on function public.is_approved(), public.is_admin(), public.register(text, text),
  public.create_booking(timestamptz, timestamptz, text, text), public.my_bookings(),
  public.cancel_booking(bigint), public.admin_residents(), public.admin_set_status(uuid, text),
  public.admin_block(timestamptz, timestamptz, text) to authenticated;
-- the building network address stays private: only these columns are readable
revoke select on public.settings from anon, authenticated;
grant select (id, room_name, max_hours, max_active, days_ahead) on public.settings to anon, authenticated;
grant select on public.profiles to authenticated;
