import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { api, isDemo } from './api.js'
import Dial from './Dial.jsx'
import { upcomingDays, fmtRange, fmtDay, fmtTime, hoursLabel, clockLabel, berlinDate, berlinParts } from './time.js'

const LOGO = import.meta.env.VITE_LOGO_URL
const PURPOSES = ['Study', 'Movie night', 'Games', 'Party', 'Meeting', 'Other']
const PEOPLE = ['1-2', '3-5', '6-10', '10+']
const H = 3600000

export default function App() {
  const [session, setSession] = useState(undefined)
  const [profile, setProfile] = useState(null)
  const [settings, setSettings] = useState({ room_name: 'Common Room', max_hours: 6, max_active: 2, days_ahead: 14 })
  const [tab, setTab] = useState('room')
  const [showLogin, setShowLogin] = useState(false)
  const [toast, setToast] = useState('')

  const loadProfile = useCallback(async (s) => {
    setProfile(s ? await api.profile(s.user.id).catch(() => null) : null)
  }, [])

  useEffect(() => {
    api.settings().then(setSettings).catch(() => {})
    api.session().then((s) => { setSession(s); loadProfile(s) })
    return api.onAuthChange((s) => { setSession(s); loadProfile(s); if (s) setShowLogin(false) })
  }, [loadProfile])

  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(''), 4500); return () => clearTimeout(t) }, [toast])

  const approved = profile?.status === 'approved'
  const isAdmin = approved && profile?.is_admin

  if (session === undefined) return <div className="boot">Loading…</div>

  return (
    <div className="app">
      <header className="top">
        <div className="brand">
          {LOGO ? <img src={LOGO} alt="Residence logo" className="logo" /> : <span className="logo-slot" aria-hidden="true">Logo</span>}
          <span className="name">Onlyrooms</span>
        </div>
        {!session && <button className="login-btn" onClick={() => setShowLogin(true)}>Log in</button>}
      </header>
      {approved && (
        <nav className="tabs" aria-label="Sections">
          <button className={tab === 'room' ? 'on' : ''} onClick={() => setTab('room')}>Room</button>
          <button className={tab === 'mine' ? 'on' : ''} onClick={() => setTab('mine')}>My bookings</button>
          {isAdmin && <button className={tab === 'admin' ? 'on' : ''} onClick={() => setTab('admin')}>Manage</button>}
        </nav>
      )}

      {isDemo && <div className="demo">Demo mode: not connected to a database. Bookings reset when you reload.</div>}
      {toast && <div className="toast" role="status">{toast}</div>}

      <main>
        {session && !profile && <Register onDone={(status) => { loadProfile(session); setToast(status === 'approved' ? "You're in. Welcome!" : 'Thanks! Reception will approve your account soon.') }} />}
        {session && profile?.status === 'pending' && <Notice title="Waiting for approval">Reception will approve your account soon. You can already look at the schedule.</Notice>}
        {session && profile?.status === 'rejected' && <Notice title="Account not approved">Please talk to reception if you live at Navale.</Notice>}

        {tab === 'room' && <Room settings={settings} canBook={approved} loggedIn={!!session} askLogin={() => setShowLogin(true)} toast={setToast} />}
        {tab === 'mine' && approved && <MyBookings settings={settings} toast={setToast} />}
        {tab === 'admin' && isAdmin && <Manage toast={setToast} />}

        {session && (
          <p className="signed">Signed in as {session.user.email}{profile ? ` · Apt ${profile.apartment}` : ''} · <button className="link" onClick={() => api.signOut().then(() => { setSession(null); setProfile(null); setTab('room') })}>Log out</button></p>
        )}
      </main>

      {showLogin && <Login onClose={() => setShowLogin(false)} />}
    </div>
  )
}

/* ---------------- Room ---------------- */
function Room({ settings, canBook, loggedIn, askLogin, toast }) {
  const days = useMemo(() => upcomingDays(settings.days_ahead), [settings.days_ahead])
  const [dayIdx, setDayIdx] = useState(0)
  const [items, setItems] = useState([])
  const [now, setNow] = useState(new Date())
  const day = days[dayIdx]
  const nowP = berlinParts(now)
  const nowHours = nowP.h + nowP.min / 60

  const firstStart = () => (dayIdx === 0 ? Math.min(23.5, Math.ceil(nowHours * 2) / 2) : 18)
  const [startH, setStartH] = useState(firstStart)
  const [len, setLen] = useState(2)
  const [purpose, setPurpose] = useState('Study')
  const [people, setPeople] = useState('3-5')
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    const list = await api.schedule(days[0].start, new Date(days[days.length - 1].end.getTime() + 24 * H)).catch(() => [])
    setItems(list); setNow(new Date())
  }, [days])
  useEffect(() => { load(); const t = setInterval(load, 30000); return () => clearInterval(t) }, [load])
  // When the day changes (or bookings load), start on the first free time of that day
  const firstFree = useCallback((list) => {
    for (let h = firstStart(); h <= 23.5; h += 0.5) {
      const s = berlinDate(day.y, day.m, day.d, h)
      const e = new Date(s.getTime() + len * H)
      if (!list.some((it) => it.starts_at < e && it.ends_at > s)) return h
    }
    return firstStart()
  }, [dayIdx, len, day]) // eslint-disable-line
  const [touched, setTouched] = useState(false)
  useEffect(() => { setTouched(false) }, [dayIdx])
  useEffect(() => { if (!touched) setStartH(firstFree(items)) }, [dayIdx, items, touched]) // eslint-disable-line

  const onDay = (d) => items.filter((it) => it.starts_at < d.end && it.ends_at > d.start)
  const dayItems = onDay(day)
  const current = items.find((it) => it.starts_at <= now && it.ends_at > now)
  const next = items.find((it) => it.starts_at > now)

  const start = berlinDate(day.y, day.m, day.d, startH)
  const end = new Date(start.getTime() + len * H)
  const clash = items.find((it) => it.starts_at < end && it.ends_at > start)
  const myActive = items.filter((it) => it.mine && it.ends_at > now).length
  let problem = ''
  const dayFull = firstFree(items) === firstStart() && items.some((it) => it.starts_at < new Date(berlinDate(day.y, day.m, day.d, firstStart()).getTime() + len * H) && it.ends_at > berlinDate(day.y, day.m, day.d, firstStart()))
  if (start < new Date(now.getTime() - 15 * 60000)) problem = 'That time has already passed.'
  else if (clash && dayFull) problem = `No free ${hoursLabel(len)} left on this day. Try a shorter time or another day.`
  else if (clash) problem = `Taken: ${clash.label} has it ${fmtRange(clash.starts_at, clash.ends_at)}.`
  else if (canBook && myActive >= settings.max_active) problem = `You already have ${settings.max_active} upcoming bookings. Cancel one first.`

  const stepStart = (dir) => { setTouched(true); setStartH((h) => Math.max(0, Math.min(23.5, h + dir * 0.5))) }
  const stepLen = (dir) => { setTouched(true); setLen((l) => Math.max(0.5, Math.min(settings.max_hours, l + dir * 0.5))) }

  const inFlight = useRef(false)
  async function reserve() {
    if (!loggedIn) return askLogin()
    if (inFlight.current) return
    inFlight.current = true
    setBusy(true)
    try {
      await api.book(start, end, purpose, people)
      toast(`Booked: ${day.plain}, ${fmtRange(start, end)}.`)
      setTouched(false)
      await load()
    } catch (e) { toast(e.message) } finally { setBusy(false); inFlight.current = false }
  }

  return (
    <>
      <section className="card status">
        <span className={'pill ' + (current ? 'busy' : 'free')}>{current ? 'In use' : 'Available'}</span>
        <h1>{current ? `In use until ${fmtTime(current.ends_at)}` : next ? `Free until ${fmtDay(next.starts_at) === fmtDay(now) ? fmtTime(next.starts_at) : fmtDay(next.starts_at) + ' ' + fmtTime(next.starts_at)}` : 'Free'}</h1>
        <p className="muted">{current ? `${current.label}${current.purpose ? ' · ' + current.purpose : ''}` : next ? (next.label === 'Booked' ? 'Someone has booked it from then. Log in to see more.' : `Next: ${next.label}${next.purpose ? ', ' + next.purpose : ''}`) : 'Nothing booked in the next two weeks.'}</p>
      </section>

      <div className="days" role="tablist" aria-label="Day">
        {days.map((d, i) => (
          <button key={i} role="tab" aria-selected={i === dayIdx} className={i === dayIdx ? 'on' : ''} onClick={() => setDayIdx(i)}>
            <span className="wd">{d.short}</span><span className="dn">{d.d}</span>
            <span className={'dot' + (onDay(d).length ? ' has' : '')} />
          </button>
        ))}
      </div>

      <section className="card book">
        <Dial dayStart={day.start} items={dayItems} pick={{ start, end, clash: !!problem }} nowHours={dayIdx === 0 ? nowHours : null}>
          <span className="muted small">{day.label}</span>
          <strong className={'pick' + (problem ? ' bad' : '')}>{clockLabel(startH)}<br />– {fmtTime(end)}</strong>
          <span className={'small ' + (problem ? 'bad' : 'ok')}>{problem ? 'not available' : '✓ free'}</span>
        </Dial>
        <div className="legend"><span><i className="k-taken" />Taken</span><span><i className="k-pick" />Your pick</span><span><i className="k-free" />Free</span></div>

        <div className="steppers">
          <Stepper label="Start" value={clockLabel(startH)} onMinus={() => stepStart(-1)} onPlus={() => stepStart(1)} />
          <Stepper label="Length" value={hoursLabel(len)} onMinus={() => stepLen(-1)} onPlus={() => stepLen(1)} />
        </div>
        <div className="row2">
          <label>Purpose<select value={purpose} onChange={(e) => setPurpose(e.target.value)}>{PURPOSES.map((p) => <option key={p}>{p}</option>)}</select></label>
          <label>People<select value={people} onChange={(e) => setPeople(e.target.value)}>{PEOPLE.map((p) => <option key={p} value={p}>{p.replace('-', '–')}</option>)}</select></label>
        </div>
        {problem && <div className="check bad">{problem}</div>}
        <button className="cta" disabled={busy || (loggedIn && (!canBook || !!problem))} onClick={reserve}>
          {!loggedIn ? 'Log in to reserve' : !canBook ? 'Waiting for approval' : busy ? 'Reserving…' : `Reserve ${day.short === 'Today' ? 'today' : day.wd} ${clockLabel(startH)}–${fmtTime(end)}`}
        </button>
      </section>

      <section className="card">
        <h2>{day.label}</h2>
        {dayItems.length === 0 && <p className="empty">No bookings. Free the whole day.</p>}
        {dayItems.map((it) => (
          <div key={it.id} className={'slot' + (it.mine ? ' mine' : it.is_event ? ' event' : '')}>
            <span className="t">{fmtRange(it.starts_at, it.ends_at)}</span>
            <span className="w"><b>{it.label}</b>{it.purpose && <small>{it.purpose}</small>}</span>
          </div>
        ))}
        {dayItems.length > 0 && <p className="muted small">All other times this day are free.</p>}
      </section>

      <details className="card rules">
        <summary>House rules</summary>
        <ul>
          <li>Up to {settings.max_active} upcoming bookings per resident.</li>
          <li>Each booking up to {settings.max_hours} hours; book up to {settings.days_ahead} days ahead.</li>
          <li>Cancel if you won't use it, so others can.</li>
          <li>Leave the room clean and keep the noise down at night.</li>
        </ul>
      </details>
    </>
  )
}

function Stepper({ label, value, onMinus, onPlus }) {
  return (
    <div className="stepper">
      <span className="lab">{label}</span>
      <div className="box">
        <button aria-label={`${label} earlier or shorter`} onClick={onMinus}>−</button>
        <span className="val">{value}</span>
        <button aria-label={`${label} later or longer`} onClick={onPlus}>+</button>
      </div>
    </div>
  )
}

/* ---------------- My bookings ---------------- */
function MyBookings({ settings, toast }) {
  const [list, setList] = useState(null)
  const load = useCallback(() => api.myBookings().then(setList).catch((e) => toast(e.message)), [toast])
  useEffect(() => { load() }, [load])
  const active = (list || []).filter((b) => !b.cancelled_at)
  const cancelled = (list || []).filter((b) => b.cancelled_at)
  async function cancel(b) {
    try { await api.cancel(b.id); toast('Booking cancelled. The time is free again.'); load() } catch (e) { toast(e.message) }
  }
  return (
    <>
      <h1 className="page">My bookings</h1>
      <p className="muted">{active.length} of {settings.max_active} upcoming bookings used</p>
      {list && active.length === 0 && <p className="empty card">You have no upcoming bookings.</p>}
      {active.map((b) => (
        <div key={b.id} className="card mybook">
          <div><span className="day">{fmtDay(b.starts_at)}</span><strong>{fmtRange(b.starts_at, b.ends_at)}</strong><span className="muted small">{b.purpose}{b.people ? ` · ${b.people.replace('-', '–')} people` : ''}</span></div>
          <ConfirmButton className="ghost danger" label="Cancel" confirmLabel="Tap again to cancel" onConfirm={() => cancel(b)} />
        </div>
      ))}
      {cancelled.map((b) => (
        <div key={b.id} className="card mybook gone">
          <div><span className="day">{fmtDay(b.starts_at)}</span><strong>{fmtRange(b.starts_at, b.ends_at)}</strong><span className="bad small">{b.cancel_reason}</span></div>
        </div>
      ))}
    </>
  )
}

/* ---------------- Management ---------------- */
function Manage({ toast }) {
  const [people, setPeople] = useState([])
  const days = useMemo(() => upcomingDays(60), [])
  const [ev, setEv] = useState({ title: '', day: 0, from: 18, to: 21 })
  const load = useCallback(() => api.residents().then(setPeople).catch((e) => toast(e.message)), [toast])
  useEffect(() => { load() }, [load])
  const set = async (p, status) => { try { await api.setStatus(p.id, status); load() } catch (e) { toast(e.message) } }
  async function block() {
    const d = days[ev.day]
    const s = berlinDate(d.y, d.m, d.d, +ev.from)
    const e = berlinDate(d.y, d.m, d.d, +ev.to <= +ev.from ? +ev.to + 24 : +ev.to)
    if (!ev.title.trim()) return toast('Give the event a name; residents see it as the reason.')
    try { const n = await api.block(s, e, ev.title); toast(`Blocked. ${n} booking${n === 1 ? '' : 's'} cancelled.`); setEv({ ...ev, title: '' }) } catch (err) { toast(err.message) }
  }
  const pending = people.filter((p) => p.status === 'pending')
  const hours = Array.from({ length: 24 }, (_, h) => h)
  return (
    <>
      <h1 className="page">Manage</h1>
      <section className="card">
        <h2>Block the room for an event</h2>
        <label>Event name<input value={ev.title} placeholder="e.g. Christmas dinner" onChange={(e) => setEv({ ...ev, title: e.target.value })} /></label>
        <label>Date<select value={ev.day} onChange={(e) => setEv({ ...ev, day: +e.target.value })}>{days.map((d, i) => <option key={i} value={i}>{d.label}</option>)}</select></label>
        <div className="row2">
          <label>From<select value={ev.from} onChange={(e) => setEv({ ...ev, from: +e.target.value })}>{hours.map((h) => <option key={h} value={h}>{clockLabel(h)}</option>)}</select></label>
          <label>Until<select value={ev.to} onChange={(e) => setEv({ ...ev, to: +e.target.value })}>{hours.map((h) => <option key={h} value={h}>{clockLabel(h)}</option>)}</select></label>
        </div>
        <ConfirmButton className="cta" label="Block and cancel clashing bookings" confirmLabel="Tap again: residents' bookings will be cancelled" onConfirm={block} />
      </section>
      <section className="card">
        <h2>Waiting for approval {pending.length ? `(${pending.length})` : ''}</h2>
        {pending.length === 0 && <p className="muted small">Nobody waiting. Sign-ups on the Navale Wi-Fi are approved automatically.</p>}
        {pending.map((p) => (
          <div key={p.id} className="person"><div><b>{p.first_name}</b><small>Apt {p.apartment} · {p.email}</small></div>
            <div className="acts"><button className="ghost danger" onClick={() => set(p, 'rejected')}>Reject</button><button className="ok-btn" onClick={() => set(p, 'approved')}>Approve</button></div></div>
        ))}
      </section>
      <section className="card">
        <h2>Residents</h2>
        {people.filter((p) => p.status !== 'pending').map((p) => (
          <div key={p.id} className="person"><div><b>{p.first_name}{p.is_admin ? ' · manager' : ''}</b><small>Apt {p.apartment} · {p.status}</small></div>
            {!p.is_admin && (p.status === 'approved'
              ? <ConfirmButton className="ghost danger" label="Remove" confirmLabel="Tap again to remove" onConfirm={() => set(p, 'rejected')} />
              : <button className="ghost" onClick={() => set(p, 'approved')}>Approve</button>)}</div>
        ))}
      </section>
    </>
  )
}

/* ---------------- Sign-in & sign-up ---------------- */
function Login({ onClose }) {
  const [email, setEmail] = useState('')
  const [sent, setSent] = useState(false)
  const [err, setErr] = useState('')
  async function send(e) {
    e.preventDefault(); setErr('')
    try { await api.sendLoginLink(email.trim()); setSent(true) } catch (x) { setErr(x.message) }
  }
  return (
    <div className="sheet-wrap" onClick={onClose}>
      <form className="sheet" onClick={(e) => e.stopPropagation()} onSubmit={send} aria-label="Log in">
        <div className="sheet-head"><h2>Log in</h2><button type="button" className="x" aria-label="Close" onClick={onClose}>×</button></div>
        {sent ? <p>We sent a login link to <b>{email}</b>. Open it on this phone to continue.</p> : <>
          <p className="muted">No password needed. We email you a link.</p>
          <label>Email<input type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} /></label>
          {err && <div className="check bad">{err}</div>}
          <button className="cta" type="submit">Send me a login link</button>
        </>}
      </form>
    </div>
  )
}

function Register({ onDone }) {
  const [first, setFirst] = useState('')
  const [apt, setApt] = useState('')
  const [wifi, setWifi] = useState(null)
  const [err, setErr] = useState('')
  useEffect(() => { api.onBuildingWifi().then(setWifi).catch(() => setWifi(null)) }, [])
  async function save(e) {
    e.preventDefault(); setErr('')
    try { const status = await api.register(first, apt); onDone(status) } catch (x) { setErr(x.message) }
  }
  return (
    <form className="card" onSubmit={save}>
      <h2>Create your account</h2>
      <p className="muted small">Other residents see your first name on your bookings. Your apartment number is only seen by management.</p>
      {wifi === false && <div className="check bad">Connect to the Navale Wi-Fi first: being on the building network is how we know you live here.</div>}
      {wifi === true && <div className="check ok">✓ You're on the Navale Wi-Fi.</div>}
      <label>First name<input required maxLength={40} value={first} onChange={(e) => setFirst(e.target.value)} /></label>
      <label>Apartment number<input required maxLength={12} placeholder="e.g. 4.12" value={apt} onChange={(e) => setApt(e.target.value)} /></label>
      {err && <div className="check bad">{err}</div>}
      <button className="cta" type="submit">Create account</button>
    </form>
  )
}

// First tap arms the button ("Tap again to …"), second tap within 4 s does it.
function ConfirmButton({ label, confirmLabel, onConfirm, className }) {
  const [armed, setArmed] = useState(false)
  useEffect(() => { if (!armed) return; const t = setTimeout(() => setArmed(false), 4000); return () => clearTimeout(t) }, [armed])
  return <button className={className + (armed ? ' armed' : '')} onClick={() => { if (armed) { setArmed(false); onConfirm() } else setArmed(true) }}>{armed ? confirmLabel : label}</button>
}

function Notice({ title, children }) {
  return <div className="card notice"><b>{title}</b><p className="muted small">{children}</p></div>
}
