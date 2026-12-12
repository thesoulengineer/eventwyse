import { Suspense } from 'react'
import { notFound } from 'next/navigation'
import { z } from 'zod'
import { getStaff } from '@/lib/auth'
import { createClient } from '@/lib/supabase/server'
import { barcodeSvg } from '@/lib/barcode'
import { formatDateRange } from '@/lib/format'
import { NameBadge } from '@/components/badge/name-badge'
import { badgeFontVars } from '@/components/badge/badge-fonts'
import { PrintOnLoad } from './print-on-load'

type Paper = '4x6' | 'a4' | 'letter'

/** Each paper: page size, badges per page, and how far badges shrink to fit four. */
const PAPERS: Record<Paper, { page: string; perPage: number; zoom: number }> = {
  '4x6': { page: '4in 6in', perPage: 1, zoom: 1 },
  a4: { page: 'A4', perPage: 4, zoom: 0.9 },
  letter: { page: 'letter', perPage: 4, zoom: 0.85 },
}

export default function PrintBadgesPage(props: PageProps<'/admin/events/[id]/badges/print'>) {
  return (
    <Suspense fallback={<p className="p-8 text-sm">Preparing badges…</p>}>
      <PrintBadges params={props.params} searchParams={props.searchParams} />
    </Suspense>
  )
}

async function PrintBadges({
  params,
  searchParams,
}: {
  params: PageProps<'/admin/events/[id]/badges/print'>['params']
  searchParams: PageProps<'/admin/events/[id]/badges/print'>['searchParams']
}) {
  await getStaff()
  const { id } = await params
  const sp = await searchParams
  if (!z.uuid().safeParse(id).success) notFound()
  const paper: Paper = sp.paper === 'a4' || sp.paper === 'letter' ? sp.paper : '4x6'
  const ids = typeof sp.ids === 'string' && sp.ids ? new Set(sp.ids.split(',')) : null

  const supabase = await createClient()
  const [{ data: event }, { data: people, error }] = await Promise.all([
    supabase.from('events').select('title, starts_at, ends_at, venue').eq('id', id).maybeSingle(),
    supabase.rpc('badge_list', { p_event_id: id }),
  ])
  if (!event || error) notFound()
  const chosen = (people ?? []).filter((p) => !ids || ids.has(p.registration_id))
  const p = PAPERS[paper]
  const pages: (typeof chosen)[] = []
  for (let i = 0; i < chosen.length; i += p.perPage) pages.push(chosen.slice(i, i + p.perPage))
  const dates = formatDateRange(event.starts_at, event.ends_at)

  return (
    <div className={badgeFontVars}>
      <style>{`
        @page { size: ${p.page}; margin: ${paper === '4x6' ? '0' : '0.25in'}; }
        @media print { .print-bar { display: none !important; } .sheet { margin: 0 !important; box-shadow: none !important; } }
        .sheet { break-after: page; }
        .sheet:last-child { break-after: auto; }
      `}</style>
      <div className="print-bar sticky top-0 z-10 flex items-center justify-between gap-3 border-b border-neutral-300 bg-white px-6 py-3 text-sm">
        <span>
          {chosen.length} badge{chosen.length === 1 ? '' : 's'} · {paper === '4x6' ? '4×6 in' : paper === 'a4' ? 'A4, 4 per page' : 'Letter, 4 per page'}
        </span>
        <PrintOnLoad disabled={!chosen.length} />
      </div>
      {chosen.length ? (
        pages.map((group, i) => (
          <section
            key={i}
            className="sheet mx-auto my-6 bg-white shadow"
            style={
              p.perPage === 1
                ? { width: '4in' }
                : { width: 'fit-content', display: 'grid', gridTemplateColumns: 'repeat(2, auto)', gap: '0.1in' }
            }
          >
            {group.map((b) => (
              <NameBadge
                key={b.registration_id}
                event={{ title: event.title, dates, venue: event.venue }}
                badge={{ role: b.badge_role, name: b.full_name, church: b.home_church, refCode: b.reg_number, barcodeSvg: barcodeSvg(b.ticket_token) }}
                style={p.zoom === 1 ? undefined : { zoom: p.zoom }}
              />
            ))}
          </section>
        ))
      ) : (
        <p className="p-8 text-sm">Nobody to print. Go back and choose people.</p>
      )}
    </div>
  )
}
