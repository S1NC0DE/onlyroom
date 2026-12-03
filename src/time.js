// All times are shown and entered in Hamburg time, whatever time zone the phone is set to.
export const TZ = 'Europe/Berlin'

const partsFmt = new Intl.DateTimeFormat('en-GB', {
  timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hour12: false, weekday: 'short',
})

export function berlinParts(date) {
  const p = Object.fromEntries(partsFmt.formatToParts(date).map((x) => [x.type, x.value]))
  return { y: +p.year, m: +p.month, d: +p.day, h: +p.hour % 24, min: +p.minute, wd: p.weekday }
}

// Hamburg wall-clock time -> real moment. `hours` may be fractional or >= 24 (next day).
export function berlinDate(y, m, d, hours) {
  const h = Math.floor(hours)
  const mi = Math.round((hours - h) * 60)
  const target = Date.UTC(y, m - 1, d, h, mi)
  let guess = target
  for (let i = 0; i < 3; i++) {
    const p = berlinParts(new Date(guess))
    const shown = Date.UTC(p.y, p.m - 1, p.d, p.h, p.min)
    guess += target - shown
  }
  return new Date(guess)
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

// The next `count` days, starting today (Hamburg)
export function upcomingDays(count, now = new Date()) {
  const t = berlinParts(now)
  const out = []
  for (let i = 0; i < count; i++) {
    const start = berlinDate(t.y, t.m, t.d + i, 0)
    const p = berlinParts(start)
    const end = berlinDate(p.y, p.m, p.d, 24)
    out.push({
      index: i, y: p.y, m: p.m, d: p.d, wd: p.wd, start, end,
      short: i === 0 ? 'Today' : p.wd,
      label: (i === 0 ? 'Today, ' : i === 1 ? 'Tomorrow, ' : '') + `${p.wd} ${p.d} ${MONTHS[p.m - 1]}`,
      plain: `${p.wd} ${p.d} ${MONTHS[p.m - 1]}`,
    })
  }
  return out
}

export function fmtTime(date) {
  const p = berlinParts(date)
  return `${String(p.h).padStart(2, '0')}:${String(p.min).padStart(2, '0')}`
}

export function fmtDay(date) {
  const p = berlinParts(date)
  return `${p.wd} ${p.d} ${MONTHS[p.m - 1]}`
}

// "19:00 – 02:00 (+1)" when a booking runs past midnight
export function fmtRange(start, end) {
  const a = berlinParts(start)
  const b = berlinParts(new Date(end.getTime() - 1))
  const nextDay = a.d !== b.d || a.m !== b.m
  return `${fmtTime(start)} – ${fmtTime(end)}${nextDay ? ' (+1)' : ''}`
}

export function hoursLabel(h) {
  const whole = Math.floor(h)
  const half = h - whole >= 0.5
  if (whole === 0) return '30 min'
  return `${whole}${half ? '½' : ''} h`
}

export function clockLabel(hours) {
  const h = Math.floor(hours) % 24
  const m = Math.round((hours - Math.floor(hours)) * 60)
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`
}
