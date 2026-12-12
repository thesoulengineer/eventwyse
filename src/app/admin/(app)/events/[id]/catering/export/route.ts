import { z } from 'zod'
import { getStaff } from '@/lib/auth'
import { createClient } from '@/lib/supabase/server'
import { csvResponse, fileSlug } from '@/lib/csv'
import { MEAL_LABEL, dayLabel, type Meal } from '@/lib/add-ons'

/** Export for caterer: one row per meal, a column per dietary answer. Audited by meal_headcounts. */
export async function GET(_request: Request, ctx: RouteContext<'/admin/events/[id]/catering/export'>) {
  await getStaff()
  const { id } = await ctx.params
  if (!z.uuid().safeParse(id).success) return new Response('Not found', { status: 404 })
  const supabase = await createClient()
  const [{ data: event }, { data, error }] = await Promise.all([
    supabase.from('events').select('title').eq('id', id).maybeSingle(),
    supabase.rpc('meal_headcounts', { p_event_id: id }),
  ])
  if (!event || error) return new Response('Not allowed', { status: 403 })
  const rows = data ?? []
  const answers = [...new Set(rows.flatMap((r) => Object.keys((r.dietary ?? {}) as Record<string, number>)))].sort()
  return csvResponse(`${fileSlug(event.title)}-kitchen.csv`, [
    ['Day', 'Date', 'Meal', 'Headcount', ...answers],
    ...rows.map((r) => {
      const d = (r.dietary ?? {}) as Record<string, number>
      return [dayLabel(r.day), r.day, MEAL_LABEL[r.meal as Meal], r.headcount, ...answers.map((a) => d[a] ?? 0)]
    }),
  ])
}
