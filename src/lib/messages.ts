/**
 * Message templates: keys, labels, {variables} and rendering. Shared by the
 * outbox sender (/api/outbox) and the Messages screen's preview.
 */
import type { Database } from '@/types/supabase'
import { formatDateTime } from '@/lib/format'

export type MessageKey = Database['public']['Enums']['message_key']

/** Automatic messages, in the order the Messages screen lists them. */
export const AUTOMATIC_MESSAGES: { key: MessageKey; name: string; when: string }[] = [
  { key: 'seat_held', name: 'Seat held', when: 'When a seat is held' },
  { key: 'payment_reminder', name: 'Payment reminder', when: '{hours}h before the deadline' },
  { key: 'pop_received', name: 'Proof received', when: 'When a proof of payment is uploaded' },
  { key: 'pop_rejected', name: 'Proof rejected', when: 'When a proof is rejected' },
  { key: 'ticket_issued', name: 'Ticket issued', when: 'When payment is confirmed' },
  { key: 'declined', name: 'Declined', when: 'When a registration is declined' },
  { key: 'expired', name: 'Expired', when: 'When an unpaid seat is released' },
  { key: 'cancelled', name: 'Cancelled', when: 'When a registration is cancelled' },
  { key: 'phase_notice', name: 'Phase change', when: 'When you change the phase and choose to tell attendees' },
  { key: 'bus_details', name: 'Bus details', when: '2 days before the event' },
  { key: 'missed_bus', name: 'Missed the bus (to organisers)', when: 'When a bus leaves with people not on board' },
]

export const COMMON_VARIABLES = ['first_name', 'event', 'reg_number', 'reference', 'deadline', 'price', 'reason', 'link']
export const BUS_VARIABLES = ['bus', 'plate', 'seat', 'pickup_point', 'departs_at', 'conductor_name', 'conductor_phone']

export function variablesFor(key: MessageKey): string[] {
  if (key === 'bus_details') return [...COMMON_VARIABLES, ...BUS_VARIABLES]
  if (key === 'phase_notice') return [...COMMON_VARIABLES, 'phase']
  if (key === 'missed_bus') return ['first_name', 'event', 'bus', 'count', 'names', 'link']
  if (key === 'broadcast' || key === 'direct') return [...COMMON_VARIABLES, 'subject', 'body']
  return COMMON_VARIABLES
}

/** {names} in a template that the message can't fill. */
export function unknownVariables(text: string, key: MessageKey): string[] {
  const known = new Set(variablesFor(key))
  return [...new Set([...text.matchAll(/\{([a-z_]+)\}/g)].map((m) => m[1]))].filter((v) => !known.has(v))
}

const money = new Intl.NumberFormat('en-BW', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/

/** Turns stored variables into text: amounts as 1,250.00 (templates write P{price}), times in Botswana time. */
export function displayValue(name: string, value: unknown): string {
  if (value === null || value === undefined) return ''
  if (name === 'price' && !Number.isNaN(Number(value))) return money.format(Number(value))
  if (typeof value === 'string' && TIMESTAMP.test(value)) return formatDateTime(value)
  return String(value)
}

/** Replaces {name} with its value; unknown names are left as written. */
export function renderTemplate(text: string, vars: Record<string, unknown>): string {
  return text.replace(/\{([a-z_]+)\}/g, (whole, name: string) =>
    name in vars ? displayValue(name, vars[name]) : whole,
  )
}

/** Sample values for the Messages preview. */
export const SAMPLE_VARIABLES: Record<string, unknown> = {
  first_name: 'Naledi',
  reg_number: 'REG-0417',
  reference: 'REG-0417',
  deadline: '2027-01-14T16:00:00Z',
  price: 770,
  reason: 'Amount doesn’t match',
  link: 'https://eventwyse.vercel.app/your-event',
  phase: 'closed for registration',
  subject: 'A note from the organisers',
  body: 'Hi Naledi, see you soon.',
  bus: 'Bus 1',
  plate: 'B 123 ABC',
  seat: '14',
  pickup_point: 'Main Mall',
  departs_at: '2027-01-15T05:30:00Z',
  conductor_name: 'Kabo',
  conductor_phone: '+267 71 000 000',
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

/** Plain, readable email HTML: paragraphs, line breaks and clickable links. */
export function emailHtml(text: string): string {
  const paragraphs = text
    .split(/\n{2,}/)
    .map((p) =>
      escapeHtml(p)
        .replace(/https?:\/\/[^\s<]+/g, (url) => `<a href="${url}">${url}</a>`)
        .replace(/\n/g, '<br>'),
    )
    .map((p) => `<p style="margin:0 0 16px">${p}</p>`)
    .join('')
  return `<!doctype html><html><body style="font-family:Inter,Arial,sans-serif;font-size:15px;line-height:1.5;color:#171717;max-width:560px;margin:0 auto;padding:24px">${paragraphs}</body></html>`
}
