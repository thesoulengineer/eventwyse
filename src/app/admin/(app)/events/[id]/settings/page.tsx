import { Suspense } from 'react'
import Link from 'next/link'
import { getStaff } from '@/lib/auth'
import { createClient } from '@/lib/supabase/server'
import { basicsFromEvent } from '@/lib/event-form'
import { isEditable } from '@/lib/phases'
import { ROLE_LABEL, type StaffRole } from '@/lib/roles'
import { Pill } from '@/components/admin/pill'
import { PageHeader } from '@/components/admin/page-header'
import { TableSkeleton } from '@/components/admin/table-skeleton'
import { loadEvent } from '../../load'
import { BasicsForm, Section } from '../../basics-form'
import { LogoField } from './logo-field'

export default function EventSettingsPage(props: PageProps<'/admin/events/[id]/settings'>) {
  return (
    <Suspense fallback={<TableSkeleton />}>
      <EventSettings params={props.params} />
    </Suspense>
  )
}

async function EventSettings({ params }: { params: PageProps<'/admin/events/[id]/settings'>['params'] }) {
  const { id } = await params
  const staff = await getStaff()
  const event = await loadEvent(id)
  const isSuper = staff.role === 'super_admin'
  const supabase = await createClient()

  if (!isEditable(event.phase)) {
    return (
      <>
        <PageHeader title="Settings" description={event.title} />
        <p className="rounded-lg border border-neutral-200 bg-white p-5 text-neutral-600">
          Settings are locked from event day. Changes now go through the help desk.
        </p>
      </>
    )
  }

  const [{ count }, directory] = await Promise.all([
    supabase.from('registrations').select('id', { count: 'exact', head: true }).eq('event_id', id).not('status', 'in', '(cancelled,expired)'),
    isSuper ? supabase.rpc('staff_directory') : Promise.resolve({ data: null }),
  ])
  // Organisers can't read other staff profiles: only super admins see the list.
  const assigned = (directory.data ?? [])
    .filter((p) => p.kind === 'person' && ((p.assignments as { event_id: string }[]) ?? []).some((a) => a.event_id === id))
    .map((p) => ({ id: p.profile_id!, name: p.full_name || p.email, role: p.staff_role as StaffRole }))

  return (
    <BasicsForm
      mode="settings"
      eventId={event.id}
      initial={basicsFromEvent(event)}
      slugLocked={event.phase !== 'draft'}
      canEditPayment={isSuper}
      subtitle={event.title}
      registrations={count ?? 0}
    >
      <Section title="Branding and organisers" description="Organisers are assigned by an admin.">
        <LogoField eventId={event.id} path={event.logo_path} />
        {isSuper ? (
          <>
            <ul className="flex flex-col divide-y divide-neutral-100">
              {assigned.length ? (
                assigned.map((p) => (
                  <li key={p.id} className="flex items-center justify-between py-2 text-sm">
                    <span>{p.name}</span>
                    <Pill tone="neutral">{ROLE_LABEL[p.role]}</Pill>
                  </li>
                ))
              ) : (
                <li className="py-2 text-[13px] text-neutral-600">No one assigned yet. Super admins see every event.</li>
              )}
            </ul>
            <Link href={`/admin/events/${event.id}/setup/5`} className="text-[13px] font-medium">
              Change who runs this event
            </Link>
          </>
        ) : null}
      </Section>
    </BasicsForm>
  )
}
