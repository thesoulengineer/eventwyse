import type { Meal, MealSlot } from './evaluate'

const MEAL: Record<Meal, string> = { breakfast: 'Breakfast', lunch: 'Lunch', supper: 'Supper' }

/** "Fri supper". */
export function slotLabel(slot: MealSlot): string {
  const d = new Date(`${slot.day}T12:00:00Z`)
  const weekday = new Intl.DateTimeFormat('en-GB', { weekday: 'short', timeZone: 'UTC' }).format(d)
  return `${weekday} ${MEAL[slot.meal].toLowerCase()}`
}

export function mealName(slot: MealSlot | null | undefined): string {
  return slot ? MEAL[slot.meal] : 'This meal'
}

/** "18:42" in Gaborone time. */
export function formatClock(value: string | Date): string {
  return new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Gaborone', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(value))
}

/** "4 min ago" / "just now". */
export function ago(value: string | null | undefined, now: number): string {
  if (!value) return 'never'
  const s = Math.max(0, Math.round((now - new Date(value).getTime()) / 1000))
  if (s < 45) return 'just now'
  const m = Math.round(s / 60)
  if (m < 60) return `${m} min ago`
  const h = Math.round(m / 60)
  return `${h} h ago`
}
