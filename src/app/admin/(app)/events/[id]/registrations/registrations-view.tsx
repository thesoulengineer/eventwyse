'use client'

import { useDeferredValue, useState, useTransition } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Download } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { PageHeader } from '@/components/admin/page-header'
import { StatusBadge } from '@/components/admin/status-badge'
import { formatRelative, formatWhen } from '@/lib/format'
import { STATUS_FILTERS, STATUS_LABEL, type RegistrationStatus } from '@/lib/registrations'
import { cn } from '@/lib/utils'
import { exportCsv } from '../loop-actions'

export type RegRow = {
  id: string
  ref: string
  name: string
  whatsapp: string
  status: RegistrationStatus
  createdAt: string
  deadline: string | null
  walkIn: boolean
}

type Sort = 'registered' | 'deadline'

function digits(s: string) {
  return s.replace(/\D/g, '')
}

export function RegistrationsView({
  eventId,
  rows,
  initialStatus,
  initialSort,
}: {
  eventId: string
  rows: RegRow[]
  initialStatus: RegistrationStatus | null
  initialSort: Sort
}) {
  const router = useRouter()
  const [status, setStatus] = useState<RegistrationStatus | null>(initialStatus)
  const [sort, setSort] = useState<Sort>(initialSort)
  const [query, setQuery] = useState('')
  const q = useDeferredValue(query.trim().toLowerCase())
  const [exporting, startExport] = useTransition()
  // Rendered once per request on the server, so "now" is stable enough for highlighting.
  const [now] = useState(() => Date.now())

  const counts = rows.reduce<Record<string, number>>((acc, r) => ({ ...acc, [r.status]: (acc[r.status] ?? 0) + 1 }), {})

  function setUrl(next: { status?: RegistrationStatus | null; sort?: Sort }) {
    const s = next.status !== undefined ? next.status : status
    const o = next.sort ?? sort
    const params = new URLSearchParams()
    if (s) params.set('status', s)
    if (o === 'deadline') params.set('sort', 'deadline')
    router.replace(`/admin/events/${eventId}/registrations${params.size ? `?${params}` : ''}`, { scroll: false })
  }

  const shown = rows
    .filter((r) => !status || r.status === status)
    .filter((r) => {
      if (!q) return true
      const d = digits(q)
      return (
        r.name.toLowerCase().includes(q) ||
        r.ref.toLowerCase().includes(q) ||
        (d.length >= 3 && digits(r.whatsapp).includes(d))
      )
    })
    .sort((a, b) =>
      sort === 'deadline'
        ? (a.deadline ? Date.parse(a.deadline) : Infinity) - (b.deadline ? Date.parse(b.deadline) : Infinity)
        : Date.parse(b.createdAt) - Date.parse(a.createdAt),
    )

  return (
    <>
      <PageHeader
        title="Registrations"
        description={`${shown.length} shown · filter by status`}
        actions={
          <Button
            variant="outline"
            className="h-10 px-3.5 text-sm"
            disabled={exporting}
            onClick={() =>
              startExport(async () => {
                const r = await exportCsv(eventId, status)
                if (!r.ok) return void toast.error(r.error)
                const url = URL.createObjectURL(new Blob([r.data.csv], { type: 'text/csv;charset=utf-8' }))
                const a = document.createElement('a')
                a.href = url
                a.download = r.data.filename
                a.click()
                URL.revokeObjectURL(url)
              })
            }
          >
            <Download aria-hidden /> {exporting ? 'Exporting…' : 'Export CSV'}
          </Button>
        }
      />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div role="group" aria-label="Filter by status" className="flex flex-wrap gap-1 rounded-lg bg-neutral-100 p-[3px]">
          {[null, ...STATUS_FILTERS].map((s) => (
            <button
              key={s ?? 'all'}
              type="button"
              aria-pressed={status === s}
              onClick={() => {
                setStatus(s)
                setUrl({ status: s })
              }}
              className={cn(
                'min-h-[34px] rounded-md px-3 text-[13px] font-medium',
                status === s ? 'bg-white text-neutral-950 shadow-sm' : 'text-neutral-600 hover:text-neutral-950',
              )}
            >
              {s ? STATUS_LABEL[s] : 'All'} <span className="text-neutral-500">{s ? (counts[s] ?? 0) : rows.length}</span>
            </button>
          ))}
        </div>
        <div className="flex items-center gap-2">
          <label htmlFor="reg-sort" className="text-[13px] text-neutral-600">
            Sort
          </label>
          <select
            id="reg-sort"
            value={sort}
            onChange={(e) => {
              const v = e.target.value as Sort
              setSort(v)
              setUrl({ sort: v })
            }}
            className="h-10 rounded-md border border-neutral-200 bg-white px-2 text-sm"
          >
            <option value="registered">Registered (newest)</option>
            <option value="deadline">Deadline (soonest)</option>
          </select>
          <label htmlFor="reg-search" className="sr-only">
            Search by name, ref or phone
          </label>
          <Input
            id="reg-search"
            placeholder="Search name, ref or phone…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className="h-10 w-64 bg-white text-sm"
          />
        </div>
      </div>

      {shown.length === 0 ? (
        <p className="rounded-lg border border-dashed border-neutral-300 bg-white p-5 text-neutral-600">
          {q ? `No registrations match “${query.trim()}”.` : 'No registrations with this status.'}
        </p>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-neutral-200 bg-white">
          <table className="w-full border-collapse text-sm">
            <thead>
              <tr>
                {['Ref', 'Name', 'WhatsApp', 'Status', 'Registered', 'Deadline'].map((h) => (
                  <th key={h} className="border-b border-neutral-200 px-4 py-2.5 text-left text-xs font-medium text-neutral-500">
                    {h}
                  </th>
                ))}
                <th className="border-b border-neutral-200 px-4 py-2.5">
                  <span className="sr-only">Open</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {shown.map((r) => {
                const href = `/admin/events/${eventId}/registrations/${r.ref}`
                const soon = r.deadline && Date.parse(r.deadline) - now < 24 * 3600_000
                return (
                  <tr
                    key={r.id}
                    className="cursor-pointer hover:bg-neutral-50"
                    onClick={(e) => {
                      if (!(e.target as HTMLElement).closest('a,button')) router.push(href)
                    }}
                  >
                    <td className="border-b border-neutral-100 px-4 py-3 font-mono text-[13px]">{r.ref}</td>
                    <td className="border-b border-neutral-100 px-4 py-3 font-medium">
                      {r.name}
                      {r.walkIn ? <span className="ml-2 text-xs font-normal text-neutral-500">Walk-in</span> : null}
                    </td>
                    <td className="border-b border-neutral-100 px-4 py-3 text-neutral-600">{r.whatsapp}</td>
                    <td className="border-b border-neutral-100 px-4 py-3">
                      <StatusBadge status={r.status} />
                    </td>
                    <td className="border-b border-neutral-100 px-4 py-3 text-neutral-600" title={formatWhen(r.createdAt)}>
                      {formatRelative(r.createdAt)}
                    </td>
                    <td className={cn('border-b border-neutral-100 px-4 py-3', soon ? 'font-medium text-amber-700' : 'text-neutral-600')}>
                      {r.deadline ? formatWhen(r.deadline) : '—'}
                    </td>
                    <td className="border-b border-neutral-100 px-4 py-3 text-right">
                      <Link href={href} className="text-[13px] font-medium" aria-label={`Open ${r.name}`}>
                        Open
                      </Link>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
    </>
  )
}
