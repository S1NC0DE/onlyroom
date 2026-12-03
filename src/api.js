// Talks to the Supabase database. Without database settings it runs a local demo
// (data lives only in this browser tab) so the app can be tried straight away.
import { createClient } from '@supabase/supabase-js'

const URL = import.meta.env.VITE_SUPABASE_URL
const KEY = import.meta.env.VITE_SUPABASE_ANON_KEY

export const isDemo = !URL || !KEY || URL.includes('YOUR-PROJECT')

const toBooking = (r) => ({ ...r, starts_at: new Date(r.starts_at), ends_at: new Date(r.ends_at), cancelled_at: r.cancelled_at ? new Date(r.cancelled_at) : null })

function supabaseApi() {
  const sb = createClient(URL, KEY)
  const rpc = async (name, args) => {
    const { data, error } = await sb.rpc(name, args)
    if (error) throw new Error(error.message)
    return data
  }
  return {
    async session() {
      const { data } = await sb.auth.getSession()
      return data.session
    },
    onAuthChange(cb) {
      const { data } = sb.auth.onAuthStateChange((_e, session) => cb(session))
      return () => data.subscription.unsubscribe()
    },
    async sendLoginLink(email) {
      const { error } = await sb.auth.signInWithOtp({ email, options: { emailRedirectTo: window.location.origin + window.location.pathname } })
      if (error) throw new Error(error.message)
    },
    async signOut() { await sb.auth.signOut() },
    async settings() {
      const { data } = await sb.from('settings').select('room_name,max_hours,max_active,days_ahead').eq('id', 1).maybeSingle()
      return data || { room_name: 'Common Room', max_hours: 6, max_active: 2, days_ahead: 14 }
    },
    async profile(uid) {
      const { data, error } = await sb.from('profiles').select('*').eq('id', uid).maybeSingle()
      if (error) throw new Error(error.message)
      return data
    },
    register: (first, apt) => rpc('register', { p_first_name: first, p_apartment: apt }),
    onBuildingWifi: () => rpc('on_building_network'),
    async schedule(from, to) {
      return (await rpc('get_schedule', { p_from: from.toISOString(), p_to: to.toISOString() })).map(toBooking)
    },
    async myBookings() { return (await rpc('my_bookings')).map(toBooking) },
    book: (start, end, purpose, people) => rpc('create_booking', { p_start: start.toISOString(), p_end: end.toISOString(), p_purpose: purpose, p_people: people }),
    cancel: (id) => rpc('cancel_booking', { p_id: id }),
    residents: () => rpc('admin_residents'),
    setStatus: (id, status) => rpc('admin_set_status', { p_user: id, p_status: status }),
    block: (start, end, title) => rpc('admin_block', { p_start: start.toISOString(), p_end: end.toISOString(), p_title: title }),
  }
}

// Demo variants for testing, chosen with the address ending:
// #guest (not logged in), #new (signing up), #new-offsite (signing up off the Wi-Fi),
// #pending, #resident (no Manage tab), #busy (300 bookings). No ending = manager.
function demoApi() {
  const mode = (typeof location !== 'undefined' ? location.hash.slice(1) : '') || 'manager'
  const H = 3600000
  const base = new Date(); base.setMinutes(0, 0, 0)
  const at = (h) => new Date(base.getTime() + h * H)
  let nextId = 10
  const me = { id: 'me', email: 'you@example.com', first_name: 'You', apartment: '4.12', status: mode === 'pending' ? 'pending' : 'approved', is_admin: !['resident', 'pending', 'busy'].includes(mode) }
  let registered = !mode.startsWith('new')
  const residents = [me,
    { id: 'p1', email: 'lena@example.com', first_name: 'Lena', apartment: '2.07', status: 'approved', is_admin: false },
    { id: 'p2', email: 'arjun@example.com', first_name: 'Arjun', apartment: '5.21', status: 'approved', is_admin: false },
    { id: 'p3', email: 'maya@example.com', first_name: 'Maya', apartment: '3.02', status: 'pending', is_admin: false }]
  let rows = [
    { id: 1, user: 'p1', starts_at: at(2), ends_at: at(5), purpose: 'Movie night', is_event: false },
    { id: 2, user: 'p2', starts_at: at(26), ends_at: at(28), purpose: 'Games', is_event: false },
    { id: 3, user: 'me', starts_at: at(50), ends_at: at(52), purpose: 'Study', people: '3-5', is_event: false },
    { id: 4, user: 'me', starts_at: at(73), ends_at: at(76), purpose: 'Event', is_event: true, event_title: 'Pizza social' },
    { id: 5, user: 'p2', starts_at: at(98), ends_at: at(103), purpose: 'Party', is_event: false },
  ]
  if (mode === 'busy') {
    // a very busy fortnight: back-to-back bookings all day, every day
    rows = rows.filter((r) => r.user !== 'p2')
    let t = 6
    for (let i = 0; i < 300; i++) { const len = 1 + (i % 3); rows.push({ id: 100 + i, user: i % 2 ? 'p1' : 'p2', starts_at: at(t), ends_at: at(t + len), purpose: ['Study', 'Games', 'Movie night'][i % 3], is_event: false }); t += len + (i % 4 === 0 ? 1 : 0) }
  }
  const settings = { room_name: 'Common Room', max_hours: 6, max_active: 2, days_ahead: 14 }
  const name = (u) => residents.find((r) => r.id === u)?.first_name || 'Booked'
  const live = () => rows.filter((r) => !r.cancelled_at)
  const delay = (v) => new Promise((res) => setTimeout(() => res(v), 120))
  return {
    async session() { return mode === 'guest' ? null : { user: { id: 'me', email: me.email } } },
    onAuthChange() { return () => {} },
    async sendLoginLink() {},
    async signOut() {},
    settings: async () => settings,
    profile: async () => (registered ? me : null),
    async register(first, apt) {
      if (mode === 'new-offsite') throw new Error('To create your account, connect to the Navale Wi-Fi and try again.')
      if (!first.trim() || !apt.trim()) throw new Error('Please fill in both fields.')
      if (apt.trim().toUpperCase() === '2.07') throw new Error('Apartment 2.07 already has an account. Ask reception if this is wrong.')
      registered = true; me.first_name = first.trim(); me.apartment = apt.trim().toUpperCase(); return 'approved'
    },
    onBuildingWifi: async () => mode !== 'new-offsite',
    async schedule(from, to) {
      return delay(live().filter((r) => r.starts_at < to && r.ends_at > from).sort((a, b) => a.starts_at - b.starts_at)
        .map((r) => ({ id: r.id, starts_at: r.starts_at, ends_at: r.ends_at, purpose: r.purpose, is_event: r.is_event,
          mine: r.user === 'me' && !r.is_event, label: r.is_event ? r.event_title : r.user === 'me' ? 'You' : name(r.user) })))
    },
    async myBookings() {
      return delay(rows.filter((r) => r.user === 'me' && !r.is_event && r.ends_at > new Date() && (!r.cancelled_at || r.cancel_reason)).sort((a, b) => a.starts_at - b.starts_at))
    },
    async book(start, end, purpose, people) {
      if (end - start > settings.max_hours * H) throw new Error(`A booking can be at most ${settings.max_hours} hours.`)
      if (start < new Date(Date.now() - 15 * 60000)) throw new Error('That time has already passed.')
      if (rows.filter((r) => r.user === 'me' && !r.is_event && !r.cancelled_at && r.ends_at > new Date()).length >= settings.max_active) throw new Error(`You already have ${settings.max_active} upcoming bookings. Cancel one first.`)
      if (live().some((r) => r.starts_at < end && r.ends_at > start)) throw new Error('That time is already taken.')
      rows.push({ id: nextId++, user: 'me', starts_at: start, ends_at: end, purpose, people, is_event: false })
      return delay(nextId)
    },
    async cancel(id) { rows = rows.map((r) => (r.id === id ? { ...r, cancelled_at: new Date() } : r)); return delay() },
    residents: async () => delay(residents.map((r) => ({ ...r }))),
    async setStatus(id, status) { const r = residents.find((x) => x.id === id); if (r) r.status = status; return delay() },
    async block(start, end, title) {
      let n = 0
      rows = rows.map((r) => { if (!r.cancelled_at && r.starts_at < end && r.ends_at > start) { n++; return { ...r, cancelled_at: new Date(), cancel_reason: 'Cancelled by management: ' + title } } return r })
      rows.push({ id: nextId++, user: 'me', starts_at: start, ends_at: end, purpose: 'Event', is_event: true, event_title: title })
      return delay(n)
    },
  }
}

export const api = isDemo ? demoApi() : supabaseApi()
