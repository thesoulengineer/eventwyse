import { Suspense } from 'react'
import Link from 'next/link'
import { Download, ScanLine } from 'lucide-react'
import { getStaff } from '@/lib/auth'
import { createClient } from '@/lib/supabase/server'
import { isEditable } from '@/lib/phases'
import { formatDate, formatMoney } from '@/lib/format'
import { MEALS, MEAL_LABEL, dayLabel, describeMeals, eventDays, type Meal } from '@/lib/add-ons'
import { Button } from '@/components/ui/button'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { PageHeader } from '@/components/admin/page-header'
import { KpiTile } from '@/components/admin/kpi-tile'
import { TableSkeleton } from '@/components/admin/table-skeleton'
import { loadEvent } from '../../load'

type Summary = {
  eating: number
  meals_to_serve: number
  meal_income: number
  upgrades_waiting: number
  slots: { id: string; day: string; meal: Meal; headcount: number; dietary: Record<string, number> }[]
  packages: { id: string; name: string; price: number; marker: string; meals: number; sold: number }[]
  dietary_question: { id: string; label: string; options: string[] | null } | null
  dietary: Record<string, number>
}

const NONE = /^(none|no|n\/a|nothing|-)$/i

export default function CateringPage(props: PageProps<'/admin/events/[id]/catering'>) {
  return (
    <Suspense fallback={<TableSkeleton />}>
      <Catering params={props.params} />
    </Suspense>
  )
}

async function Catering({ params }: { params: PageProps<'/admin/events/[id]/catering'>['params'] }) {
  const { id } = await params
  const staff = await getStaff()
  const event = await loadEvent(id)
  const supabase = await createClient()
  const [{ data, error }, { data: links }] = await Promise.all([
    supabase.rpc('catering_summary', { p_event_id: id }),
    supabase.from('meal_package_slots').select('package_id, meal_slots!inner(day, meal, event_id)').eq('meal_slots.event_id', id),
  ])
  if (error) throw new Error(error.message)
  const s = data as unknown as Summary
  const base = `/admin/events/${id}`
  const canSetUp = staff.role === 'super_admin' && isEditable(event.phase)

  if (!s.packages.length) {
    return (
      <>
        <PageHeader title="Catering" description="Kitchen numbers for confirmed attendees." />
        <div className="flex flex-col items-start gap-2 rounded-lg border border-dashed border-neutral-300 bg-white p-6 text-neutral-600">
          <p className="font-medium text-neutral-900">No meal packages yet.</p>
          {canSetUp ? <Link href={`${base}/setup/3`}>Set up meals</Link> : <p>An admin sets up meals for this event.</p>}
        </div>
      </>
    )
  }

  const days = [...new Set([...eventDays(event.starts_at, event.ends_at), ...s.slots.map((x) => x.day)])].sort()
  const allSlots = s.slots.map((x) => ({ day: x.day, meal: x.meal }))
  const options = s.dietary_question?.options ?? []
  // Dietary answers: listed options (except "None"), the rest grouped as Other.
  const named = options.filter((o) => !NONE.test(o))
  const short = (v: string) => (/^vegetarian$/i.test(v) ? 'veg' : v.toLowerCase())
  const breakdown = (d: Record<string, number>) =>
    Object.entries(d)
      .filter(([k, n]) => n > 0 && !NONE.test(k))
      .sort((a, b) => b[1] - a[1])
      .map(([k, n]) => `${n} ${short(k)}`)
      .join(' · ')
  const dietaryRows = named.map((o) => ({ label: o, n: s.dietary[o] ?? 0 })).filter((r) => r.n > 0)
  const other = Object.entries(s.dietary)
    .filter(([k]) => !options.includes(k) && !NONE.test(k))
    .reduce((n, [, v]) => n + v, 0)

  return (
    <>
      <PageHeader
        title="Catering"
        description={`Kitchen numbers for confirmed attendees.${event.add_ons_close_at ? ` Changes close ${formatDate(event.add_ons_close_at)}.` : ''}`}
        actions={
          <>
            {event.phase === 'event_day' || event.phase === 'wrapped_up' ? (
              <Button asChild className="h-10 px-3.5 text-sm">
                <Link href={`${base}/meal-service`}>
                  <ScanLine className="size-4" aria-hidden /> Meal service
                </Link>
              </Button>
            ) : null}
            <Button asChild variant="outline" className="h-10 px-3.5 text-sm">
              <a href={`${base}/catering/export`} download>
                <Download className="size-4" aria-hidden /> Export for caterer
              </a>
            </Button>
          </>
        }
      />
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <KpiTile label="Eating with us" value={s.eating} sub="Confirmed with a meal package" />
        <KpiTile label="Meals to serve" value={s.meals_to_serve} sub="Across the event" />
        <KpiTile label="Meal income" value={formatMoney(s.meal_income)} sub="Confirmed payments only" />
        <KpiTile
          label="Upgrades waiting"
          value={s.upgrades_waiting}
          sub="Proof to review"
          href={s.upgrades_waiting ? `${base}/review` : undefined}
          tone={s.upgrades_waiting ? 'amber' : undefined}
        />
      </div>

      <section className="flex flex-col gap-3 rounded-lg border border-neutral-200 bg-white p-5" aria-label="Headcount per meal">
        <div className="flex flex-col gap-0.5">
          <h2 className="text-[15px] font-semibold">Headcount per meal</h2>
          <p className="text-[13px] text-neutral-500">Confirmed only · unpaid holds not counted</p>
        </div>
        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="sticky left-0 bg-white">Meal</TableHead>
                {days.map((d) => (
                  <TableHead key={d} className="min-w-36">
                    {dayLabel(d)}
                  </TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {MEALS.map((meal) => (
                <TableRow key={meal}>
                  <TableHead scope="row" className="sticky left-0 bg-white font-medium text-neutral-900">
                    {MEAL_LABEL[meal]}
                  </TableHead>
                  {days.map((day) => {
                    const slot = s.slots.find((x) => x.day === day && x.meal === meal)
                    if (!slot) {
                      return (
                        <TableCell key={day} className="text-neutral-400">
                          <span aria-label="No meal served">—</span>
                        </TableCell>
                      )
                    }
                    const b = breakdown(slot.dietary)
                    return (
                      <TableCell key={day}>
                        <span className="text-base font-semibold tabular-nums">{slot.headcount}</span>
                        {b ? <span className="block text-xs text-neutral-500">{b}</span> : null}
                      </TableCell>
                    )
                  })}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </section>

      <div className="grid gap-5 lg:grid-cols-2">
        <section className="flex flex-col gap-3 rounded-lg border border-neutral-200 bg-white p-5" aria-label="Packages sold">
          <h2 className="text-[15px] font-semibold">Packages sold</h2>
          <ul className="flex flex-col divide-y divide-neutral-100">
            {s.packages.map((p) => {
              const inc = (links ?? [])
                .filter((l) => l.package_id === p.id)
                .map((l) => ({ day: l.meal_slots.day, meal: l.meal_slots.meal as Meal }))
              return (
                <li key={p.id} className="flex items-center justify-between gap-3 py-2.5">
                  <span className="flex flex-col">
                    <span className="text-sm font-medium">{p.name}</span>
                    <span className="text-[13px] text-neutral-500">{describeMeals(inc, allSlots)}</span>
                  </span>
                  <span className="text-lg font-semibold tabular-nums">{p.sold}</span>
                </li>
              )
            })}
          </ul>
        </section>

        <section className="flex flex-col gap-3 rounded-lg border border-neutral-200 bg-white p-5" aria-label="Dietary needs">
          <h2 className="text-[15px] font-semibold">Dietary needs</h2>
          {!s.dietary_question ? (
            <p className="text-sm text-neutral-500">
              No dietary question on this event’s form.{' '}
              {canSetUp ? <Link href={`${base}/setup/2`}>Mark one as the dietary question</Link> : null}
            </p>
          ) : dietaryRows.length || other ? (
            <ul className="flex flex-col divide-y divide-neutral-100">
              {dietaryRows.map((r) => (
                <li key={r.label} className="flex items-center justify-between py-2.5 text-sm">
                  <span>{r.label}</span>
                  <span className="font-semibold tabular-nums">{r.n}</span>
                </li>
              ))}
              {other ? (
                <li className="flex items-center justify-between py-2.5 text-sm">
                  <span>Other (see export)</span>
                  <span className="font-semibold tabular-nums">{other}</span>
                </li>
              ) : null}
            </ul>
          ) : (
            <p className="text-sm text-neutral-500">No special diets among people eating with us.</p>
          )}
        </section>
      </div>
    </>
  )
}
