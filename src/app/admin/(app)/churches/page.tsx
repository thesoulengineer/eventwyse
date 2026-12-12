import { Suspense } from 'react'
import { requireSuperAdmin } from '@/lib/auth'
import { createClient } from '@/lib/supabase/server'
import { PageHeader } from '@/components/admin/page-header'
import { TableSkeleton } from '@/components/admin/table-skeleton'
import { ChurchesView } from './churches-view'

export default function ChurchesPage() {
  return (
    <>
      <PageHeader
        title="Churches"
        description="The home churches attendees pick from. Anyone not on the list can still type their church."
      />
      <Suspense fallback={<TableSkeleton />}>
        <Churches />
      </Suspense>
    </>
  )
}

async function Churches() {
  await requireSuperAdmin()
  const supabase = await createClient()
  const { data, error } = await supabase.from('churches').select('id, name').order('name')
  if (error) throw new Error(error.message)
  return <ChurchesView churches={data ?? []} />
}
