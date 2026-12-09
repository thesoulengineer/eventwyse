import type { Metadata } from 'next'
import Link from 'next/link'
import { Suspense } from 'react'
import { Download } from 'lucide-react'
import { requireSuperAdmin } from '@/lib/auth'
import { createClient } from '@/lib/supabase/server'
import { PAGE_SIZE, formatAudit, parseFilters, queryAudit, targetNames } from '@/lib/audit'
import { formatWhen } from '@/lib/format'
import { Button } from '@/components/ui/button'
import { PageHeader } from '@/components/admin/page-header'
import { Pill } from '@/components/admin/pill'
import { TableSkeleton } from '@/components/admin/table-skeleton'
import { AuditFiltersBar } from './audit-filters'

export const metadata: Metadata = { title: 'Audit log · Sedibeng Events' }

export default function AuditPage({ searchParams }: PageProps<'/admin/audit'>) {
  return (
    <Suspense fallback={<TableSkeleton rows={8} />}>
      <Audit searchParams={searchParams} />
    </Suspense>
  )
}

async function Audit({ searchParams }: { searchParams: PageProps<'/admin/audit'>['searchParams'] }) {
  await requireSuperAdmin()
  const params = await searchParams
  const filters = parseFilters(params)
  const supabase = await createClient()

  const [{ rows, count }, staff, events] = await Promise.all([
    queryAudit(supabase, filters),
    supabase.from('profiles').select('id, full_name, email').not('staff_role', 'is', null).order('full_name'),
    supabase.from('events').select('id, title').order('starts_at', { ascending: false }),
  ])
  const names = await targetNames(supabase, rows)
  const pages = Math.max(1, Math.ceil(count / PAGE_SIZE))
  const qs = new URLSearchParams(
    Object.entries({ person: filters.person, action: filters.action, event: filters.event, when: filters.when }).filter(([, v]) => v !== 'all'),
  )
  const pageHref = (p: number) => `/admin/audit?${new URLSearchParams([...qs, ['page', String(p)]])}`

  return (
    <>
      <PageHeader
        title="Audit log"
        description="Every change, who made it and when. Kept for 12 months."
        actions={
          <Button asChild variant="outline" className="h-10 px-3.5 text-sm">
            <a href={`/admin/audit/export?${qs}`} download>
              <Download aria-hidden /> Export
            </a>
          </Button>
        }
      />
      <AuditFiltersBar
        filters={filters}
        people={(staff.data ?? []).map((p) => ({ id: p.id, name: p.full_name || p.email || 'Unknown' }))}
        events={events.data ?? []}
      />
      {rows.length === 0 ? (
        <div className="rounded-lg border border-dashed border-neutral-300 bg-white p-6 text-neutral-600">Nothing matches these filters.</div>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-neutral-200 bg-white">
          <table className="w-full border-collapse">
            <thead>
              <tr>
                {['When', 'Who', 'Action', 'On', 'Details'].map((h) => (
                  <th key={h} scope="col" className="border-b border-neutral-200 px-3 py-2.5 text-left text-xs font-medium whitespace-nowrap text-neutral-500">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const f = formatAudit(r, names)
                return (
                  <tr key={r.id}>
                    <td className="border-b border-neutral-100 p-3 text-[13px] whitespace-nowrap text-neutral-500 tabular-nums">
                      <time dateTime={r.at}>{formatWhen(r.at)}</time>
                    </td>
                    <td className="border-b border-neutral-100 p-3 font-medium whitespace-nowrap">{r.actor ? r.actor.full_name || r.actor.email : 'System'}</td>
                    <td className="border-b border-neutral-100 p-3"><Pill tone={f.tone}>{f.label}</Pill></td>
                    <td className="border-b border-neutral-100 p-3">{f.on}</td>
                    <td className="border-b border-neutral-100 p-3 text-[13px] text-neutral-600">{f.detail}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
      {pages > 1 ? (
        <nav aria-label="Pages" className="flex items-center justify-between text-sm text-neutral-600">
          <span>
            Page {filters.page} of {pages} · {count} entries
          </span>
          <span className="flex gap-2">
            {filters.page > 1 ? <Button asChild variant="outline" className="h-9 text-sm"><Link href={pageHref(filters.page - 1)}>Newer</Link></Button> : null}
            {filters.page < pages ? <Button asChild variant="outline" className="h-9 text-sm"><Link href={pageHref(filters.page + 1)}>Older</Link></Button> : null}
          </span>
        </nav>
      ) : null}
    </>
  )
}
