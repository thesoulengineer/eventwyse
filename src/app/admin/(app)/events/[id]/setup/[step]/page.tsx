import { Suspense } from 'react'
import { notFound, redirect } from 'next/navigation'
import { requireSuperAdmin } from '@/lib/auth'
import { createClient } from '@/lib/supabase/server'
import { basicsFromEvent } from '@/lib/event-form'
import { isEditable } from '@/lib/phases'
import { TableSkeleton } from '@/components/admin/table-skeleton'
import { loadEvent } from '../../../load'
import { BasicsForm } from '../../../basics-form'
import { FormBuilder, type Question } from './form-builder'
import { PublishStep, type StaffOption } from './publish-step'
import { CateringSetup, type Slot } from './catering-setup'
import { StaySetup } from './stay-setup'
import { eventDays } from '@/lib/add-ons'
import { toLocalDate } from '@/lib/datetime'
import { optionRows } from '../../accommodation/summary'

export default function SetupStepPage(props: PageProps<'/admin/events/[id]/setup/[step]'>) {
  return (
    <Suspense fallback={<TableSkeleton />}>
      <SetupStep params={props.params} />
    </Suspense>
  )
}

async function SetupStep({ params }: { params: PageProps<'/admin/events/[id]/setup/[step]'>['params'] }) {
  const { id, step: raw } = await params
  const step = Number(raw)
  if (![1, 2, 3, 4, 5].includes(step)) notFound()
  await requireSuperAdmin()
  const event = await loadEvent(id)
  // Setup is for drafts and events that are still editable; after that, Overview.
  if (!isEditable(event.phase)) redirect(`/admin/events/${id}`)
  const supabase = await createClient()

  if (step === 1) {
    return (
      <BasicsForm mode="wizard" eventId={event.id} initial={basicsFromEvent(event)} slugLocked={event.phase !== 'draft'} canEditPayment />
    )
  }

  if (step === 2) {
    const { data: rows } = await supabase
      .from('event_questions')
      .select('id, label, help_text, type, options, required, show_if, sort_order, is_dietary')
      .eq('event_id', id)
      .order('sort_order')
      .order('created_at')
    const questions = rows ?? []
    // A question with answers keeps its type and can't be deleted.
    const counts = await Promise.all(
      questions.map((q) => supabase.from('answers').select('question_id', { count: 'exact', head: true }).eq('question_id', q.id)),
    )
    return (
      <FormBuilder
        eventId={id}
        draft={event.phase === 'draft'}
        initial={questions.map((q, i) => ({ ...q, answered: (counts[i].count ?? 0) > 0 }) as Question)}
      />
    )
  }

  if (step === 3) {
    const [{ data: slots }, { data: packages }, { data: links }, { data: regs }] = await Promise.all([
      supabase.from('meal_slots').select('id, day, meal').eq('event_id', id).order('day').order('meal'),
      supabase.from('meal_packages').select('id, name, price, sort_order').eq('event_id', id).order('sort_order').order('name'),
      supabase.from('meal_package_slots').select('package_id, meal_slot_id, meal_packages!inner(event_id)').eq('meal_packages.event_id', id),
      supabase.from('registrations').select('meal_package_id').eq('event_id', id).not('meal_package_id', 'is', null),
    ])
    return (
      <CateringSetup
        eventId={id}
        days={eventDays(event.starts_at, event.ends_at)}
        slots={(slots ?? []) as Slot[]}
        packages={(packages ?? []).map((p) => ({
          id: p.id,
          name: p.name,
          price: Number(p.price),
          slotIds: (links ?? []).filter((l) => l.package_id === p.id).map((l) => l.meal_slot_id),
          sold: (regs ?? []).filter((r) => r.meal_package_id === p.id).length,
        }))}
        closeDate={toLocalDate(event.add_ons_close_at)}
      />
    )
  }

  if (step === 4) {
    const [{ data: summary }, { data: buses }] = await Promise.all([
      supabase.rpc('accommodation_summary', { p_event_id: id }),
      supabase
        .from('buses')
        .select('id, name, rows, seats_left, seats_right, seat_count, pickup_point, departs_at')
        .eq('event_id', id)
        .order('name'),
    ])
    return (
      <StaySetup
        eventId={id}
        options={optionRows(summary)}
        transport={event.transport_enabled}
        busPrice={Number(event.bus_price)}
        buses={buses ?? []}
        closeDate={toLocalDate(event.add_ons_close_at)}
      />
    )
  }

  // Step 5: organisers & publish
  const [{ data: directory }, { count: questionCount }, { count: packages }, { count: options }, { count: buses }] = await Promise.all([
    supabase.rpc('staff_directory'),
    supabase.from('event_questions').select('id', { count: 'exact', head: true }).eq('event_id', id),
    supabase.from('meal_packages').select('id', { count: 'exact', head: true }).eq('event_id', id),
    supabase.from('accommodation_options').select('id', { count: 'exact', head: true }).eq('event_id', id),
    supabase.from('buses').select('id', { count: 'exact', head: true }).eq('event_id', id),
  ])
  const staff: StaffOption[] = (directory ?? [])
    .filter((p) => p.kind === 'person' && p.profile_id && (p.staff_role === 'organiser' || p.staff_role === 'checkin'))
    .map((p) => {
      const assignment = ((p.assignments as { event_id: string; stations: string[] }[]) ?? []).find((a) => a.event_id === id)
      return {
        id: p.profile_id!,
        name: p.full_name || p.email,
        email: p.email,
        role: p.staff_role,
        assigned: Boolean(assignment),
        stations: assignment?.stations ?? [],
      }
    })
    .sort((a, b) => Number(b.role === 'organiser') - Number(a.role === 'organiser') || a.name.localeCompare(b.name))

  return (
    <PublishStep
      event={event}
      staff={staff}
      questionCount={questionCount ?? 0}
      addOns={{ packages: packages ?? 0, options: options ?? 0, buses: buses ?? 0 }}
    />
  )
}
