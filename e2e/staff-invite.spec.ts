import { expect, test } from '@playwright/test'
import { createClient } from '@supabase/supabase-js'
import { enrolAuthenticator, freshTotp, latestEmail, resetFactors } from './helpers'

const ADMIN = { email: 'admin@sedibeng.test', password: 'password1234' }

test('invite → accept → sign in with code → only assigned events', async ({ browser }) => {
  await resetFactors(ADMIN.email)
  const run = Date.now()
  const invitee = `organiser.${run}@example.test`
  const name = `Naledi Organiser ${run}`
  const password = 'correct horse battery'

  // 1. Super admin signs in and sets up an authenticator (seed users have none).
  const adminCtx = await browser.newContext()
  const admin = await adminCtx.newPage()
  await admin.goto('/admin')
  await expect(admin).toHaveURL(/\/admin\/login/)
  await admin.getByLabel('Email').fill(ADMIN.email)
  await admin.getByLabel('Password', { exact: true }).fill(ADMIN.password)
  await admin.getByRole('button', { name: 'Sign in' }).click()
  await enrolAuthenticator(admin)
  await expect(admin.getByRole('heading', { name: 'Events' })).toBeVisible()
  await expect(admin.getByRole('link', { name: /Leaders Retreat/ }).first()).toBeVisible()

  // 2. Invite an organiser to one event.
  await admin.getByRole('link', { name: 'Organisers', exact: true }).click()
  await admin.getByLabel('Email', { exact: true }).fill(invitee)
  await admin.getByLabel('Role', { exact: true }).selectOption('organiser')
  await admin.getByRole('checkbox', { name: 'Youth Camp Weekend' }).click()
  await admin.getByRole('button', { name: 'Send invite' }).click()
  await expect(admin.getByText(`Invite sent to ${invitee}.`)).toBeVisible()
  await expect(admin.getByRole('row', { name: new RegExp(invitee) })).toContainText('Invite sent')

  // 3. The email arrives with the link.
  const mail = await latestEmail(invitee)
  expect(mail.subject).toContain('invited you to Sedibeng Events')
  const link = /href="([^"]*\/admin\/invite\?token=[0-9a-f]{48})"/.exec(mail.html)![1]

  // 4. The invitee accepts: password, authenticator, done.
  const inviteeCtx = await browser.newContext()
  const page = await inviteeCtx.newPage()
  await page.goto(link)
  await expect(page.getByRole('heading', { name: /You.re invited to Sedibeng Events/ })).toBeVisible()
  await expect(page.getByText(/added you as Organiser for Youth Camp Weekend/)).toBeVisible()
  await page.getByLabel('Your name').fill(name)
  await page.getByLabel('Password').fill(password)
  await page.getByRole('button', { name: 'Continue' }).click()
  const secret = await enrolAuthenticator(page)
  await expect(page.getByText('If you lose your phone, ask your admin to reset your authenticator.')).toBeVisible()
  await page.getByRole('button', { name: 'Go to my events' }).click()
  await expect(page.getByRole('heading', { name: 'My events' })).toBeVisible()
  await expect(page.getByRole('link', { name: /Youth Camp Weekend/ }).first()).toBeVisible()
  await expect(page.getByText('Leaders Retreat')).toHaveCount(0)

  // 5. Sign out, then sign in again with password and code.
  await page.getByRole('button', { name: 'Sign out' }).click()
  await expect(page).toHaveURL(/\/admin\/login/)
  await page.goto('/admin')
  await expect(page).toHaveURL(/\/admin\/login/)
  await page.getByLabel('Email').fill(invitee)
  await page.getByLabel('Password', { exact: true }).fill(password)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page.getByRole('heading', { name: 'Enter your code' })).toBeVisible()
  await expect(page.getByText('Lost your phone? Ask your admin to reset your authenticator.')).toBeVisible()
  await page.locator('#login-code').fill(await freshTotp(secret))
  await expect(page.getByRole('heading', { name: 'My events' })).toBeVisible()
  await expect(page.getByRole('link', { name: /Youth Camp Weekend/ }).first()).toBeVisible()
  await expect(page.getByText('Leaders Retreat')).toHaveCount(0)
  await expect(page.getByRole('link', { name: 'Organisers', exact: true })).toHaveCount(0)

  // 6. The audit log shows the invite, the acceptance and the assignment.
  await admin.goto('/admin/audit?action=people')
  await expect(admin.getByRole('row', { name: /Invited person/ }).filter({ hasText: invitee })).toBeVisible()
  await expect(admin.getByRole('row', { name: /Accepted invite/ }).filter({ hasText: name })).toBeVisible()
  await expect(admin.getByRole('row', { name: /Assigned to event/ }).filter({ hasText: name })).toBeVisible()

  await adminCtx.close()
  await inviteeCtx.close()
})

test('a password-only session loads no admin data', async ({ page }) => {
  // The page redirects to the code step…
  await page.goto('/admin/people')
  await expect(page).toHaveURL(/\/admin\/login/)

  // …and the database itself refuses an aal1 session.
  const client = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!, {
    auth: { persistSession: false },
  })
  const { error: signInError } = await client.auth.signInWithPassword(ADMIN)
  expect(signInError).toBeNull()
  const events = await client.rpc('admin_event_summaries')
  expect(events.data).toEqual([])
  const directory = await client.rpc('staff_directory')
  expect(directory.error?.message).toBe('FORBIDDEN')
  const audit = await client.from('audit_log').select('id').limit(1)
  expect(audit.data).toEqual([])
})
