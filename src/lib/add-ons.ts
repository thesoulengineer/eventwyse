import type { Database } from '@/types/supabase'
import { TIME_ZONE } from '@/lib/format'

export type Meal = Database['public']['Enums']['meal_type']
export type GenderRule = Database['public']['Enums']['gender_rule']
export type BadgeRole = Database['public']['Enums']['badge_role']

export const MEALS: Meal[] = ['breakfast', 'lunch', 'supper']
export const MEAL_LABEL: Record<Meal, string> = { breakfast: 'Breakfast', lunch: 'Lunch', supper: 'Supper' }
export const MEAL_LETTER: Record<Meal, string> = { breakfast: 'B', lunch: 'L', supper: 'S' }

export const GENDER_RULE_LABEL: Record<GenderRule, string> = {
  women: 'Women only',
  men: 'Men only',
  same_gender: 'Same gender per room',
  none: 'Anyone',
}

export const BADGE_ROLES: BadgeRole[] = ['attendee', 'leader', 'volunteer', 'speaker']
export const BADGE_ROLE_LABEL: Record<BadgeRole, string> = {
  attendee: 'Attendee',
  leader: 'Leader',
  volunteer: 'Volunteer',
  speaker: 'Speaker',
}
/** Badge band colours (attendee palette, badges only). */
export const BADGE_COLOUR: Record<BadgeRole, { bg: string; fg: string }> = {
  attendee: { bg: '#FFC83D', fg: '#121212' },
  leader: { bg: '#2747D9', fg: '#FFFFFF' },
  volunteer: { bg: '#E5482A', fg: '#121212' },
  speaker: { bg: '#121212', fg: '#F4EDE0' },
}

const ymd = new Intl.DateTimeFormat('en-CA', { timeZone: TIME_ZONE })

/** Every Gaborone date the event covers, "YYYY-MM-DD", first to last. */
export function eventDays(startsAt: string, endsAt: string | null): string[] {
  const first = ymd.format(new Date(startsAt))
  const last = endsAt ? ymd.format(new Date(endsAt)) : first
  const days: string[] = []
  const d = new Date(`${first}T12:00:00Z`)
  while (days.length < 31) {
    const key = d.toISOString().slice(0, 10)
    days.push(key)
    if (key >= last) break
    d.setUTCDate(d.getUTCDate() + 1)
  }
  return days
}

/** "Fri 05", for grid headers. */
export function dayLabel(day: string): string {
  const d = new Date(`${day}T12:00:00Z`)
  return new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: '2-digit', timeZone: 'UTC' }).format(d)
}

/** Arrive for supper on the first day, leave after lunch on the last. */
export function defaultSlots(days: string[]): { day: string; meal: Meal }[] {
  if (days.length === 1) return [{ day: days[0], meal: 'lunch' }]
  return days.flatMap((day, i) =>
    MEALS.filter((meal) => !(i === 0 && meal !== 'supper') && !(i === days.length - 1 && meal === 'supper')).map((meal) => ({ day, meal })),
  )
}

export const DEFAULT_PACKAGES: { name: string; includes: (meal: Meal, day: string, days: string[]) => boolean }[] = [
  { name: 'Full board', includes: () => true },
  { name: '2 meals a day', includes: (meal) => meal === 'breakfast' || meal === 'supper' },
  { name: '1 meal a day', includes: (meal, day, days) => meal === 'lunch' || (day === days[0] && meal === 'supper') },
  { name: 'No meals', includes: () => false },
]

/** "All 6 meals", "Breakfast + supper", "Lunch + 1 supper", "No meals". */
export function describeMeals(included: { day: string; meal: Meal }[], all: { day: string; meal: Meal }[]): string {
  if (!included.length) return 'No meals'
  if (included.length === all.length) return `All ${all.length} meals`
  const kinds = MEALS.filter((m) => included.some((s) => s.meal === m))
  return kinds
    .map((m, i) => {
      const n = included.filter((s) => s.meal === m).length
      const total = all.filter((s) => s.meal === m).length
      const word = i === 0 ? MEAL_LABEL[m] : MEAL_LABEL[m].toLowerCase()
      return n === total ? word : `${n} ${MEAL_LABEL[m].toLowerCase()}`
    })
    .join(' + ')
}

// ---- Buses -----------------------------------------------------------------

export const BUS_PRESETS = {
  commuter: { label: 'Commuter bus', rows: 13, left: 2, right: 3 },
  coach: { label: 'Coach', rows: 15, left: 2, right: 2 },
} as const
export type BusPreset = keyof typeof BUS_PRESETS | 'custom'

export function busPreset(rows: number, left: number, right: number): BusPreset {
  for (const [k, p] of Object.entries(BUS_PRESETS)) {
    if (p.rows === rows && p.left === left && p.right === right) return k as BusPreset
  }
  return 'custom'
}

export function layoutName(rows: number, left: number, right: number): string {
  const p = busPreset(rows, left, right)
  return p === 'custom' ? 'Custom' : p === 'commuter' ? 'Commuter' : 'Coach'
}

/** Seats are numbered left to right, front to back. Row r (0-based) → its seat numbers either side of the aisle. */
export function seatRows(rows: number, left: number, right: number): { left: number[]; right: number[] }[] {
  const per = left + right
  return Array.from({ length: rows }, (_, r) => ({
    left: Array.from({ length: left }, (_, i) => r * per + i + 1),
    right: Array.from({ length: right }, (_, i) => r * per + left + i + 1),
  }))
}
