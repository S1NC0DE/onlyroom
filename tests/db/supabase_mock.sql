-- Minimal stand-in for Supabase (auth schema, roles) so schema.sql can be tested on plain Postgres.
do $$ begin create role anon nologin; exception when duplicate_object then null; end $$;
do $$ begin create role authenticated nologin; exception when duplicate_object then null; end $$;
create schema auth;
create table auth.users (id uuid primary key, email text);
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
grant usage on schema auth to anon, authenticated; grant execute on function auth.uid() to anon, authenticated;
grant usage on schema public to anon, authenticated;
insert into auth.users values ('00000000-0000-0000-0000-00000000000a','jay@x.de'),('00000000-0000-0000-0000-00000000000b','lena@x.de'),('00000000-0000-0000-0000-00000000000c','eve@x.de'),('00000000-0000-0000-0000-00000000000d','admin@x.de');
