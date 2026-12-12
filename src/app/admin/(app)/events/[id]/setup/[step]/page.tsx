import { Suspense } from 'react'
import Link from 'next/link'
import { notFound, redirect } from 'next/navigation'
import { requireSuperAdmin } from '@/lib/auth'
import { createClient } from '@/lib/supabase/server'
import { basicsFromEvent } from '@/lib/event-form'
import { isEditable } from '@/lib/phases'
import { Button } from '@/components/ui/button'
import { PageHeader } from '@/components/admin/page-header'
import { TableSkeleton } from '@/components/admin/table-skeleton'
import { WizardStepper, WIZARD_STEPS, nextStep, previousStep } from '@/components/admin/wizard-stepper'
import { loadEvent } from '../../../load'
import { BasicsForm } from '../../../basics-form'
import { FormBuilder, type Question } from './form-builder'
import { PublishStep, type StaffOption } from './publish-step'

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

  if (step === 3 || step === 4) {
    const s = WIZARD_STEPS[step - 1]
    return (
      <>
        <PageHeader
          title={s.name}
          description={`Step ${step} of 5 · optional`}
          actions={
            <>
              <Button asChild variant="outline" className="h-10 px-3.5 text-sm">
                <Link href={`/admin/events/${id}/setup/${previousStep(step)}`}>← Back</Link>
              </Button>
              <Button asChild className="h-10 px-3.5 text-sm">
                <Link href={`/admin/events/${id}/setup/${nextStep(step)}`}>Continue →</Link>
              </Button>
            </>
          }
        />
        <div className="grid gap-5 lg:grid-cols-[240px_minmax(0,1fr)]">
          <WizardStepper current={step} eventId={id} />
          <div className="flex flex-col items-start gap-2 self-start rounded-lg border border-dashed border-neutral-300 bg-white p-6 text-neutral-600">
            <p className="font-medium text-neutral-900">Coming soon</p>
            <p>
              {step === 3 ? 'Meal packages' : 'Accommodation and buses'} arrive with add-ons. You can publish without them and add them
              later.
            </p>
          </div>
        </div>
      </>
    )
  }

  // Step 5: organisers & publish
  const [{ data: directory }, { count: questionCount }] = await Promise.all([
    supabase.rpc('staff_directory'),
    supabase.from('event_questions').select('id', { count: 'exact', head: true }).eq('event_id', id),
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

  return <PublishStep event={event} staff={staff} questionCount={questionCount ?? 0} />
}
