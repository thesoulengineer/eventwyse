/**
 * Unit tests for the offline scan rules. The cases follow the pgTAP tests of
 * private.apply_scan (supabase/tests/06_scanning_meals.sql, 14_event_day.sql).
 * Run: npm run test:unit
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  applyOutcome,
  copyFromSnapshot,
  currentMealSlot,
  evaluateScan,
  findByName,
  gateCounts,
  mealCounts,
  regCodeFrom,
  tokenFor,
  unticketedOutcome,
  type EventCopy,
  type ScanInput,
  type Snapshot,
} from './evaluate.ts'

const SUPPER = 's1'
const BREAKFAST = 's2'
const LUNCH = 's3'
const BUS1 = 'b1'
const BUS2 = 'b2'

function snapshot(): Snapshot {
  return {
    generated_at: '2027-02-05T08:00:00Z',
    station: 'gate',
    event: { id: 'e1', title: 'Camp', starts_at: '2027-02-05T14:00:00Z', ends_at: null, phase: 'event_day' },
    registrations: [
      { token: 'AAAA', reg_number: 'REG-0001', full_name: 'Alice Full', status: 'confirmed', meal_package_id: 'full', meal_marker: 'B·L·S', bus_id: BUS1, bus_name: 'Bus 1', seat_number: 5 },
      { token: 'BBBB', reg_number: 'REG-0002', full_name: 'Bontle Lunch', status: 'confirmed', meal_package_id: 'lunch', meal_marker: 'L' },
      { token: 'CCCC', reg_number: 'REG-0003', full_name: 'Chedza None', status: 'confirmed', meal_package_id: 'none' },
      { token: 'DDDD', reg_number: 'REG-0004', full_name: 'Dineo Cancelled', status: 'cancelled', meal_package_id: 'full' },
      { token: 'EEEE', reg_number: 'REG-0417', full_name: 'Esi Unpaid', status: 'awaiting_payment' },
      { token: 'FFFF', reg_number: 'REG-0006', full_name: 'Fenyang Bus Two', status: 'confirmed', bus_id: BUS2, bus_name: 'Bus 2', seat_number: 1 },
    ],
    unticketed: [
      { reg_number: 'REG-0009', full_name: 'Gape Unpaid', status: 'awaiting_payment' },
      { reg_number: 'REG-0010', full_name: 'Hope Cancelled', status: 'cancelled' },
    ],
    meal_slots: [
      { id: SUPPER, day: '2027-02-05', meal: 'supper' },
      { id: BREAKFAST, day: '2027-02-06', meal: 'breakfast' },
      { id: LUNCH, day: '2027-02-06', meal: 'lunch' },
    ],
    meal_package_slots: [
      { package_id: 'full', meal_slot_id: SUPPER },
      { package_id: 'full', meal_slot_id: BREAKFAST },
      { package_id: 'full', meal_slot_id: LUNCH },
      { package_id: 'lunch', meal_slot_id: LUNCH },
    ],
    buses: [
      { id: BUS1, name: 'Bus 1' },
      { id: BUS2, name: 'Bus 2' },
    ],
    gate_checkins: [],
    meal_servings: [],
  }
}

let n = 0
function input(kind: ScanInput['kind'], token: string, extra: Partial<ScanInput> = {}): ScanInput {
  n += 1
  return { id: `scan-${n}`, kind, token, scannedAt: `2027-02-05T10:${String(n).padStart(2, '0')}:00Z`, scannerId: 'gate-1', ...extra }
}

/** Scan and record, as the device does. */
function scan(copy: EventCopy, i: ScanInput) {
  const out = evaluateScan(copy, i)
  return { out, copy: applyOutcome(copy, i, out.result) }
}

test('gate: valid, then already checked in with the first scan; case-insensitive token', () => {
  let copy = copyFromSnapshot(snapshot())
  const first = scan(copy, input('gate', 'AAAA'))
  assert.equal(first.out.result, 'valid')
  assert.equal(first.out.full_name, 'Alice Full')
  copy = first.copy
  const again = scan(copy, input('gate', ' aaaa ', { scannerId: 'gate-2' }))
  assert.equal(again.out.result, 'already_checked_in')
  assert.equal(again.out.first_scanner_id, 'gate-1')
})

test('gate: unknown, cancelled, unpaid', () => {
  const copy = copyFromSnapshot(snapshot())
  assert.equal(evaluateScan(copy, input('gate', 'ZZZZZZZZ')).result, 'not_found')
  assert.equal(evaluateScan(copy, input('gate', 'DDDD')).result, 'cancelled')
  assert.equal(evaluateScan(copy, input('gate', 'EEEE')).result, 'not_paid')
})

test('gate: an earlier offline scan wins over a later mark', () => {
  let copy = copyFromSnapshot(snapshot())
  copy = applyOutcome(copy, { ...input('gate', 'AAAA'), scannedAt: '2027-02-05T11:00:00Z' }, 'valid')
  const earlier = evaluateScan(copy, { ...input('gate', 'AAAA'), scannedAt: '2027-02-05T09:00:00Z' })
  assert.equal(earlier.result, 'valid')
})

test('meal: included, already served, not in package, no meals', () => {
  let copy = copyFromSnapshot(snapshot())
  const a = scan(copy, input('meal', 'AAAA', { mealSlotId: SUPPER }))
  assert.equal(a.out.result, 'included')
  copy = a.copy
  assert.equal(evaluateScan(copy, input('meal', 'AAAA', { mealSlotId: SUPPER })).result, 'already_served')
  assert.equal(evaluateScan(copy, input('meal', 'BBBB', { mealSlotId: SUPPER })).result, 'not_in_package')
  assert.equal(evaluateScan(copy, input('meal', 'BBBB', { mealSlotId: LUNCH })).result, 'included')
  assert.equal(evaluateScan(copy, input('meal', 'CCCC', { mealSlotId: LUNCH })).result, 'no_meals')
  assert.equal(evaluateScan(copy, input('meal', 'DDDD', { mealSlotId: LUNCH })).result, 'cancelled')
})

test('board: wrong bus, boarded, already boarded, no seat', () => {
  let copy = copyFromSnapshot(snapshot())
  const wrong = evaluateScan(copy, input('board', 'AAAA', { busId: BUS2 }))
  assert.equal(wrong.result, 'wrong_bus')
  assert.equal(wrong.bus, 'Bus 1')
  assert.equal(wrong.seat, 5)
  const b = scan(copy, input('board', 'AAAA', { busId: BUS1 }))
  assert.equal(b.out.result, 'boarded')
  assert.equal(b.out.seat, 5)
  copy = b.copy
  assert.equal(evaluateScan(copy, input('board', 'AAAA', { busId: BUS1 })).result, 'already_boarded')
  assert.equal(evaluateScan(copy, input('board', 'BBBB', { busId: BUS1 })).result, 'no_seat')
})

test('REG codes and names', () => {
  const copy = copyFromSnapshot(snapshot())
  assert.equal(regCodeFrom('reg-417'), 'REG-0417')
  assert.equal(regCodeFrom('0417'), 'REG-0417')
  assert.equal(regCodeFrom('REG0001'), 'REG-0001')
  assert.equal(regCodeFrom('AB12CD'), null)
  assert.equal(tokenFor(copy, 'REG-0417'), 'EEEE')
  assert.equal(tokenFor(copy, '9999'), '9999')
  assert.deepEqual(findByName(copy, 'bus t').map((r) => r.scan), ['FFFF'])
  assert.deepEqual(findByName(copy, 'gape').map((r) => r.scan), ['REG-0009'])
  assert.equal(unticketedOutcome(copy, 'reg-9', 'gate', 'x', 'now')?.result, 'not_paid')
  assert.equal(unticketedOutcome(copy, 'REG-0010', 'gate', 'x', 'now')?.result, 'cancelled')
  assert.equal(unticketedOutcome(copy, 'REG-0001', 'gate', 'x', 'now'), null)
})

test('counts follow the marks', () => {
  let copy = copyFromSnapshot(snapshot())
  assert.deepEqual(gateCounts(copy), { checkedIn: 0, confirmed: 4 })
  copy = scan(copy, input('gate', 'BBBB')).copy
  assert.deepEqual(gateCounts(copy), { checkedIn: 1, confirmed: 4 })
  copy = scan(copy, input('meal', 'BBBB', { mealSlotId: LUNCH })).copy
  assert.deepEqual(mealCounts(copy, LUNCH), { served: 1, headcount: 2 })
})

test('the current meal (Gaborone time)', () => {
  const slots = snapshot().meal_slots!
  // 5 Feb 17:00 Gaborone = 15:00 UTC: supper that day.
  assert.equal(currentMealSlot(slots, new Date('2027-02-05T15:00:00Z'))?.id, SUPPER)
  // 6 Feb 09:00 Gaborone: breakfast.
  assert.equal(currentMealSlot(slots, new Date('2027-02-06T07:00:00Z'))?.id, BREAKFAST)
  // 6 Feb 12:00 Gaborone: lunch.
  assert.equal(currentMealSlot(slots, new Date('2027-02-06T10:00:00Z'))?.id, LUNCH)
  // Before the event: the first meal.
  assert.equal(currentMealSlot(slots, new Date('2027-02-01T10:00:00Z'))?.id, SUPPER)
  // After it: the last.
  assert.equal(currentMealSlot(slots, new Date('2027-03-01T10:00:00Z'))?.id, LUNCH)
})
