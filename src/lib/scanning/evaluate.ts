/**
 * Offline scanning: the event copy kept on a scanning device, and the scan
 * rules applied to it. These mirror private.apply_scan in the database
 * (migration 20261215000002) and are tested against the same cases
 * (evaluate.test.ts, supabase/tests/06 and 14). Keep the two in step.
 *
 * No imports: the unit tests run this file directly with Node.
 */

export type ScanKind = 'gate' | 'meal' | 'board'
export type Meal = 'breakfast' | 'lunch' | 'supper'

export type ScanResult =
  | 'valid'
  | 'already_checked_in'
  | 'included'
  | 'already_served'
  | 'not_in_package'
  | 'no_meals'
  | 'boarded'
  | 'already_boarded'
  | 'wrong_bus'
  | 'no_seat'
  | 'not_paid'
  | 'cancelled'
  | 'not_found'
  | 'station_not_allowed'

/** What a scan returns: the server's jsonb, or the same worked out locally. */
export type ScanOutcome = {
  scan_id: string
  result: ScanResult
  kind: ScanKind
  scanned_at: string
  reg_number: string | null
  full_name: string | null
  meal_marker?: string | null
  first_scanned_at?: string
  first_scanner_id?: string
  bus?: string | null
  seat?: number | null
  /** Worked out on this device while offline; uploads later. */
  offline?: boolean
}

export type CopyRegistration = {
  token: string
  reg_number: string
  full_name: string
  status: string
  meal_package_id?: string | null
  meal_package?: string | null
  meal_marker?: string | null
  bus_id?: string | null
  bus_name?: string | null
  seat_number?: number | null
}

export type Passenger = {
  token: string
  reg_number: string
  full_name: string
  status: string
  seat_number: number
  whatsapp: string | null
  boarded_at: string | null
  boarded_scanner: string | null
  missed_at: string | null
}

export type BusInfo = {
  id: string
  name: string
  plate: string | null
  rows: number
  seats_left: number
  seats_right: number
  seat_count: number
  departs_at: string | null
  pickup_point: string | null
  conductor_name: string | null
  departed_at: string | null
}

export type MealSlot = { id: string; day: string; meal: Meal }
/** Someone without a ticket (unpaid, expired, cancelled before paying). */
export type Unticketed = { reg_number: string; full_name: string; status: string }
export type Mark = { at: string; scanner: string }

/** The raw scanner_snapshot jsonb (gate/meal copy or bus copy). */
export type Snapshot = {
  generated_at: string
  station: ScanKind | null
  event: { id: string; title: string; starts_at: string; ends_at: string | null; phase: string }
  registrations: CopyRegistration[]
  unticketed?: Unticketed[]
  meal_slots?: MealSlot[]
  meal_package_slots?: { package_id: string; meal_slot_id: string }[]
  buses: { id: string; name: string }[]
  bus?: BusInfo
  passengers?: Passenger[]
  gate_checkins?: { token: string; scanned_at: string; scanner_id: string }[]
  meal_servings?: { token: string; meal_slot_id: string; served_at: string; scanner_id: string }[]
}

/** The copy as kept on the device: indexed by token, with the marks. */
export type EventCopy = {
  generatedAt: string
  event: Snapshot['event']
  station: ScanKind | null
  regs: Record<string, CopyRegistration>
  unticketed: Unticketed[]
  mealSlots: MealSlot[]
  packageSlots: Record<string, string[]>
  buses: { id: string; name: string }[]
  bus: BusInfo | null
  passengers: Passenger[]
  gate: Record<string, Mark>
  meals: Record<string, Mark>
  boardings: Record<string, Mark>
}

export type ScanInput = {
  id: string
  kind: ScanKind
  token: string
  scannedAt: string
  scannerId: string
  mealSlotId?: string | null
  busId?: string | null
}

export function normaliseToken(token: string): string {
  return token.trim().toUpperCase()
}

const mealKey = (token: string, slot: string) => `${token}|${slot}`

export function copyFromSnapshot(s: Snapshot): EventCopy {
  const regs: Record<string, CopyRegistration> = {}
  for (const r of s.registrations) if (r.token) regs[normaliseToken(r.token)] = r
  const packageSlots: Record<string, string[]> = {}
  for (const ps of s.meal_package_slots ?? []) (packageSlots[ps.package_id] ??= []).push(ps.meal_slot_id)
  const gate: Record<string, Mark> = {}
  for (const g of s.gate_checkins ?? []) gate[normaliseToken(g.token)] = { at: g.scanned_at, scanner: g.scanner_id }
  const meals: Record<string, Mark> = {}
  for (const m of s.meal_servings ?? [])
    meals[mealKey(normaliseToken(m.token), m.meal_slot_id)] = { at: m.served_at, scanner: m.scanner_id }
  const boardings: Record<string, Mark> = {}
  for (const p of s.passengers ?? [])
    if (p.boarded_at) boardings[normaliseToken(p.token)] = { at: p.boarded_at, scanner: p.boarded_scanner ?? '' }
  return {
    generatedAt: s.generated_at,
    event: s.event,
    station: s.station,
    regs,
    unticketed: s.unticketed ?? [],
    mealSlots: s.meal_slots ?? [],
    packageSlots,
    buses: s.buses ?? [],
    bus: s.bus ?? null,
    passengers: s.passengers ?? [],
    gate,
    meals,
    boardings,
  }
}

const earlier = (a: string, b: string) => new Date(a).getTime() <= new Date(b).getTime()

/** The result a scan gets against the copy (private.apply_scan). Does not change the copy. */
export function evaluateScan(copy: EventCopy, input: ScanInput): ScanOutcome {
  const token = normaliseToken(input.token)
  const reg = copy.regs[token]
  const base: ScanOutcome = {
    scan_id: input.id,
    result: 'not_found',
    kind: input.kind,
    scanned_at: input.scannedAt,
    reg_number: reg?.reg_number ?? null,
    full_name: reg?.full_name ?? null,
    meal_marker: reg?.meal_marker ?? null,
    offline: true,
  }
  if (!reg) return base
  if (reg.status === 'cancelled') return { ...base, result: 'cancelled' }
  if (reg.status !== 'confirmed') return { ...base, result: 'not_paid' }

  if (input.kind === 'gate') {
    const prev = copy.gate[token]
    if (prev && earlier(prev.at, input.scannedAt))
      return { ...base, result: 'already_checked_in', first_scanned_at: prev.at, first_scanner_id: prev.scanner }
    return { ...base, result: 'valid' }
  }

  if (input.kind === 'meal') {
    const slots = reg.meal_package_id ? (copy.packageSlots[reg.meal_package_id] ?? []) : []
    if (slots.length === 0) return { ...base, result: 'no_meals' }
    if (!input.mealSlotId || !slots.includes(input.mealSlotId)) return { ...base, result: 'not_in_package' }
    const prev = copy.meals[mealKey(token, input.mealSlotId)]
    if (prev && earlier(prev.at, input.scannedAt))
      return { ...base, result: 'already_served', first_scanned_at: prev.at, first_scanner_id: prev.scanner }
    return { ...base, result: 'included' }
  }

  // board
  if (!reg.bus_id) return { ...base, result: 'no_seat' }
  if (reg.bus_id !== input.busId) {
    const bus = reg.bus_name ?? copy.buses.find((b) => b.id === reg.bus_id)?.name ?? null
    return { ...base, result: 'wrong_bus', bus, seat: reg.seat_number ?? null }
  }
  const prev = copy.boardings[token]
  if (prev && earlier(prev.at, input.scannedAt))
    return {
      ...base,
      result: 'already_boarded',
      first_scanned_at: prev.at,
      first_scanner_id: prev.scanner,
      seat: reg.seat_number ?? null,
    }
  return { ...base, result: 'boarded', seat: reg.seat_number ?? null }
}

/** Records a marking result (from the server or local) in the copy, so "already" works offline. */
export function applyOutcome(copy: EventCopy, input: ScanInput, result: ScanResult): EventCopy {
  const token = normaliseToken(input.token)
  const mark: Mark = { at: input.scannedAt, scanner: input.scannerId }
  if (result === 'valid') return { ...copy, gate: { ...copy.gate, [token]: mark } }
  if (result === 'included' && input.mealSlotId)
    return { ...copy, meals: { ...copy.meals, [mealKey(token, input.mealSlotId)]: mark } }
  if (result === 'boarded')
    return {
      ...copy,
      boardings: { ...copy.boardings, [token]: mark },
      passengers: copy.passengers.map((p) =>
        normaliseToken(p.token) === token ? { ...p, boarded_at: input.scannedAt, boarded_scanner: input.scannerId, missed_at: null } : p,
      ),
    }
  return copy
}

/** "REG-0417", "reg417" or "417" → "REG-0417"; anything else → null. */
export function regCodeFrom(text: string): string | null {
  const m = /^(?:reg-?)?(\d{1,6})$/i.exec(text.trim())
  if (!m) return null
  return `REG-${m[1].replace(/^0+(?=\d)/, '').padStart(4, '0')}`
}

/** A typed REG code is looked up in the copy and scanned as that person's token. */
export function tokenFor(copy: EventCopy | null, text: string): string {
  const code = regCodeFrom(text)
  if (code && copy) {
    const reg = Object.values(copy.regs).find((r) => r.reg_number === code)
    if (reg) return reg.token
  }
  return text.trim()
}

/**
 * A typed REG code (or a name picked) of someone without a ticket: there is
 * no token to scan, so the result is worked out here and not logged.
 */
export function unticketedOutcome(copy: EventCopy | null, text: string, kind: ScanKind, id: string, at: string): ScanOutcome | null {
  const code = regCodeFrom(text) ?? text.trim().toUpperCase()
  const u = copy?.unticketed.find((x) => x.reg_number === code)
  if (!u) return null
  return {
    scan_id: id,
    result: u.status === 'cancelled' ? 'cancelled' : 'not_paid',
    kind,
    scanned_at: at,
    reg_number: u.reg_number,
    full_name: u.full_name,
  }
}

export type FoundPerson = { key: string; scan: string; reg_number: string; full_name: string; status: string }

/** "Find by name" over the copy, ticketed or not. Picking one scans `scan`. */
export function findByName(copy: EventCopy | null, query: string, limit = 8): FoundPerson[] {
  const q = query.trim().toLowerCase()
  if (!copy || q.length < 2) return []
  const match = (r: { full_name: string; reg_number: string }) => r.full_name.toLowerCase().includes(q) || r.reg_number.toLowerCase() === q
  return [
    ...Object.values(copy.regs)
      .filter(match)
      .map((r) => ({ key: r.token, scan: r.token, reg_number: r.reg_number, full_name: r.full_name, status: r.status })),
    ...(copy.unticketed ?? []).filter(match).map((r) => ({ key: r.reg_number, scan: r.reg_number, reg_number: r.reg_number, full_name: r.full_name, status: r.status })),
  ]
    .sort((a, b) => a.full_name.localeCompare(b.full_name))
    .slice(0, limit)
}

// ---------------------------------------------------------------------------
// Counts and the current meal
// ---------------------------------------------------------------------------

export function gateCounts(copy: EventCopy): { checkedIn: number; confirmed: number } {
  const confirmed = Object.values(copy.regs).filter((r) => r.status === 'confirmed')
  return { confirmed: confirmed.length, checkedIn: confirmed.filter((r) => copy.gate[normaliseToken(r.token)]).length }
}

export function mealCounts(copy: EventCopy, slotId: string): { served: number; headcount: number } {
  const eating = Object.values(copy.regs).filter(
    (r) => r.status === 'confirmed' && r.meal_package_id && (copy.packageSlots[r.meal_package_id] ?? []).includes(slotId),
  )
  return { headcount: eating.length, served: eating.filter((r) => copy.meals[mealKey(normaliseToken(r.token), slotId)]).length }
}

export function busCounts(copy: EventCopy): { onBoard: number; passengers: number } {
  return {
    passengers: copy.passengers.length,
    onBoard: copy.passengers.filter((p) => copy.boardings[normaliseToken(p.token)]).length,
  }
}

const GABORONE_MS = 2 * 60 * 60 * 1000

/** Gaborone wall-clock date ("2027-02-05") and minutes since midnight. */
export function gaboroneClock(now: Date): { day: string; minutes: number } {
  const local = new Date(now.getTime() + GABORONE_MS)
  return { day: local.toISOString().slice(0, 10), minutes: local.getUTCHours() * 60 + local.getUTCMinutes() }
}

/** The meal being served now: breakfast until 10:30, lunch until 15:30, then supper. */
export function mealNow(now: Date): Meal {
  const { minutes } = gaboroneClock(now)
  if (minutes < 10 * 60 + 30) return 'breakfast'
  if (minutes < 15 * 60 + 30) return 'lunch'
  return 'supper'
}

const MEAL_ORDER: Record<Meal, number> = { breakfast: 0, lunch: 1, supper: 2 }

/**
 * The slot to select on opening Meal service: today's current meal, else
 * today's next meal, else the next meal of the event, else the last one.
 */
export function currentMealSlot(slots: MealSlot[], now: Date): MealSlot | null {
  if (slots.length === 0) return null
  const sorted = [...slots].sort((a, b) => a.day.localeCompare(b.day) || MEAL_ORDER[a.meal] - MEAL_ORDER[b.meal])
  const { day } = gaboroneClock(now)
  const meal = mealNow(now)
  const exact = sorted.find((s) => s.day === day && s.meal === meal)
  if (exact) return exact
  const next = sorted.find((s) => s.day > day || (s.day === day && MEAL_ORDER[s.meal] > MEAL_ORDER[meal]))
  return next ?? sorted[sorted.length - 1]
}
