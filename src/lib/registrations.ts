import type { Database } from '@/types/supabase'
import type { PillTone } from '@/components/admin/pill'

export type RegistrationStatus = Database['public']['Enums']['registration_status']
export type PaymentKind = Database['public']['Enums']['payment_kind']

export const STATUS_LABEL: Record<RegistrationStatus, string> = {
  registered: 'Registered',
  pending_approval: 'Pending approval',
  awaiting_payment: 'Awaiting payment',
  pop_submitted: 'PoP submitted',
  confirmed: 'Confirmed',
  expired: 'Expired',
  cancelled: 'Cancelled',
}

export const STATUS_TONE: Record<RegistrationStatus, PillTone> = {
  registered: 'neutral',
  pending_approval: 'blue',
  awaiting_payment: 'amberBorder',
  pop_submitted: 'amber',
  confirmed: 'green',
  expired: 'muted',
  cancelled: 'red',
}

/** Registrations FilterTabs, in board order. */
export const STATUS_FILTERS: RegistrationStatus[] = [
  'pending_approval',
  'awaiting_payment',
  'pop_submitted',
  'confirmed',
  'expired',
  'cancelled',
]

export function isStatus(v: unknown): v is RegistrationStatus {
  return typeof v === 'string' && v in STATUS_LABEL
}

/** Review queue "kind" line. */
export function kindLabel(kind: PaymentKind, lineCount = 1): string {
  switch (kind) {
    case 'registration':
      return lineCount > 1 ? 'Ticket + add-ons' : 'Ticket'
    case 'meals':
      return 'Meal upgrade'
    case 'bus':
      return 'Bus'
    case 'accommodation':
      return 'Accommodation upgrade'
  }
}

/** "41h left", "35 min left", "Out of time". */
export function formatTimeLeft(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined) return '—'
  if (seconds <= 0) return 'Out of time'
  const h = Math.floor(seconds / 3600)
  if (h >= 1) return `${h}h left`
  return `${Math.max(1, Math.floor(seconds / 60))} min left`
}

/** Amber under 24 hours, red under 2. */
export function timeLeftTone(seconds: number | null | undefined): 'red' | 'amber' | null {
  if (seconds === null || seconds === undefined) return null
  if (seconds < 2 * 3600) return 'red'
  if (seconds < 24 * 3600) return 'amber'
  return null
}

/** REG-0417 → 417 (null when malformed). */
export function parseRegCode(ref: string): number | null {
  const m = /^REG-(\d{1,9})$/i.exec(ref)
  return m ? Number(m[1]) : null
}

export type LineItem = { label: string; amount: number }

export function lineItems(value: unknown): LineItem[] {
  return Array.isArray(value)
    ? value.map((i) => ({ label: String((i as LineItem).label), amount: Number((i as LineItem).amount) }))
    : []
}

/** Age in whole years on a date. */
export function ageOn(dob: string, at: Date = new Date()): number {
  const d = new Date(`${dob}T00:00:00`)
  let age = at.getFullYear() - d.getFullYear()
  const m = at.getMonth() - d.getMonth()
  if (m < 0 || (m === 0 && at.getDate() < d.getDate())) age--
  return age
}

/** Same as the database's reg_code(): 417 → REG-0417. */
export function regCode(n: number): string {
  return `REG-${String(n).padStart(4, '0')}`
}
