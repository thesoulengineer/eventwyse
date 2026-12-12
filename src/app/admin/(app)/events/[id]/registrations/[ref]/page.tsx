import { Suspense } from 'react'
import { notFound } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { TableSkeleton } from '@/components/admin/table-skeleton'
import { AUTOMATIC_MESSAGES } from '@/lib/messages'
import { formatMoney } from '@/lib/format'
import { lineItems, parseRegCode, regCode } from '@/lib/registrations'
import { loadEvent } from '../../../load'
import { AttendeeView, type AttendeeData, type HistoryItem } from './attendee-view'

export default function AttendeePage(props: PageProps<'/admin/events/[id]/registrations/[ref]'>) {
  return (
    <Suspense fallback={<TableSkeleton rows={6} />}>
      <Attendee params={props.params} />
    </Suspense>
  )
}

const MESSAGE_NAME: Record<string, string> = {
  ...Object.fromEntries(AUTOMATIC_MESSAGES.map((m) => [m.key, m.name])),
  broadcast: 'Broadcast',
  direct: 'Message',
}

type Details = Record<string, unknown>

/** One line per history entry; the database gives kind/action/details. */
function historyLine(kind: string, action: string, d: Details, actor: string | null): { text: string; tone: HistoryItem['tone'] } {
  const by = actor ? ` by ${actor}` : ''
  const s = (k: string) => (d[k] === undefined || d[k] === null ? '' : String(d[k]))
  if (kind === 'note') return { text: `Note${by}: ${s('body')}`, tone: 'neutral' }
  if (kind === 'checkin') return { text: `Checked in${by}`, tone: 'green' }
  if (kind === 'message') {
    const name = MESSAGE_NAME[action] ?? action
    const what = s('subject') ? `${name} “${s('subject')}”` : `${name} email`
    if (d.status === 'sent') return { text: `${what} sent`, tone: 'green' }
    if (d.status === 'failed') return { text: `${what} failed: ${s('error')}`, tone: 'red' }
    if (d.status === 'cancelled') return { text: `${what} not sent`, tone: 'neutral' }
    return { text: `${what} queued`, tone: 'amber' }
  }
  switch (action) {
    case 'registration.created':
      return { text: Number(d.amount_due) > 0 ? `Registered · seat held · ${formatMoney(Number(d.amount_due))} due` : 'Registered', tone: 'dark' }
    case 'registration.approved':
      return { text: `Approved${by}`, tone: 'green' }
    case 'registration.declined':
      return { text: `Declined${by} · ${s('reason')}`, tone: 'red' }
    case 'registration.cancelled':
      return { text: d.by === 'attendee' ? 'Cancelled by the attendee' : `Cancelled${by}`, tone: 'red' }
    case 'registration.hold_expired':
      return { text: `Seat released · ${s('reason')}`, tone: 'red' }
    case 'registration.ticket_resent':
      return { text: `Ticket resent${by}`, tone: 'neutral' }
    case 'message.direct':
      return { text: `Message${by}: ${s('subject')}`, tone: 'neutral' }
    case 'payment.pop_submitted':
      return { text: `PoP uploaded · ${s('reference')}`, tone: 'amber' }
    case 'payment.accepted':
      return { text: `Payment confirmed${by} · ${s('reference')}`, tone: 'green' }
    case 'payment.rejected':
      return { text: `PoP rejected${by} · ${s('reason')}`, tone: 'red' }
    case 'add_on.change_requested':
      return { text: `Add-on change requested · ${s('reference')}`, tone: 'amber' }
    case 'add_on.changed':
      return { text: `Add-ons updated${by}`, tone: 'green' }
    case 'add_on.change_lapsed':
      return { text: `Add-on change lapsed · ${s('reason')}`, tone: 'neutral' }
    default:
      return { text: `${action.replace(/[._]/g, ' ')}${by}`, tone: 'neutral' }
  }
}

async function Attendee({ params }: { params: PageProps<'/admin/events/[id]/registrations/[ref]'>['params'] }) {
  const { id, ref } = await params
  const event = await loadEvent(id)
  const number = parseRegCode(decodeURIComponent(ref))
  if (number === null) notFound()

  const supabase = await createClient()
  const { data: reg } = await supabase
    .from('registrations')
    .select('*, meal_packages(name), accommodation_options(name)')
    .eq('event_id', id)
    .eq('reg_number', number)
    .maybeSingle()
  if (!reg) notFound()

  const [answers, payments, seat, bed, history, account, marker] = await Promise.all([
    supabase.from('answers').select('value, event_questions(label, type, sort_order)').eq('registration_id', reg.id),
    supabase
      .from('payments')
      .select('id, kind, reference, amount_due, line_items, status, method, due_at, updated_at, created_at, proofs(id, storage_path, status, rejection_reason, uploaded_at, reviewed_at)')
      .eq('registration_id', reg.id)
      .order('created_at'),
    supabase.from('seat_assignments').select('seat_number, buses(name, plate, departs_at, pickup_point)').eq('registration_id', reg.id).maybeSingle(),
    supabase.from('bed_assignments').select('bed_number, accommodation_blocks(name)').eq('registration_id', reg.id).maybeSingle(),
    supabase.rpc('registration_history', { p_registration_id: reg.id }),
    reg.user_id ? supabase.rpc('registration_account', { p_registration_id: reg.id }) : Promise.resolve({ data: null }),
    reg.meal_package_id ? supabase.rpc('meal_package_marker', { p_package_id: reg.meal_package_id }) : Promise.resolve({ data: null }),
  ])

  const proofPaths = (payments.data ?? []).flatMap((p) => p.proofs.map((pr) => pr.storage_path))
  const { data: signed } = proofPaths.length ? await supabase.storage.from('pop').createSignedUrls(proofPaths, 900) : { data: [] }
  const urls = new Map((signed ?? []).map((s) => [s.path, s.error ? null : s.signedUrl]))

  const historyItems: HistoryItem[] = (history.data ?? []).map((h, i) => {
    const line = historyLine(h.kind, h.action, (h.details ?? {}) as Details, h.actor_name)
    return { key: `${h.at}-${i}`, at: h.at, ...line }
  })

  const acct = Array.isArray(account.data) ? account.data[0] : null
  const data: AttendeeData = {
    eventId: id,
    eventTitle: event.title,
    eventStartsAt: event.starts_at,
    id: reg.id,
    ref: regCode(reg.reg_number),
    name: reg.full_name,
    status: reg.status,
    createdAt: reg.created_at,
    confirmedAt: reg.confirmed_at,
    whatsapp: reg.whatsapp,
    dateOfBirth: reg.date_of_birth,
    gender: reg.gender,
    homeChurch: reg.home_church,
    guardianName: reg.guardian_name,
    guardianPhone: reg.guardian_phone,
    walkIn: reg.is_walk_in,
    email: acct?.email ?? null,
    accountSince: acct?.account_created_at ?? null,
    accountEvents: acct?.events_count ?? null,
    mealPackage: (reg.meal_packages as { name: string } | null)?.name ?? null,
    mealMarker: (marker.data as string | null) ?? null,
    wantsBus: reg.wants_bus,
    accommodation: (reg.accommodation_options as { name: string } | null)?.name ?? null,
    bed: bed.data ? `${(bed.data.accommodation_blocks as { name: string }).name} · bed ${bed.data.bed_number}` : null,
    seat: seat.data
      ? {
          seat: seat.data.seat_number,
          ...(seat.data.buses as { name: string; plate: string | null; departs_at: string | null; pickup_point: string | null }),
        }
      : null,
    answers: (answers.data ?? [])
      .map((a) => {
        const q = a.event_questions as { label: string; type: string; sort_order: number }
        return { label: q.label, type: q.type, sort: q.sort_order, value: a.value }
      })
      .sort((a, b) => a.sort - b.sort),
    payments: (payments.data ?? []).map((p) => ({
      id: p.id,
      kind: p.kind,
      reference: p.reference,
      amount: Number(p.amount_due),
      lines: lineItems(p.line_items),
      status: p.status,
      method: p.method,
      dueAt: p.due_at,
      acceptedAt: p.status === 'accepted' ? p.updated_at : null,
      proofs: p.proofs
        .map((pr) => ({
          id: pr.id,
          url: urls.get(pr.storage_path) ?? null,
          isPdf: pr.storage_path.toLowerCase().endsWith('.pdf'),
          status: pr.status,
          reason: pr.rejection_reason,
          uploadedAt: pr.uploaded_at,
        }))
        // Newest first; a proof still waiting is newer than reviewed ones uploaded at the same moment.
        .sort((a, b) => Date.parse(b.uploadedAt) - Date.parse(a.uploadedAt) || Number(b.status === 'submitted') - Number(a.status === 'submitted')),
    })),
    checkedIn: (history.data ?? []).some((h) => h.kind === 'checkin'),
    history: historyItems,
  }

  return <AttendeeView data={data} />
}
