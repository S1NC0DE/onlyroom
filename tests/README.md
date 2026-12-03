# Tests

Run these after any change, before pushing.

| Suite | What it checks | How to run |
|---|---|---|
| `db/test_db.py` | 75 checks on every database rule: sign-up, Wi-Fi check, approval, booking limits, overlaps, cancelling, events, privacy, permissions, re-running the setup file | `python3 tests/db/test_db.py` |
| `db/stress_db.py` | 328 residents; 100 people booking the same slot at the same instant; 450 simultaneous random bookings; 20,000 past bookings; 200 people opening the app at once | `python3 tests/db/stress_db.py` |
| `unit/time.test.mjs` | Hamburg time: daylight-saving switch days, bookings past midnight, year end, phones set to other time zones | `node --test tests/unit/time.test.mjs` (repeat with `TZ=America/New_York`) |
| `e2e/test_ui.py` | 112 checks in a real browser: every screen for every visitor type (guest, signing up, off the Wi-Fi, pending, resident, manager, very busy fortnight), 4 screen sizes, accessibility scan, rapid tapping, limits, cancel, events | `npm run build && npx vite preview --port 4173 &` then `python3 tests/e2e/test_ui.py` |

Database tests need a local PostgreSQL 16 (`PGHOST`, `PGPORT`, `PGUSER` point to it) and `pip install "psycopg[binary]"`. They create their own throwaway databases and leave the real Supabase project untouched. Browser tests need `pip install playwright` and Chrome.

The demo mode used by the browser tests has variants, chosen with the end of the address: `#guest`, `#new`, `#new-offsite`, `#pending`, `#resident`, `#busy` (no ending = manager).
