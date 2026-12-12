import { createHmac } from 'node:crypto'
import { createClient } from '@supabase/supabase-js'
import { expect, type Page } from '@playwright/test'

const MAILPIT = process.env.MAILPIT_URL ?? 'http://127.0.0.1:54324'

/** RFC 6238 TOTP (SHA-1, 30 s, 6 digits) from a base32 secret, like an authenticator app. */
export function totp(secret: string, at = Date.now()): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
  let bits = ''
  for (const c of secret.replace(/=+$/, '').toUpperCase()) bits += alphabet.indexOf(c).toString(2).padStart(5, '0')
  const key = Buffer.from(bits.match(/.{8}/g)!.map((b) => parseInt(b, 2)))
  const counter = Buffer.alloc(8)
  counter.writeBigUInt64BE(BigInt(Math.floor(at / 1000 / 30)))
  const h = createHmac('sha1', key).update(counter).digest()
  const o = h[h.length - 1] & 0xf
  const n = ((h[o] & 0x7f) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3]
  return String(n % 1_000_000).padStart(6, '0')
}

/** A code from the next 30-second window, so a code is never reused for the same factor. */
export async function freshTotp(secret: string, last?: string): Promise<string> {
  let code = totp(secret)
  while (code === last) {
    await new Promise((r) => setTimeout(r, 1000))
    code = totp(secret)
  }
  return code
}

export function adminClient() {
  return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SECRET_KEY!, {
    auth: { autoRefreshToken: false, persistSession: false },
  })
}

/** Removes a seeded user's authenticator so the test can enrol one it knows the secret of. */
export async function resetFactors(email: string) {
  const admin = adminClient()
  const { data } = await admin.auth.admin.listUsers({ perPage: 1000 })
  const user = data.users.find((u) => u.email === email)
  if (!user) throw new Error(`No seeded user ${email}`)
  const { data: f } = await admin.auth.admin.mfa.listFactors({ userId: user.id })
  for (const factor of f?.factors ?? []) await admin.auth.admin.mfa.deleteFactor({ userId: user.id, id: factor.id })
}

/** Waits for the newest email to an address in Mailpit and returns its HTML. */
export async function latestEmail(to: string): Promise<{ subject: string; html: string; text: string }> {
  for (let i = 0; i < 30; i++) {
    const res = await fetch(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:"${to}"`)}&limit=1`)
    const list = (await res.json()) as { messages?: { ID: string }[] }
    if (list.messages?.length) {
      const msg = await (await fetch(`${MAILPIT}/api/v1/message/${list.messages[0].ID}`)).json()
      return { subject: msg.Subject, html: msg.HTML, text: msg.Text }
    }
    await new Promise((r) => setTimeout(r, 1000))
  }
  throw new Error(`No email for ${to}`)
}

/** Fills the authenticator step: reads the key shown on screen and types a valid code. */
export async function enrolAuthenticator(page: Page): Promise<string> {
  await expect(page.getByRole('heading', { name: 'Add an authenticator app' })).toBeVisible()
  const secret = (await page.getByTestId('totp-secret').textContent())!.trim()
  await page.locator('#enrol-code').fill(totp(secret))
  return secret
}

/** Signs a seeded staff user in with password and a new authenticator; returns its secret. */
export async function signInStaff(page: Page, email: string, password = 'password1234'): Promise<string> {
  await resetFactors(email)
  await page.goto('/admin')
  await expect(page).toHaveURL(/\/admin\/login/)
  await page.getByLabel('Email').fill(email)
  await page.getByLabel('Password', { exact: true }).fill(password)
  await page.getByRole('button', { name: 'Sign in' }).click()
  const secret = await enrolAuthenticator(page)
  await expect(page.getByRole('heading', { name: /Events|My events/ })).toBeVisible()
  return secret
}
