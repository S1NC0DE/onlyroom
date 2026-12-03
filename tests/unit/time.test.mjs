// Time handling must be right in Hamburg whatever time zone the phone is set to.
// Run:  node --test tests/unit/   (also run with TZ=America/New_York and TZ=Asia/Kolkata)
import test from 'node:test'
import assert from 'node:assert/strict'
import { berlinDate, berlinParts, upcomingDays, fmtTime, fmtRange, hoursLabel, clockLabel } from '../../src/time.js'

const iso = (d) => d.toISOString()

test('winter time: 19:00 in Hamburg is 18:00 UTC', () => {
  assert.equal(iso(berlinDate(2026, 12, 4, 19)), '2026-12-04T18:00:00.000Z')
})

test('summer time: 19:00 in Hamburg is 17:00 UTC', () => {
  assert.equal(iso(berlinDate(2027, 7, 4, 19)), '2027-07-04T17:00:00.000Z')
})

test('half hours work', () => {
  assert.equal(fmtTime(berlinDate(2026, 12, 4, 18.5)), '18:30')
})

test('hours past 24 roll into the next day (overnight bookings)', () => {
  const d = berlinDate(2026, 12, 5, 26)
  const p = berlinParts(d)
  assert.deepEqual([p.d, p.h], [6, 2])
})

test('month and year end roll over', () => {
  const p = berlinParts(berlinDate(2026, 12, 31, 25))
  assert.deepEqual([p.y, p.m, p.d, p.h], [2027, 1, 1, 1])
})

test('clocks go forward (28 Mar 2027): 01:30 and 03:30 exist, 02:30 does not', () => {
  assert.equal(iso(berlinDate(2027, 3, 28, 1.5)), '2027-03-28T00:30:00.000Z')
  assert.equal(iso(berlinDate(2027, 3, 28, 3.5)), '2027-03-28T01:30:00.000Z')
  const missing = berlinDate(2027, 3, 28, 2.5) // does not exist; must land on a real moment within an hour
  const h = berlinParts(missing).h
  assert.ok(h === 1 || h === 3, `got ${h}`)
})

test('clocks go back (31 Oct 2027): 02:30 still lands on a real time', () => {
  const d = berlinDate(2027, 10, 31, 2.5)
  assert.equal(fmtTime(d), '02:30')
})

test('a day in the day row starts at local midnight, even on switch days', () => {
  const days = upcomingDays(3, new Date('2027-03-27T12:00:00Z'))
  assert.equal(iso(days[1].start), '2027-03-27T23:00:00.000Z') // 28 Mar 00:00 CET
  assert.equal((days[1].end - days[1].start) / 3600000, 23) // the short day
})

test('the day row has no gaps or repeats over 60 days', () => {
  const days = upcomingDays(60, new Date('2026-12-03T10:00:00Z'))
  for (let i = 1; i < days.length; i++) assert.equal(days[i].start.getTime(), days[i - 1].end.getTime())
  assert.equal(days[0].label.startsWith('Today'), true)
  assert.equal(days[1].label.startsWith('Tomorrow'), true)
})

test('"today" is the Hamburg date even late at night', () => {
  // 23:30 in Hamburg is 22:30 UTC: still the 3rd in Hamburg
  const days = upcomingDays(1, new Date('2026-12-03T22:30:00Z'))
  assert.equal(days[0].d, 3)
  // 00:30 in Hamburg on the 4th is still the 3rd in UTC
  assert.equal(upcomingDays(1, new Date('2026-12-03T23:30:00Z'))[0].d, 4)
})

test('ranges past midnight are marked (+1)', () => {
  assert.equal(fmtRange(berlinDate(2026, 12, 5, 19), berlinDate(2026, 12, 5, 26)), '19:00 – 02:00 (+1)')
  assert.equal(fmtRange(berlinDate(2026, 12, 5, 20), berlinDate(2026, 12, 5, 24)), '20:00 – 00:00')
})

test('labels', () => {
  assert.equal(hoursLabel(0.5), '30 min')
  assert.equal(hoursLabel(2), '2 h')
  assert.equal(hoursLabel(2.5), '2½ h')
  assert.equal(clockLabel(23.5), '23:30')
  assert.equal(clockLabel(0), '00:00')
})
