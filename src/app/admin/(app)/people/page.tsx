import type { Metadata } from 'next'
import { Suspense } from 'react'
import { requireSuperAdmin } from '@/lib/auth'
import { createClient } from '@/lib/supabase/server'
import { TableSkeleton } from '@/components/admin/table-skeleton'
import { PeopleView } from './people-view'

export const metadata: Metadata = { title: 'Organisers · Sedibeng Events' }

export default function PeoplePage() {
  return (
    <Suspense fallback={<TableSkeleton />}>
      <People />
    </Suspense>
  )
}

async function People() {
  const me = await requireSuperAdmin()
  const supabase = await createClient()
  const [directory, events, buses] = await Promise.all([
    supabase.rpc('staff_directory'),
    supabase.from('events').select('id, title, starts_at, phase').neq('phase', 'wrapped_up').order('starts_at'),
    supabase.from('buses').select('id, name, event_id').order('name'),
  ])
  if (directory.error) throw new Error(directory.error.message)

  return (
    <PeopleView
      meId={me.id}
      people={directory.data ?? []}
      events={(events.data ?? []).map((e) => ({ id: e.id, title: e.title }))}
      buses={buses.data ?? []}
    />
  )
}
