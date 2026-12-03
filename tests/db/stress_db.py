"""Stress test: many residents booking at the same moment, and a building's worth of data.

Run:  PGHOST=/tmp PGPORT=5499 PGUSER=postgres python3 tests/db/stress_db.py
"""
import pathlib, random, statistics, sys, time, uuid
from concurrent.futures import ThreadPoolExecutor
import psycopg

ROOT = pathlib.Path(__file__).resolve().parents[2]
DB = 'onlyrooms_stress'
out = []


def conn(db=DB):
    return psycopg.connect(dbname=db, autocommit=True)


with conn('postgres') as c:
    c.execute(f'drop database if exists {DB} with (force)')
    c.execute(f'create database {DB}')
with conn() as c:
    c.execute((ROOT / 'tests/db/supabase_mock.sql').read_text())
    c.execute((ROOT / 'supabase/schema.sql').read_text())
    c.execute('update settings set max_active = 1000')  # let one resident place many bookings in the volume test

# 328 residents, like the building
users = []
with conn() as c:
    for i in range(328):
        uid = str(uuid.uuid4()); users.append(uid)
        c.execute('insert into auth.users values (%s,%s)', (uid, f'r{i}@x.test'))
        c.execute("insert into profiles (id,email,first_name,apartment,status) values (%s,%s,%s,%s,'approved')", (uid, f'r{i}@x.test', f'R{i}', f'A{i}'))


def try_book(uid, start_h, end_h):
    with conn() as c:
        c.execute('set role authenticated')
        c.execute("select set_config('test.uid', %s, false)", (uid,))
        t = time.perf_counter()
        try:
            c.execute(f"select create_booking(date_trunc('hour', now()) + interval '{start_h} hours', date_trunc('hour', now()) + interval '{end_h} hours', 'Party', '10+')")
            return True, time.perf_counter() - t, ''
        except Exception as e:
            return False, time.perf_counter() - t, str(e).splitlines()[0]


# 1) 100 residents press "Reserve" on the same Friday-night slot at the same instant
with ThreadPoolExecutor(max_workers=100) as ex:
    res = list(ex.map(lambda u: try_book(u, 48, 52), users[:100]))
wins = sum(r[0] for r in res)
msgs = {r[2] for r in res if not r[0]}
out.append((wins == 1, f'100 people book the same slot at once: {wins} booking created (must be exactly 1)'))
out.append((msgs <= {'That time is already taken.', 'That time was just taken by someone else.'}, f'the other 99 get a clear message: {sorted(msgs)}'))

# 2) 150 residents grab random, partly overlapping slots at once, 3 rounds
random.seed(7)
for rnd in range(3):
    jobs = [(u, s, s + random.randint(1, 4)) for u in users[100:250] for s in [random.randint(60, 300)]]
    with ThreadPoolExecutor(max_workers=120) as ex:
        list(ex.map(lambda j: try_book(*j), jobs))
with conn() as c:
    overlaps = c.execute("select count(*) from bookings a join bookings b on a.id<b.id where a.cancelled_at is null and b.cancelled_at is null and tstzrange(a.starts_at,a.ends_at) && tstzrange(b.starts_at,b.ends_at)").fetchone()[0]
    made = c.execute('select count(*) from bookings where cancelled_at is null').fetchone()[0]
out.append((overlaps == 0, f'450 simultaneous random bookings: {made} accepted, {overlaps} overlapping (must be 0)'))

# 3) Two years of history: 20,000 past bookings
with conn() as c:
    c.execute("""insert into bookings (user_id, starts_at, ends_at, purpose)
                 select (array_agg(id))[1 + (g % 328)], now() - make_interval(hours => 24 + g * 2), now() - make_interval(hours => 23 + g * 2), 'Study'
                 from profiles, generate_series(1, 20000) g group by g""")
    total = c.execute('select count(*) from bookings').fetchone()[0]
out.append((total > 20000, f'database holds {total} bookings'))

# 4) Speed with that much data, as the app calls it
def timed(sql, uid, n=60):
    times = []
    with conn() as c:
        c.execute('set role authenticated'); c.execute("select set_config('test.uid', %s, false)", (uid,))
        for _ in range(n):
            t = time.perf_counter(); c.execute(sql).fetchall(); times.append((time.perf_counter() - t) * 1000)
    return statistics.median(times), max(times)

med, mx = timed("select * from get_schedule(now(), now() + interval '15 days')", users[5])
out.append((med < 50, f'loading the 2-week schedule: median {med:.1f} ms, worst {mx:.1f} ms (target < 50 ms)'))
med, mx = timed('select * from my_bookings()', users[5])
out.append((med < 50, f'loading My bookings: median {med:.1f} ms, worst {mx:.1f} ms'))

# 5) 200 residents open the app at the same moment
def load(uid):
    t = time.perf_counter()
    with conn() as c:
        c.execute('set role authenticated'); c.execute("select set_config('test.uid', %s, false)", (uid,))
        c.execute("select * from get_schedule(now(), now() + interval '15 days')").fetchall()
    return (time.perf_counter() - t) * 1000
with ThreadPoolExecutor(max_workers=150) as ex:
    lat = list(ex.map(load, users[:200]))
p95 = sorted(lat)[int(len(lat) * .95)]
out.append((p95 < 1000, f'200 people open the app at once: 95% load the schedule within {p95:.0f} ms (incl. connecting)'))

for ok, line in out:
    print(('PASS ' if ok else 'FAIL ') + line)
fails = [o for o in out if not o[0]]
print(f'\n{len(out) - len(fails)}/{len(out)} stress checks passed')
sys.exit(1 if fails else 0)
