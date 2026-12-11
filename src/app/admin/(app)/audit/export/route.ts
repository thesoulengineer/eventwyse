import { NextResponse, type NextRequest } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { formatAudit, parseFilters, queryAudit, targetNames } from '@/lib/audit'
import { formatWhen } from '@/lib/format'

/** CSV of the current Audit log filter. RLS limits audit_log to super admins with MFA. */
export async function GET(request: NextRequest) {
  const supabase = await createClient()
  const { data: isSuper } = await supabase.rpc('is_super_admin')
  if (!isSuper) return new NextResponse('Forbidden', { status: 403 })

  const filters = parseFilters(Object.fromEntries(request.nextUrl.searchParams))
  const { rows } = await queryAudit(supabase, filters, null)
  const names = await targetNames(supabase, rows)

  const cell = (v: string) => {
    const s = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v // no spreadsheet formulas
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
  }
  const lines = [['When (Gaborone)', 'At (UTC)', 'Who', 'Action', 'Code', 'Event', 'On', 'Details'].join(',')]
  for (const r of rows) {
    const f = formatAudit(r, names)
    lines.push(
      [formatWhen(r.at), r.at, r.actor ? r.actor.full_name || r.actor.email || '' : 'System', f.label, r.action, r.event?.title ?? '', f.on, f.detail]
        .map((v) => cell(String(v ?? '')))
        .join(','),
    )
  }
  const date = new Date().toISOString().slice(0, 10)
  return new NextResponse(lines.join('\r\n') + '\r\n', {
    headers: {
      'content-type': 'text/csv; charset=utf-8',
      'content-disposition': `attachment; filename="audit-log-${date}.csv"`,
      'cache-control': 'no-store',
    },
  })
}
