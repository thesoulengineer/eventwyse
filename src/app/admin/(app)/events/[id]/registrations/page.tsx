import { Suspense } from 'react'
import { createClient } from '@/lib/supabase/server'
import { TableSkeleton } from '@/components/admin/table-skeleton'
import { isStatus, regCode } from '@/lib/registrations'
import { loadEvent } from '../../load'
import { RegistrationsView, type RegRow } from './registrations-view'

export default function RegistrationsPage(props: PageProps<'/admin/events/[id]/registrations'>) {
  return (
    <Suspense fallback={<TableSkeleton rows={8} />}>
      <Registrations {...props} />
    </Suspense>
  )
}

async function Registrations({ params, searchParams }: PageProps<'/admin/events/[id]/registrations'>) {
  const { id } = await params
  const sp = await searchParams
  await loadEvent(id)
  const supabase = await createClient()
  const { data, error } = await supabase
    .from('registrations')
    .select('id, reg_number, full_name, whatsapp, status, created_at, is_walk_in, payments(kind, status, due_at)')
    .eq('event_id', id)
    .order('created_at', { ascending: false })
  if (error) throw new Error(error.message)

  const rows: RegRow[] = (data ?? []).map((r) => {
    const open = r.payments.find((p) => p.kind === 'registration' && p.status === 'awaiting_payment')
    return {
      id: r.id,
      ref: regCode(r.reg_number),
      name: r.full_name,
      whatsapp: r.whatsapp,
      status: r.status,
      createdAt: r.created_at,
      deadline: r.status === 'awaiting_payment' ? (open?.due_at ?? null) : null,
      walkIn: r.is_walk_in,
    }
  })

  return (
    <RegistrationsView
      eventId={id}
      rows={rows}
      initialStatus={isStatus(sp.status) ? sp.status : null}
      initialSort={sp.sort === 'deadline' ? 'deadline' : 'registered'}
    />
  )
}
