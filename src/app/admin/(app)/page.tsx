import { Suspense } from 'react'
import { getStaff } from '@/lib/auth'
import { createClient } from '@/lib/supabase/server'
import { TableSkeleton } from '@/components/admin/table-skeleton'
import { EventsView } from './events-view'

export default function AdminHomePage() {
  return (
    <Suspense fallback={<TableSkeleton />}>
      <AdminHome />
    </Suspense>
  )
}

async function AdminHome() {
  const staff = await getStaff()
  const supabase = await createClient()
  const isSuper = staff.role === 'super_admin'

  const [{ data: events, error }, directory] = await Promise.all([
    supabase.rpc('admin_event_summaries'),
    isSuper ? supabase.rpc('staff_directory') : Promise.resolve({ data: null }),
  ])
  if (error) throw new Error(error.message)

  const people = directory.data ?? []
  return (
    <EventsView
      isSuperAdmin={isSuper}
      events={events ?? []}
      organiserCount={people.filter((p) => p.kind === 'person' && p.staff_role === 'organiser').length}
      pendingInvites={people.filter((p) => p.kind === 'invite').length}
    />
  )
}
