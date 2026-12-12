import { timingSafeEqual } from 'node:crypto'
import { createAdminClient } from '@/lib/supabase/admin'
import { sendEmail } from '@/lib/email'
import { emailHtml, renderTemplate } from '@/lib/messages'

/**
 * Sends queued messages. pg_cron calls this every minute through pg_net when
 * there is something due (private.kick_outbox, with the Vault secrets
 * outbox_url and outbox_secret). Auth: "Authorization: Bearer <OUTBOX_SECRET>".
 *
 * Each run claims due rows (claim_messages leases them for 5 minutes), renders
 * the effective template, emails the account holder and reports the result
 * with finish_message, which retries failures with backoff.
 */
const BATCH = 25
const BUDGET_MS = 20_000

function authorised(request: Request): boolean {
  const secret = process.env.OUTBOX_SECRET
  if (!secret) return false
  const given = Buffer.from(request.headers.get('authorization') ?? '')
  const expected = Buffer.from(`Bearer ${secret}`)
  return given.length === expected.length && timingSafeEqual(given, expected)
}

function siteUrl(): string {
  return (
    process.env.NEXT_PUBLIC_SITE_URL ??
    (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : 'http://127.0.0.1:3000')
  ).replace(/\/$/, '')
}

export async function POST(request: Request) {
  if (!authorised(request)) return Response.json({ error: 'unauthorised' }, { status: 401 })

  const supabase = createAdminClient()
  const started = Date.now()
  let sent = 0
  let failed = 0

  while (Date.now() - started < BUDGET_MS) {
    const { data: batch, error } = await supabase.rpc('claim_messages', { p_limit: BATCH })
    if (error) return Response.json({ error: error.message, sent, failed }, { status: 500 })
    if (!batch?.length) break

    for (const m of batch) {
      let ok = false
      let problem: string | null = null
      try {
        if (!m.email) throw new Error('No email address for this message.')
        if (!m.subject || !m.body) throw new Error(`No template for ${m.template_key}.`)
        const vars: Record<string, unknown> = {
          ...(m.variables as Record<string, unknown>),
          // Staff messages (no registration) link to the event's admin pages.
          link: m.registration_id
            ? `${siteUrl()}/${m.event_slug}`
            : `${siteUrl()}/admin/events/${m.event_id}/transport?tab=missed`,
        }
        // Broadcasts and direct messages carry their own text, which may use {variables} too.
        for (const k of ['subject', 'body']) {
          if (typeof vars[k] === 'string') vars[k] = renderTemplate(vars[k] as string, { ...vars, subject: '', body: '' })
        }
        const subject = renderTemplate(m.subject, vars).replace(/\s+/g, ' ').trim()
        const text = renderTemplate(m.body, vars)
        await sendEmail({ to: m.email, subject, text, html: emailHtml(text) })
        ok = true
      } catch (e) {
        problem = e instanceof Error ? e.message : String(e)
      }
      await supabase.rpc('finish_message', { p_id: m.id!, p_ok: ok, p_error: problem ?? undefined })
      if (ok) sent++
      else failed++
    }
    if (batch.length < BATCH) break
  }

  return Response.json({ sent, failed })
}
