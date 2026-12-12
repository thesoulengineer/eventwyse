'use client'

import { useMemo, useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { Printer, Search } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { PageHeader } from '@/components/admin/page-header'
import { NameBadge } from '@/components/badge/name-badge'
import { badgeFontVars } from '@/components/badge/badge-fonts'
import { BADGE_ROLES, BADGE_ROLE_LABEL, type BadgeRole } from '@/lib/add-ons'
import { formatDateRange } from '@/lib/format'
import { setBadgeRole } from '../add-on-actions'

type Person = { id: string; ref: string; name: string; church: string | null; role: BadgeRole }
export type Paper = '4x6' | 'a4' | 'letter'

export const PAPER_LABEL: Record<Paper, string> = {
  '4x6': '4×6 in, one per page',
  a4: 'A4, 4 per page',
  letter: 'Letter, 4 per page',
}

export function BadgesView({
  eventId,
  event,
  people: initial,
  sampleBarcode,
}: {
  eventId: string
  event: { title: string; startsAt: string; endsAt: string | null; venue: string | null }
  people: Person[]
  sampleBarcode: string
}) {
  const router = useRouter()
  const [people, setPeople] = useState(initial)
  const [paper, setPaper] = useState<Paper>('4x6')
  const [which, setWhich] = useState<'all' | 'selected'>('all')
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [query, setQuery] = useState('')
  const [roleFilter, setRoleFilter] = useState<BadgeRole | ''>('')
  const [, start] = useTransition()

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase()
    return people.filter(
      (p) => (!roleFilter || p.role === roleFilter) && (!q || p.name.toLowerCase().includes(q) || p.ref.toLowerCase().includes(q)),
    )
  }, [people, query, roleFilter])
  const count = which === 'all' ? people.length : selected.size
  const allShown = shown.length > 0 && shown.every((p) => selected.has(p.id))

  function changeRole(p: Person, role: BadgeRole) {
    const before = p.role
    setPeople((all) => all.map((x) => (x.id === p.id ? { ...x, role } : x)))
    start(async () => {
      const r = await setBadgeRole(eventId, p.id, role)
      if (!r.ok) {
        toast.error(r.error)
        setPeople((all) => all.map((x) => (x.id === p.id ? { ...x, role: before } : x)))
      } else router.refresh()
    })
  }

  function print() {
    const params = new URLSearchParams({ paper })
    if (which === 'selected') params.set('ids', [...selected].join(','))
    window.open(`/admin/events/${eventId}/badges/print?${params}`, '_blank', 'noopener')
  }

  const dates = formatDateRange(event.startsAt, event.endsAt)

  return (
    <>
      <PageHeader
        title="Badges"
        description="Print name badges for confirmed attendees."
        actions={
          <Button className="h-10 px-3.5 text-sm" disabled={!count} onClick={print}>
            <Printer className="size-4" aria-hidden /> Print {count} badge{count === 1 ? '' : 's'}
          </Button>
        }
      />

      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_340px]">
        <div className="flex min-w-0 flex-col gap-5">
          <section className="flex flex-col gap-4 rounded-lg border border-neutral-200 bg-white p-5" aria-label="Print settings">
            <div className="flex flex-col gap-0.5">
              <h2 className="text-[15px] font-semibold">Print settings</h2>
              <p className="text-[13px] text-neutral-500">
                Only confirmed registrations get a badge. Use Save as PDF in the print window for a PDF.
              </p>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="flex flex-col gap-1.5 text-sm font-medium">
                Paper
                <select value={paper} onChange={(e) => setPaper(e.target.value as Paper)} className="h-9 rounded-md border border-neutral-200 bg-white px-2 text-sm">
                  {(Object.keys(PAPER_LABEL) as Paper[]).map((p) => (
                    <option key={p} value={p}>
                      {PAPER_LABEL[p]}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col gap-1.5 text-sm font-medium">
                Which
                <select value={which} onChange={(e) => setWhich(e.target.value as 'all' | 'selected')} className="h-9 rounded-md border border-neutral-200 bg-white px-2 text-sm">
                  <option value="all">Everyone confirmed ({people.length})</option>
                  <option value="selected">Selected only ({selected.size})</option>
                </select>
              </label>
            </div>
          </section>

          <section className="flex min-w-0 flex-col gap-3 rounded-lg border border-neutral-200 bg-white p-5" aria-label="People">
            <div className="flex flex-wrap items-center gap-2">
              <span className="relative min-w-56 flex-1">
                <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-neutral-400" aria-hidden />
                <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search name or REG" aria-label="Search" className="pl-8" />
              </span>
              <select
                value={roleFilter}
                onChange={(e) => setRoleFilter(e.target.value as BadgeRole | '')}
                aria-label="Filter by role"
                className="h-9 rounded-md border border-neutral-200 bg-white px-2 text-sm"
              >
                <option value="">All roles</option>
                {BADGE_ROLES.map((r) => (
                  <option key={r} value={r}>
                    {BADGE_ROLE_LABEL[r]}
                  </option>
                ))}
              </select>
            </div>
            {people.length ? (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-10">
                      <Checkbox
                        aria-label="Select everyone shown"
                        checked={allShown}
                        onCheckedChange={(c) =>
                          setSelected((s) => {
                            const n = new Set(s)
                            for (const p of shown) {
                              if (c === true) n.add(p.id)
                              else n.delete(p.id)
                            }
                            return n
                          })
                        }
                      />
                    </TableHead>
                    <TableHead>Name</TableHead>
                    <TableHead>Church</TableHead>
                    <TableHead className="w-40">Role</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {shown.map((p) => (
                    <TableRow key={p.id}>
                      <TableCell>
                        <Checkbox
                          aria-label={`Select ${p.name}`}
                          checked={selected.has(p.id)}
                          onCheckedChange={(c) =>
                            setSelected((s) => {
                              const n = new Set(s)
                              if (c === true) n.add(p.id)
                              else n.delete(p.id)
                              return n
                            })
                          }
                        />
                      </TableCell>
                      <TableCell>
                        <span className="font-medium">{p.name}</span>
                        <span className="block font-mono text-xs text-neutral-500">{p.ref}</span>
                      </TableCell>
                      <TableCell className="text-neutral-600">{p.church ?? '—'}</TableCell>
                      <TableCell>
                        <select
                          value={p.role}
                          onChange={(e) => changeRole(p, e.target.value as BadgeRole)}
                          aria-label={`Role for ${p.name}`}
                          className="h-8 w-full rounded-md border border-neutral-200 bg-white px-2 text-sm"
                        >
                          {BADGE_ROLES.map((r) => (
                            <option key={r} value={r}>
                              {BADGE_ROLE_LABEL[r]}
                            </option>
                          ))}
                        </select>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            ) : (
              <p className="py-6 text-center text-sm text-neutral-500">No confirmed registrations yet. Badges appear once people are confirmed.</p>
            )}
          </section>
        </div>

        <section className="flex flex-col gap-3 self-start rounded-lg border border-neutral-200 bg-white p-5" aria-label="Preview">
          <div className="flex flex-col gap-0.5">
            <h2 className="text-[15px] font-semibold">Preview</h2>
            <p className="text-[13px] text-neutral-500">Role sets the colour.</p>
          </div>
          <div className={`grid grid-cols-2 gap-3 ${badgeFontVars}`}>
            {BADGE_ROLES.map((r) => (
              <figure key={r} className="flex flex-col items-center gap-1">
                <div style={{ width: '1.44in', height: '2.16in', overflow: 'hidden' }} aria-hidden>
                  <NameBadge
                    event={{ title: event.title, dates, venue: event.venue }}
                    badge={{ role: r, name: 'Onkemetse Molefe', church: 'Church name', refCode: 'REG-0417', barcodeSvg: sampleBarcode }}
                    style={{ zoom: 0.36 }}
                  />
                </div>
                <figcaption className="text-xs text-neutral-600">{BADGE_ROLE_LABEL[r]}</figcaption>
              </figure>
            ))}
          </div>
        </section>
      </div>
    </>
  )
}
