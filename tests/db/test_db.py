"""Regression tests for supabase/schema.sql on a plain Postgres 16.

Run:  PGHOST=/tmp PGPORT=5499 PGUSER=postgres python3 tests/db/test_db.py
Each test acts as a real caller: role anon/authenticated plus the logged-in user id,
exactly like Supabase does, so permissions and row-level security are exercised too.
"""
import os, sys, uuid, pathlib
import psycopg

ROOT = pathlib.Path(__file__).resolve().parents[2]
SCHEMA = (ROOT / 'supabase' / 'schema.sql').read_text()
MOCK = (ROOT / 'tests' / 'db' / 'supabase_mock.sql').read_text()
DB = 'onlyrooms_test'
results = []


def admin_conn(db='postgres'):
    return psycopg.connect(dbname=db, autocommit=True)


def fresh_db():
    with admin_conn() as c:
        c.execute(f'drop database if exists {DB} with (force)')
        c.execute(f'create database {DB}')
    with admin_conn(DB) as c:
        c.execute(MOCK)
        c.execute(SCHEMA)


def new_user(email):
    uid = str(uuid.uuid4())
    with admin_conn(DB) as c:
        c.execute('insert into auth.users values (%s, %s)', (uid, email))
    return uid


def call(sql, params=(), uid=None, role='authenticated', ip=None):
    """Run one statement as a caller. Returns rows, or raises with the database's message."""
    with admin_conn(DB) as c:
        c.execute(f'set role {role}')
        c.execute("select set_config('test.uid', %s, false)", (uid or '',))
        if ip:
            c.execute("select set_config('request.headers', %s, false)", ('{"cf-connecting-ip":"%s"}' % ip,))
        cur = c.execute(sql, params)
        return cur.fetchall() if cur.description else None


def su(sql, params=()):
    with admin_conn(DB) as c:
        cur = c.execute(sql, params)
        return cur.fetchall() if cur.description else None


def expect_ok(name, fn):
    try:
        out = fn(); results.append((True, name, '')); return out
    except Exception as e:
        results.append((False, name, f'unexpected error: {e}'.splitlines()[0]))


def expect_err(name, fn, contains):
    try:
        fn(); results.append((False, name, f'expected error containing "{contains}", got success'))
    except Exception as e:
        msg = str(e).splitlines()[0]
        results.append((contains.lower() in msg.lower(), name, '' if contains.lower() in msg.lower() else f'wrong error: {msg}'))


def check(name, cond, detail=''):
    results.append((bool(cond), name, '' if cond else detail))


def at(hours):
    """Timestamp n hours from now, rounded to the hour (as SQL expression)."""
    return f"date_trunc('hour', now()) + interval '{hours} hours'"


def book(uid, start_h, end_h, purpose='Study', people='3-5'):
    return call(f"select create_booking({at(start_h)}, {at(end_h)}, %s, %s)", (purpose, people), uid)[0][0]


# ------------------------------------------------------------------
fresh_db()
mgr = new_user('reception@navale.test')
su("insert into profiles (id,email,first_name,apartment,status,is_admin) values (%s,'reception@navale.test','Reception','OFFICE','approved',true)", (mgr,))
jay, lena, eve, tom, guest = (new_user(e) for e in ['jay@x.test', 'lena@x.test', 'eve@x.test', 'tom@x.test', 'guest@x.test'])

# --- Sign-up and Wi-Fi ---
expect_err('register needs a login', lambda: call("select register('X','1.01')", uid=None), 'log in')
expect_err('visitors (anon) cannot register', lambda: call("select register('X','1.01')", role='anon'), 'permission denied')
check('no building network set -> on_building_network() is null', call('select on_building_network()', uid=jay)[0][0] is None)
st = expect_ok('register without Wi-Fi check -> pending', lambda: call("select register('Jay','4.12')", uid=jay)[0][0])
check('status is pending', st == 'pending', f'got {st}')
expect_err('pending resident cannot book', lambda: book(jay, 3, 5), 'not approved')

su("update settings set building_networks = '{203.0.113.0/28}'")
expect_err('sign-up off the building Wi-Fi is refused', lambda: call("select register('Lena','2.07')", uid=lena, ip='198.51.100.9'), 'Navale Wi-Fi')
expect_err('faked X-Forwarded-For does not pass', lambda: call("select set_config('request.headers','{\"cf-connecting-ip\":\"198.51.100.9\",\"x-forwarded-for\":\"203.0.113.5\"}',false); select register('Lena','2.07')", uid=lena), 'Navale Wi-Fi')
st = expect_ok('sign-up on the building Wi-Fi', lambda: call("select register('Lena','2.07')", uid=lena, ip='203.0.113.5')[0][0])
check('Wi-Fi sign-up is approved instantly', st == 'approved', f'got {st}')
expect_err('second account for the same apartment', lambda: call("select register('Eve','2.07')", uid=eve, ip='203.0.113.6'), 'already has an account')
expect_err('same apartment, different spacing/case', lambda: call("select register('Eve',' 2.07 ')", uid=eve, ip='203.0.113.6'), 'already has an account')
expect_err('empty first name refused', lambda: call("select register('  ','9.99')", uid=eve, ip='203.0.113.6'), 'check')
expect_err('apartment longer than 12 chars refused', lambda: call("select register('Eve','1234567890123')", uid=eve, ip='203.0.113.6'), 'check')
expect_ok('approved resident re-running sign-up keeps approval', lambda: call("select register('Lena','2.07')", uid=lena, ip='203.0.113.5'))
check('still approved', su('select status from profiles where id=%s', (lena,))[0][0] == 'approved')
su("update settings set building_networks = '{}'")

# manager approves Jay and Tom
call("select register('Tom','5.21')", uid=tom)
expect_err('resident cannot use admin functions', lambda: call('select * from admin_residents()', uid=jay), 'Management only')
expect_err('resident cannot approve himself', lambda: call("select admin_set_status(%s,'approved')", (jay,), uid=jay), 'Management only')
rows = expect_ok('manager lists residents', lambda: call('select first_name, status from admin_residents()', uid=mgr))
check('pending residents listed first', rows and rows[0][1] == 'pending', str(rows))
expect_ok('manager approves Jay', lambda: call("select admin_set_status(%s,'approved')", (jay,), uid=mgr))
expect_ok('manager approves Tom', lambda: call("select admin_set_status(%s,'approved')", (tom,), uid=mgr))
expect_err('unknown status refused', lambda: call("select admin_set_status(%s,'boss')", (jay,), uid=mgr), 'Unknown status')

# --- Booking rules ---
expect_err('end before start', lambda: book(jay, 5, 3), 'after start')
expect_err('end equal to start', lambda: book(jay, 5, 5), 'after start')
expect_err('longer than 6 hours', lambda: book(jay, 3, 10), 'at most 6')
expect_ok('exactly 6 hours is allowed', lambda: book(jay, 30, 36))
call("select cancel_booking(id) from my_bookings() where cancelled_at is null", uid=jay)
expect_err('time already passed', lambda: book(jay, -3, -1), 'passed')
expect_ok('start a few minutes ago is still allowed (15 min grace)', lambda: call("select create_booking(now() - interval '5 minutes', now() + interval '1 hour', 'Study', '1-2')", uid=jay))
call("select cancel_booking(id) from my_bookings() where cancelled_at is null", uid=jay)
expect_err('more than 14 days ahead', lambda: book(jay, 24 * 15, 24 * 15 + 1), '14 days')
lena1 = expect_ok('Lena books 19-22 style slot', lambda: book(lena, 10, 13, 'Movie night', '6-10'))
expect_err('overlap at the start', lambda: book(jay, 9, 11), 'already taken')
expect_err('overlap at the end', lambda: book(jay, 12, 14), 'already taken')
expect_err('booking inside another', lambda: book(jay, 11, 12), 'already taken')
expect_err('booking around another', lambda: book(jay, 9, 14), 'already taken')
expect_ok('back-to-back after is fine', lambda: book(jay, 13, 15))
expect_ok('back-to-back before is fine (Tom)', lambda: book(tom, 8, 10))
expect_err('3rd upcoming booking is refused (limit 2)', lambda: (book(jay, 40, 41), book(jay, 50, 51)), 'Cancel one first')
mine = call('select id, cancelled_at from my_bookings()', uid=jay)
check('Jay has exactly 2 active bookings', len([m for m in mine if m[1] is None]) == 2, str(mine))
call('select cancel_booking(%s)', (mine[-1][0],), uid=jay)
expect_ok('after cancelling one, booking again works', lambda: book(jay, 60, 61))
su("insert into bookings (user_id, starts_at, ends_at) values (%s, now() - interval '30 hours', now() - interval '28 hours')", (tom,))
expect_ok('past bookings do not count towards the limit', lambda: book(tom, 70, 71))
expect_ok('overnight booking across midnight', lambda: call("select create_booking(date_trunc('day', now()) + interval '5 days 22 hours', date_trunc('day', now()) + interval '6 days 1 hour', 'Party', '10+')", uid=lena))

# --- Privacy ---
anon_rows = call(f"select label, purpose from get_schedule(now(), now() + interval '15 days')", role='anon')
check('visitors see only "Booked" and no purpose', anon_rows and all(r[0] == 'Booked' and r[1] is None for r in anon_rows), str(anon_rows))
seen = call(f"select label, mine from get_schedule(now(), now() + interval '15 days')", uid=lena)
labels = {r[0] for r in seen}
check('approved residents see first names and "You"', {'You', 'Jay', 'Tom'} <= labels, str(labels))
check('no email or apartment in the schedule', all('@' not in r[0] for r in seen))
pending = new_user('pending@x.test'); call("select register('Pia','7.07')", uid=pending)
check('pending residents see only "Booked"', all(r[0] == 'Booked' for r in call(f"select label, mine from get_schedule(now(), now() + interval '15 days')", uid=pending)))
expect_err('residents cannot read the bookings table directly', lambda: call('select * from bookings', uid=lena), 'permission denied')
expect_err('visitors cannot read the bookings table directly', lambda: call('select * from bookings', role='anon'), 'permission denied')
prof = call('select email from profiles', uid=lena)
check('a resident can only read their own profile', prof == [('lena@x.test',)], str(prof))
expect_err('building network address is hidden', lambda: call('select building_networks from settings', role='anon'), 'permission denied')
check('public rule values are readable', call('select max_hours, max_active, days_ahead from settings', role='anon') == [(6, 2, 14)])
expect_err('residents cannot change their own status', lambda: call("update profiles set status='approved', is_admin=true where id=%s", (pending,), uid=pending), 'permission denied')
expect_err('residents cannot insert bookings directly', lambda: call(f"insert into bookings (user_id, starts_at, ends_at) values (%s, {at(100)}, {at(101)})", (jay,), uid=jay), 'permission denied')

# --- Cancel ---
expect_err("cannot cancel someone else's booking", lambda: call('select cancel_booking(%s)', (lena1,), uid=jay), 'not found')
expect_err('cannot cancel a booking twice', lambda: (call('select cancel_booking(%s)', (lena1,), uid=lena), call('select cancel_booking(%s)', (lena1,), uid=lena)), 'not found')
check('cancelled slot is free again', expect_ok('book the freed slot', lambda: book(lena, 10, 12)) is not None)
check('own cancellations disappear from My bookings', all(r[0] is not None or True for r in call('select cancelled_at from my_bookings()', uid=lena)) and len(call('select 1 from my_bookings() where cancelled_at is not null and cancel_reason is null', uid=lena)) == 0)

# --- Events and removal ---
n = expect_ok('manager blocks a day for an event', lambda: call(f"select admin_block({at(9)}, {at(16)}, 'Christmas dinner')", uid=mgr)[0][0])
check('clashing bookings were cancelled by the event', n and n >= 2, f'cancelled {n}')
r = call("select cancel_reason from my_bookings() where cancelled_at is not null", uid=jay)
check('resident sees the event name as reason', any('Christmas dinner' in (x[0] or '') for x in r), str(r))
check('event shows its title to visitors', any(x[0] == 'Christmas dinner' for x in call(f"select label from get_schedule(now(), now() + interval '2 days')", role='anon')))
expect_err('nobody can book inside the event', lambda: book(lena, 12, 13), 'already taken')
expect_ok("manager's event does not use up a booking slot (1)", lambda: book(mgr, 20, 21))
expect_ok("manager's event does not use up a booking slot (2)", lambda: book(mgr, 22, 23))
expect_ok('manager removes Tom', lambda: call("select admin_set_status(%s,'rejected')", (tom,), uid=mgr))
check("removed resident's upcoming bookings are cancelled", su("select count(*) from bookings where user_id=%s and cancelled_at is null and ends_at > now()", (tom,))[0][0] == 0)
expect_err('removed resident cannot book', lambda: book(tom, 80, 81), 'not approved')
su("update settings set building_networks = '{203.0.113.0/28}'")
st = expect_ok('removed resident signs up again on the Wi-Fi', lambda: call("select register('Tom','5.21')", uid=tom, ip='203.0.113.7')[0][0])
check('...but has to wait for a manager (no automatic approval)', st == 'pending', f'got {st}')
su("update settings set building_networks = '{}'")
call("select admin_set_status(%s,'rejected')", (tom,), uid=mgr)
expect_ok('apartment of removed resident can sign up again', lambda: call("select register('Newbie','5.21')", uid=guest))

# --- Settings are respected ---
su('update settings set max_hours = 3')
expect_err('lower max hours applies at once', lambda: book(lena, 100, 104), 'at most 3')
su('update settings set max_hours = 6')

# --- Re-running the setup file keeps data ---
before = su('select count(*) from bookings')[0][0]
expect_ok('schema.sql can be run again', lambda: admin_conn(DB).execute(SCHEMA))
check('re-running keeps every booking', su('select count(*) from bookings')[0][0] == before)

# --- Data integrity ---
check('no two active bookings overlap', su("select count(*) from bookings a join bookings b on a.id < b.id where a.cancelled_at is null and b.cancelled_at is null and tstzrange(a.starts_at,a.ends_at) && tstzrange(b.starts_at,b.ends_at)")[0][0] == 0)

# ------------------------------------------------------------------
fails = [r for r in results if not r[0]]
for ok, name, detail in results:
    print(('PASS ' if ok else 'FAIL ') + name + (f'  -> {detail}' if detail else ''))
print(f'\n{len(results) - len(fails)}/{len(results)} database checks passed')
sys.exit(1 if fails else 0)
