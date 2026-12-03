// 24-hour dial: midnight at the top. Taken = purple, your pick = coral (dark red if it clashes).
const SIZE = 280
const C = SIZE / 2
const STROKE = 24
const R = C - STROKE / 2 - 28

function pt(h, r) {
  const a = (h / 24) * 2 * Math.PI
  return [C + r * Math.sin(a), C - r * Math.cos(a)]
}

function arc(a, b, r = R) {
  if (b - a >= 23.99) b = a + 23.99
  const [x1, y1] = pt(a, r)
  const [x2, y2] = pt(b, r)
  const large = b - a > 12 ? 1 : 0
  return `M${x1.toFixed(1)} ${y1.toFixed(1)} A${r} ${r} 0 ${large} 1 ${x2.toFixed(1)} ${y2.toFixed(1)}`
}

const clip = (v) => Math.max(0, Math.min(24, v))

export default function Dial({ dayStart, items, pick, nowHours, children }) {
  const rel = (d) => (d.getTime() - dayStart.getTime()) / 3600000
  const taken = items
    .map((it) => ({ a: clip(rel(it.starts_at)), b: clip(rel(it.ends_at)), mine: it.mine, event: it.is_event }))
    .filter((x) => x.b - x.a > 0.01)
  const p = pick ? { a: clip(rel(pick.start)), b: clip(rel(pick.end)) } : null
  return (
    <div className="dial">
      <svg width={SIZE} height={SIZE} viewBox={`0 0 ${SIZE} ${SIZE}`} role="img" aria-label="24-hour view of the selected day">
        <circle cx={C} cy={C} r={R} fill="none" stroke="var(--line)" strokeWidth={STROKE} />
        {Array.from({ length: 24 }, (_, h) => {
          const [x1, y1] = pt(h, R + STROKE / 2 + 2)
          const [x2, y2] = pt(h, R + STROKE / 2 + (h % 6 === 0 ? 8 : 5))
          return <line key={h} x1={x1} y1={y1} x2={x2} y2={y2} stroke="#B9B0C4" strokeWidth={h % 6 === 0 ? 2 : 1} />
        })}
        {[[0, '00'], [6, '06'], [12, '12'], [18, '18']].map(([h, l]) => {
          const [x, y] = pt(h, R + STROKE / 2 + 16)
          return <text key={l} x={x} y={y + 4} textAnchor="middle" fontSize="11" fill="var(--muted)">{l}</text>
        })}
        {taken.map((t, i) => (
          <path key={i} d={arc(t.a + 0.06, t.b - 0.06)} fill="none" strokeWidth={STROKE}
            stroke={t.mine ? 'var(--mine)' : t.event ? 'var(--event)' : 'var(--ink)'} />
        ))}
        {p && p.b - p.a > 0.01 && (
          <path d={arc(p.a + 0.06, p.b - 0.06)} fill="none" strokeWidth={STROKE + 8} strokeLinecap="round"
            stroke={pick.clash ? 'var(--clash)' : 'var(--cta)'} />
        )}
        {nowHours != null && (() => {
          const [x, y] = pt(nowHours, R)
          return <g><circle cx={x} cy={y} r="9" fill="var(--now)" stroke="#FFFFFF" strokeWidth="3" /><title>Now</title></g>
        })()}
      </svg>
      <div className="dial-center">{children}</div>
    </div>
  )
}
