import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database, Json } from '@/types/supabase'
import { formatMoney } from '@/lib/format'
import { ROLE_LABEL, stationLabel, type StaffRole } from '@/lib/roles'
import type { PillTone } from '@/components/admin/pill'

export const PAGE_SIZE = 50

/** Action filter groups (01-foundation, Audit log). */
export const ACTION_GROUPS = {
  payments: { label: 'Payments', prefixes: ['payment.'] },
  registrations: { label: 'Registrations', prefixes: ['registration.', 'add_on.', 'seat.', 'bed.'] },
  settings: { label: 'Settings', prefixes: ['event.', 'church.'] },
  people: { label: 'People', prefixes: ['staff.'] },
  exports: { label: 'Exports', prefixes: ['export.'] },
} as const

export const WHEN_OPTIONS = { '7d': 'Last 7 days', '30d': 'Last 30 days', all: 'All time' } as const

export type AuditFilters = {
  person: string // 'all' | 'system' | profile id
  action: 'all' | keyof typeof ACTION_GROUPS
  event: string // 'all' | event id
  when: keyof typeof WHEN_OPTIONS
  page: number
}

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v)
const isUuid = (v?: string) => !!v && /^[0-9a-f-]{36}$/.test(v)

export function parseFilters(params: Record<string, string | string[] | undefined>): AuditFilters {
  const person = one(params.person)
  const action = one(params.action)
  const event = one(params.event)
  const when = one(params.when)
  const page = Number(one(params.page) ?? 1)
  return {
    person: person === 'system' || isUuid(person) ? person! : 'all',
    action: action && action in ACTION_GROUPS ? (action as AuditFilters['action']) : 'all',
    event: isUuid(event) ? event! : 'all',
    when: when && when in WHEN_OPTIONS ? (when as AuditFilters['when']) : '7d',
    page: Number.isInteger(page) && page > 0 ? page : 1,
  }
}

export type AuditRow = {
  id: number
  at: string
  action: string
  details: Record<string, unknown>
  event_id: string | null
  target_type: string | null
  target_id: string | null
  actor: { full_name: string | null; email: string | null } | null
  event: { title: string } | null
}

/** Reads audit_log directly (super admins only, by RLS). `limit` null = no paging (export). */
export async function queryAudit(supabase: SupabaseClient<Database>, f: AuditFilters, limit: number | null = PAGE_SIZE) {
  let q = supabase
    .from('audit_log')
    .select('id, at, action, details, event_id, target_type, target_id, actor:profiles(full_name, email), event:events(title)', {
      count: limit ? 'exact' : undefined,
    })
    .order('at', { ascending: false })
    .order('id', { ascending: false })

  if (f.person === 'system') q = q.is('actor_id', null)
  else if (f.person !== 'all') q = q.eq('actor_id', f.person)
  if (f.action !== 'all') q = q.or(ACTION_GROUPS[f.action].prefixes.map((p) => `action.like.${p}*`).join(','))
  if (f.event !== 'all') q = q.eq('event_id', f.event)
  if (f.when !== 'all') q = q.gte('at', new Date(Date.now() - (f.when === '7d' ? 7 : 30) * 86_400_000).toISOString())
  if (limit) q = q.range((f.page - 1) * limit, f.page * limit - 1)
  else q = q.limit(10_000)

  const { data, error, count } = await q
  if (error) throw new Error(error.message)
  return { rows: (data ?? []) as unknown as AuditRow[], count: count ?? 0 }
}

/** Names for staff targets (invites carry the email in details instead). */
export async function targetNames(supabase: SupabaseClient<Database>, rows: AuditRow[]) {
  const ids = [...new Set(rows.filter((r) => r.target_type === 'profile' && r.target_id).map((r) => r.target_id!))]
  if (!ids.length) return {}
  const { data } = await supabase.from('profiles').select('id, full_name, email').in('id', ids)
  return Object.fromEntries((data ?? []).map((p) => [p.id, p.full_name || p.email || 'Unknown']))
}

const LABELS: Record<string, [string, PillTone]> = {
  'payment.pop_submitted': ['Submitted PoP', 'neutral'],
  'payment.accepted': ['Confirmed PoP', 'green'],
  'payment.rejected': ['Rejected PoP', 'red'],
  'registration.created': ['Registered', 'neutral'],
  'registration.cancelled': ['Cancelled registration', 'red'],
  'registration.hold_expired': ['Expired hold', 'dark'],
  'add_on.change_requested': ['Requested add-on change', 'neutral'],
  'add_on.changed': ['Changed add-ons', 'neutral'],
  'add_on.change_lapsed': ['Add-on change lapsed', 'dark'],
  'seat.picked': ['Picked seat', 'neutral'],
  'seat.moved': ['Moved seat', 'neutral'],
  'seat.unassigned': ['Removed from seat', 'neutral'],
  'bed.assigned': ['Assigned bed', 'neutral'],
  'bed.auto_assigned': ['Auto-assigned beds', 'neutral'],
  'bed.unassigned': ['Removed from bed', 'neutral'],
  'event.created': ['Created event', 'neutral'],
  'event.settings_changed': ['Changed setting', 'neutral'],
  'event.scheduled_open_failed': ['Scheduled opening failed', 'amber'],
  'church.added': ['Added church', 'neutral'],
  'church.renamed': ['Renamed church', 'neutral'],
  'church.removed': ['Removed church', 'neutral'],
  'export.registrations': ['Exported CSV', 'neutral'],
  'export.meal_headcounts': ['Exported meal headcounts', 'neutral'],
  'export.bus_manifest': ['Exported bus manifest', 'neutral'],
  'export.room_list': ['Exported room list', 'neutral'],
  'export.scanner_snapshot': ['Downloaded scanner list', 'neutral'],
  'help_desk.resolved': ['Resolved help desk case', 'neutral'],
  'staff.invited': ['Invited person', 'neutral'],
  'staff.invite_accepted': ['Accepted invite', 'green'],
  'staff.invite_revoked': ['Revoked invite', 'neutral'],
  'staff.role_changed': ['Changed role', 'neutral'],
  'staff.assigned': ['Assigned to event', 'neutral'],
  'staff.unassigned': ['Removed from event', 'neutral'],
  'staff.stations_changed': ['Changed stations', 'neutral'],
  'staff.mfa_reset': ['Reset authenticator', 'amber'],
}

/** Settings fields shown by their UI names (CLAUDE.md rule 8). */
const FIELD_NAMES: Record<string, string> = {
  time_to_pay_hours: 'Time to pay',
  phase: 'Phase',
  registration_opens_at: 'Registration opens',
  bank_name: 'Bank',
  bank_account: 'Account number',
  cover_path: 'Cover',
  logo_path: 'Logo',
  transport_enabled: 'Transport',
  registration_closes_at: 'Registration closes',
  add_ons_close_at: 'Add-ons close',
  requires_approval: 'Needs approval',
  allow_walk_ins: 'Walk-ins',
  bus_price: 'Bus price',
  starts_at: 'Starts',
  ends_at: 'Ends',
}

function show(v: unknown): string {
  if (v === null || v === undefined || v === '') return '—'
  if (typeof v === 'boolean') return v ? 'On' : 'Off'
  if (typeof v === 'object') return JSON.stringify(v)
  return String(v)
}

const role = (v: unknown) => (typeof v === 'string' && v in ROLE_LABEL ? ROLE_LABEL[v as StaffRole] : 'No staff role')
const stations = (v: unknown) => (Array.isArray(v) && v.length ? v.map((s) => stationLabel(String(s))).join(', ') : '—')

/** "Time to pay", "Registration closes": a settings field by its UI name. */
export function fieldLabel(key: string): string {
  const name = FIELD_NAMES[key] ?? key.replace(/_/g, ' ')
  return name.charAt(0).toUpperCase() + name.slice(1)
}

/** "Created event", "Changed setting": the plain label for an action. */
export function actionLabel(action: string): string {
  return LABELS[action]?.[0] ?? (action.startsWith('help_desk.') ? 'Help desk' : action.replace(/[._]/g, ' '))
}

export type FormattedAudit = { label: string; tone: PillTone; on: string; detail: string }

/** One formatter per action name. */
export function formatAudit(r: AuditRow, names: Record<string, string>): FormattedAudit {
  const d = r.details ?? {}
  const [label, tone] = LABELS[r.action] ?? (r.action.startsWith('help_desk.') ? ['Help desk', 'neutral'] : [r.action, 'neutral'])
  const person = r.target_id ? names[r.target_id] : undefined
  const ref = (d.reg_number ?? d.reference) as string | undefined
  const eventTitle = r.event?.title

  switch (r.action) {
    case 'event.settings_changed': {
      const changes = Object.entries(d).map(([k, v]) => {
        const c = v as { old?: unknown; new?: unknown }
        if (k === 'time_to_pay_hours') return `${FIELD_NAMES[k]}: ${show(c.old)}h → ${show(c.new)}h`
        return `${FIELD_NAMES[k] ?? k.replace(/_/g, ' ')}: ${show(c.old)} → ${show(c.new)}`
      })
      const firstKey = Object.keys(d)[0]
      return { label, tone, on: changes.length === 1 ? (FIELD_NAMES[firstKey] ?? firstKey.replace(/_/g, ' ')) : eventTitle ?? '—', detail: changes.join('; ') }
    }
    case 'event.scheduled_open_failed':
      return { label, tone, on: eventTitle ?? '—', detail: Array.isArray(d.problems) ? d.problems.join(' ') : '' }
    case 'church.added':
    case 'church.removed':
      return { label, tone, on: show(d.name), detail: '' }
    case 'church.renamed':
      return { label, tone, on: show(d.new ?? d.name), detail: `${show(d.old)} → ${show(d.new)}` }
    case 'event.created':
      return { label, tone, on: show(d.title ?? eventTitle), detail: '' }
    case 'staff.invited':
      return { label, tone, on: show(d.email), detail: [role(d.role), Array.isArray(d.stations) && d.stations.length ? stations(d.stations) : null].filter(Boolean).join(' · ') }
    case 'staff.invite_revoked':
      return { label, tone, on: show(d.email), detail: '' }
    case 'staff.invite_accepted':
      return { label, tone, on: person ?? show(d.email), detail: role(d.role) }
    case 'staff.role_changed':
      return { label, tone, on: person ?? '—', detail: `${role(d.old)} → ${role(d.new)}` }
    case 'staff.assigned':
      return { label, tone, on: person ?? '—', detail: [eventTitle, Array.isArray(d.stations) && d.stations.length ? stations(d.stations) : null].filter(Boolean).join(' · ') }
    case 'staff.unassigned':
      return { label, tone, on: person ?? '—', detail: eventTitle ?? '' }
    case 'staff.stations_changed':
      return { label, tone, on: person ?? '—', detail: `${eventTitle ? `${eventTitle}: ` : ''}${stations(d.old)} → ${stations(d.new)}` }
    case 'staff.mfa_reset':
      return { label, tone, on: person ?? '—', detail: 'They set up a new authenticator at next sign-in' }
    case 'payment.rejected':
      return { label, tone, on: show(ref), detail: show(d.reason) }
    case 'add_on.change_requested':
      return { label, tone, on: show(ref), detail: [d.change, d.amount != null ? formatMoney(d.amount as number) : null].filter(Boolean).join(' · ') }
    case 'export.bus_manifest':
      return { label, tone, on: show(d.bus), detail: eventTitle ?? '' }
    case 'bed.auto_assigned':
      return { label, tone, on: eventTitle ?? '—', detail: d.beds != null ? `${d.beds} beds` : '' }
    default:
      if (r.action.startsWith('export.')) return { label, tone, on: eventTitle ?? '—', detail: d.rows != null ? `${d.rows} rows` : '' }
      return { label, tone, on: ref ?? eventTitle ?? '—', detail: show(d.reason ?? d.status ?? '') === '—' ? '' : show(d.reason ?? d.status) }
  }
}

export type { Json }
