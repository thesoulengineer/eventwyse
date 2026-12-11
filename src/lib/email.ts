import 'server-only'
import { Resend } from 'resend'

type Mail = { to: string; subject: string; html: string; text: string }

/**
 * Sends one email. Production uses Resend (RESEND_API_KEY). Locally, without
 * a key, mail goes to the Supabase stack's Mailpit inbox (MAILPIT_URL), where
 * the Playwright tests read it.
 */
export async function sendEmail(mail: Mail): Promise<void> {
  const from = process.env.EMAIL_FROM ?? 'Sedibeng Events <noreply@sedibeng.test>'

  if (process.env.RESEND_API_KEY) {
    const resend = new Resend(process.env.RESEND_API_KEY)
    const { error } = await resend.emails.send({ from, ...mail })
    if (error) throw new Error(`Resend: ${error.message}`)
    return
  }

  const mailpit = process.env.MAILPIT_URL
  if (!mailpit) throw new Error('No email transport: set RESEND_API_KEY (or MAILPIT_URL locally).')
  const match = /^(.*)<(.+)>$/.exec(from)
  const res = await fetch(`${mailpit}/api/v1/send`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      From: { Email: (match?.[2] ?? from).trim(), Name: (match?.[1] ?? '').trim() },
      To: [{ Email: mail.to }],
      Subject: mail.subject,
      HTML: mail.html,
      Text: mail.text,
    }),
  })
  if (!res.ok) throw new Error(`Mailpit: ${res.status} ${await res.text()}`)
}
