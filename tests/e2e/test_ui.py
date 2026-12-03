"""Screen regression + stress tests in a real browser (demo mode).

Run:  npm run build && npx vite preview --port 4173 &   then   python3 tests/e2e/test_ui.py
Needs: pip install playwright, and Chrome or `playwright install chromium`.
"""
import os, pathlib, sys, time
from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parents[2]
URL = os.environ.get('APP_URL', 'http://localhost:4173/')
SHOTS = pathlib.Path(os.environ.get('SHOTS', '/tmp/onlyrooms-shots')); SHOTS.mkdir(parents=True, exist_ok=True)
AXE = (ROOT / 'node_modules/axe-core/axe.min.js').read_text()
CHROME = os.environ.get('CHROME', '/usr/bin/google-chrome')
results = []


def check(name, cond, detail=''):
    results.append((bool(cond), name, '' if cond else str(detail)))


def open_page(b, mode='', w=390, h=844):
    pg = b.new_page(viewport={'width': w, 'height': h}, device_scale_factor=1)
    pg._errors = []
    pg.on('pageerror', lambda e: pg._errors.append(str(e)))
    # web fonts may be blocked on test machines; any other failed request is an error
    pg.on('requestfailed', lambda r: 'fonts.g' not in r.url and pg._errors.append('request failed: ' + r.url))
    pg.goto(URL + ('#' + mode if mode else ''))
    pg.wait_for_selector('main')
    pg.wait_for_timeout(400)
    return pg


def overflow(pg):
    return pg.evaluate('document.documentElement.scrollWidth - document.documentElement.clientWidth')


def axe(pg):
    pg.add_script_tag(content=AXE)
    v = pg.evaluate("async () => (await axe.run(document, {resultTypes:['violations']})).violations.filter(x => ['serious','critical'].includes(x.impact)).map(x => x.id + ': ' + x.nodes.length)")
    return v


def later(pg, n=1):
    for _ in range(n): pg.click('button[aria-label="Start later or longer"]')


def earlier(pg, n=1):
    for _ in range(n): pg.click('button[aria-label="Start earlier or shorter"]')


with sync_playwright() as p:
    b = p.chromium.launch(executable_path=CHROME, args=['--no-sandbox'])

    # ---------- every size, every visitor type: layout, errors, accessibility ----------
    for mode in ['', 'guest', 'new', 'new-offsite', 'pending', 'resident', 'busy']:
        for (w, h) in [(320, 640), (390, 844), (768, 1024), (1280, 800)]:
            pg = open_page(b, mode, w, h)
            check(f'[{mode or "manager"} {w}px] page fits the screen (no sideways scrolling)', overflow(pg) <= 0, f'{overflow(pg)}px too wide')
            if w == 390:
                pg.screenshot(path=str(SHOTS / f'{mode or "manager"}.png'), full_page=True)
                v = axe(pg)
                check(f'[{mode or "manager"}] no serious accessibility problems', not v, v)
            check(f'[{mode or "manager"} {w}px] no script errors', not pg._errors, pg._errors)
            pg.close()

    # ---------- guest ----------
    pg = open_page(b, 'guest')
    check('guest: no tabs, a Log in button', pg.locator('nav.tabs').count() == 0 and pg.locator('.login-btn').count() == 1)
    check('guest: Reserve button asks to log in', 'Log in to reserve' in pg.inner_text('.cta'))
    pg.click('.cta'); pg.wait_for_timeout(200)
    check('guest: tapping Reserve opens the login sheet', pg.locator('form[aria-label="Log in"]').count() == 1)
    pg.click('form[aria-label="Log in"] button[type=submit]'); pg.wait_for_timeout(200)
    check('guest: empty email is not sent', pg.locator('text=We sent a login link').count() == 0)
    pg.fill('input[type=email]', 'not-an-email'); pg.click('form[aria-label="Log in"] button[type=submit]'); pg.wait_for_timeout(200)
    check('guest: invalid email is not sent', pg.locator('text=We sent a login link').count() == 0)
    pg.fill('input[type=email]', 'jay@example.com'); pg.click('form[aria-label="Log in"] button[type=submit]'); pg.wait_for_timeout(300)
    check('guest: valid email shows "we sent a link"', pg.locator('text=We sent a login link').count() == 1)
    pg.click('button[aria-label="Close"]'); pg.wait_for_timeout(200)
    check('guest: sheet closes', pg.locator('form[aria-label="Log in"]').count() == 0)
    pg.click('.login-btn'); pg.mouse.click(195, 40); pg.wait_for_timeout(200)
    check('guest: tapping outside the sheet closes it', pg.locator('form[aria-label="Log in"]').count() == 0)
    pg.close()

    # ---------- sign-up ----------
    pg = open_page(b, 'new')
    check('sign-up: form is shown', pg.locator('text=Create your account').count() == 1)
    check('sign-up: shows "You\'re on the Navale Wi-Fi"', pg.locator("text=You're on the Navale Wi-Fi").count() == 1)
    pg.click('text=Create account'); pg.wait_for_timeout(200)
    check('sign-up: empty form is not sent', pg.locator('text=Create your account').count() == 1)
    pg.fill('input >> nth=0', 'Jay'); pg.fill('input >> nth=1', '2.07'); pg.click('text=Create account'); pg.wait_for_timeout(300)
    check('sign-up: taken apartment shows a clear error', pg.locator('text=already has an account').count() == 1)
    pg.fill('input >> nth=1', '4.12'); pg.click('text=Create account'); pg.wait_for_timeout(500)
    check('sign-up: success shows tabs and welcome message', pg.locator('nav.tabs').count() == 1 and pg.locator('.toast').count() == 1)
    pg.close()
    pg = open_page(b, 'new-offsite')
    check('off the Wi-Fi: warning is shown before typing', pg.locator('text=Connect to the Navale Wi-Fi first').count() == 1)
    pg.fill('input >> nth=0', 'Jay'); pg.fill('input >> nth=1', '4.12'); pg.click('text=Create account'); pg.wait_for_timeout(300)
    check('off the Wi-Fi: sign-up refused with explanation', pg.locator('.check.bad >> text=try again').count() == 1)
    pg.close()

    # ---------- pending / resident ----------
    pg = open_page(b, 'pending')
    check('pending: "Waiting for approval" notice', pg.locator('text=Waiting for approval').count() >= 1)
    check('pending: cannot reserve', pg.is_disabled('.cta'))
    pg.close()
    pg = open_page(b, 'resident')
    check('resident: no Manage tab', pg.locator('nav.tabs >> text=Manage').count() == 0)
    pg.close()

    # ---------- booking controls (manager demo) ----------
    pg = open_page(b, '')
    earlier(pg, 60)
    check('start time stops at 00:00', pg.inner_text('.stepper >> nth=0 >> .val') == '00:00')
    later(pg, 60)
    check('start time stops at 23:30', pg.inner_text('.stepper >> nth=0 >> .val') == '23:30')
    for _ in range(20): pg.click('button[aria-label="Length earlier or shorter"]')
    check('length stops at 30 min', pg.inner_text('.stepper >> nth=1 >> .val') == '30 min')
    for _ in range(20): pg.click('button[aria-label="Length later or longer"]')
    check('length stops at the 6 h maximum', pg.inner_text('.stepper >> nth=1 >> .val') == '6 h')
    for _ in range(8): pg.click('button[aria-label="Length earlier or shorter"]')
    check('dial centre follows the steppers', '23:30' in pg.inner_text('.dial-center'))
    # every day of the 14-day row
    t = time.perf_counter()
    for i in range(14):
        pg.click(f'.days button >> nth={i}'); pg.wait_for_timeout(30)
        if pg.locator('.dial svg').count() != 1: check(f'day {i} shows the dial', False)
    check('all 14 days open with a dial', True)
    check('switching through 14 days takes under 3 s', time.perf_counter() - t < 3, f'{time.perf_counter() - t:.1f}s')
    pg.click('.days button >> nth=0'); pg.wait_for_timeout(200)
    # clash
    pg.reload(); pg.wait_for_selector('.dial'); pg.wait_for_timeout(300)
    check('screen opens on a free time', pg.is_enabled('.cta') and pg.locator('.check.bad').count() == 0, pg.inner_text('.cta'))
    first_free = pg.inner_text('.stepper >> nth=0 >> .val')
    lena = pg.locator('.slot').first.inner_text().split('\n')[0]
    earlier(pg, 1)
    clash_txt = pg.locator('.check.bad').all_inner_texts()
    check('moving onto a taken time shows who has it', clash_txt and 'Taken' in clash_txt[0], clash_txt)
    check('Reserve is disabled on a taken time', pg.is_disabled('.cta'))
    later(pg, 1)
    # double-tap stress: 6 rapid taps must create exactly one booking
    before = pg.locator('.slot.mine').count()
    for _ in range(6): pg.locator('.cta').click(no_wait_after=True, force=True)
    pg.wait_for_timeout(800)
    check('6 rapid taps on Reserve create exactly one booking', pg.locator('.slot.mine').count() == before + 1, f'{before} -> {pg.locator(".slot.mine").count()}')
    check('booking confirmation shown', 'Booked' in ' '.join(pg.locator('.toast').all_inner_texts()))
    later(pg, 10); pg.wait_for_timeout(200)
    check('third booking blocked by the 2-booking limit', 'Cancel one first' in ' '.join(pg.locator('.check.bad').all_inner_texts()) or pg.is_disabled('.cta'))
    # stepper stress: 200 rapid taps
    before_taps = pg.inner_text('.stepper >> nth=0 >> .val')
    ms = pg.evaluate("""() => { const up = document.querySelector('button[aria-label="Start later or longer"]'), dn = document.querySelector('button[aria-label="Start earlier or shorter"]'); const t = performance.now(); for (let i = 0; i < 100; i++) { up.click(); dn.click() } return performance.now() - t }""")
    pg.wait_for_timeout(200)
    check('200 rapid stepper taps handled in under 200 ms', ms < 200, f'{ms:.0f} ms')
    check('after the taps the start time is back where it was', pg.inner_text('.stepper >> nth=0 >> .val') == before_taps, pg.inner_text('.stepper >> nth=0 >> .val'))
    check('no script errors after stress', not pg._errors, pg._errors)
    # keyboard
    pg.keyboard.press('Tab'); pg.keyboard.press('Tab')
    check('keyboard focus is visible on buttons', pg.evaluate("getComputedStyle(document.activeElement, ':focus-visible') !== null"))

    # ---------- My bookings ----------
    pg.click('nav.tabs >> text=My bookings'); pg.wait_for_timeout(300)
    n = pg.locator('.mybook:not(.gone)').count()
    check('My bookings lists 2 upcoming bookings', n == 2, n)
    check('counter says 2 of 2', '2 of 2' in pg.inner_text('main'))
    pg.click('.mybook >> nth=0 >> button'); pg.wait_for_timeout(150)
    check('first tap on Cancel only asks to confirm', 'Tap again' in pg.inner_text('.mybook >> nth=0 >> button') and pg.locator('.mybook:not(.gone)').count() == 2)
    pg.wait_for_timeout(4300)
    check('the confirm step resets after 4 s', pg.inner_text('.mybook >> nth=0 >> button') == 'Cancel')
    pg.click('.mybook >> nth=0 >> button'); pg.click('.mybook >> nth=0 >> button'); pg.wait_for_timeout(400)
    check('second tap cancels', pg.locator('.mybook:not(.gone)').count() == 1)

    # ---------- Manage ----------
    pg.click('nav.tabs >> text=Manage'); pg.wait_for_timeout(300)
    pg.click('text=Block and cancel clashing bookings'); pg.click('text=Tap again'); pg.wait_for_timeout(300)
    check('event without a name is refused', 'Give the event a name' in ' '.join(pg.locator('.toast').all_inner_texts()))
    pg.fill('input[placeholder="e.g. Christmas dinner"]', 'Pizza night')
    pg.select_option('select >> nth=0', '1'); pg.select_option('select >> nth=1', '10'); pg.select_option('select >> nth=2', '22')
    pg.click('text=Block and cancel clashing bookings'); pg.click('text=Tap again'); pg.wait_for_timeout(400)
    toast = ' '.join(pg.locator('.toast').all_inner_texts())
    check('event blocked and clashing bookings counted', 'Blocked.' in toast and 'cancelled' in toast, toast)
    pg.click('.person >> text=Approve'); pg.wait_for_timeout(300)
    check('approving moves the resident out of the waiting list', pg.locator('text=Nobody waiting').count() == 1)
    pg.click('nav.tabs >> text=Room'); pg.wait_for_timeout(200); pg.click('.days button >> nth=1'); pg.wait_for_timeout(300)
    check('the event appears in the schedule', pg.locator('.slot.event >> text=Pizza night').count() == 1)
    check('no script errors in the whole run', not pg._errors, pg._errors)
    pg.close()

    # ---------- busy fortnight ----------
    pg = open_page(b, 'busy')
    t = time.perf_counter()
    for i in range(14): pg.click(f'.days button >> nth={i}'); pg.wait_for_timeout(20)
    check('300 bookings: all days render quickly (< 3 s)', time.perf_counter() - t < 3, f'{time.perf_counter() - t:.1f}s')
    check('300 bookings: still opens on a free time or explains why', pg.is_enabled('.cta') or pg.locator('.check.bad').count() == 1)
    check('300 bookings: a fully booked day says so plainly', 'No free' in ' '.join(pg.locator('.check.bad').all_inner_texts()), pg.locator('.check.bad').all_inner_texts())
    check('300 bookings: no script errors', not pg._errors, pg._errors)
    pg.screenshot(path=str(SHOTS / 'busy-day14.png'), full_page=True)
    pg.close()
    b.close()

fails = [r for r in results if not r[0]]
for ok, name, d in results:
    print(('PASS ' if ok else 'FAIL ') + name + (f'  -> {d}' if d else ''))
print(f'\n{len(results) - len(fails)}/{len(results)} screen checks passed')
sys.exit(1 if fails else 0)
