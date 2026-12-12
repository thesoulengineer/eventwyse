import { execFileSync } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { expect, test, type Browser, type Page } from '@playwright/test'
import { adminClient, signInStaff } from './helpers'

const YOUTH_CAMP = 'e0000000-0000-4000-8000-000000000002'
const LEADERS_RETREAT = 'e0000000-0000-4000-8000-000000000003'
const MAILPIT = process.env.MAILPIT_URL ?? 'http://127.0.0.1:54324'
const PASSWORD = 'attendee-password-1'

// A tiny valid PNG, standing in for a bank receipt.
const RECEIPT = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
)

/**
 * Runs SQL as postgres in the local stack's database container, for what only
 * pg_cron may do (expire_overdue is granted to no client role).
 */
function sql(query: string): string {
  return execFileSync('docker', ['exec', 'supabase_db_eventwyse', 'psql', '-U', 'postgres', '-Atc', query], { encoding: 'utf8' }).trim()
}

/** An attendee account, confirmed, so the test can sign in at once. */
async function createAttendee(email: string, fullName: string) {
  const { error } = await adminClient().auth.admin.createUser({
    email,
    password: PASSWORD,
    email_confirm: true,
    user_metadata: { full_name: fullName },
  })
  if (error) throw error
}

async function attendeePage(browser: Browser, email: string): Promise<Page> {
  const page = await (await browser.newContext()).newPage()
  await page.goto('/dev')
  const form = page.locator('form', { has: page.getByRole('heading', { name: 'Sign in' }) })
  await form.getByLabel('Email').fill(email)
  await form.getByLabel('Password').fill(PASSWORD)
  await form.getByRole('button', { name: 'Sign in' }).click()
  await expect(page.getByText(`Signed in as ${email}`)).toBeVisible()
  return page
}

async function fillDetails(page: Page, d: { name: string; whatsapp: string; dob: string; gender: 'female' | 'male' }) {
  await page.getByLabel('Full name').fill(d.name)
  await page.getByLabel('WhatsApp').fill(d.whatsapp)
  await page.getByLabel('Date of birth').fill(d.dob)
  await page.getByLabel('Gender').selectOption(d.gender)
}

async function uploadProof(page: Page) {
  await page.goto('/dev/registrations') // a clean URL: the success note is shown with ?submitted=1
  await page.getByLabel('Proof of payment').setInputFiles({ name: 'receipt.png', mimeType: 'image/png', buffer: RECEIPT })
  await page.getByRole('button', { name: 'Upload proof' }).click()
  await expect(page.getByText('Proof submitted.')).toBeVisible()
}

/** Runs the outbox once, as pg_cron does, and checks it sent everything it claimed. */
async function runOutbox(page: Page) {
  const res = await page.request.post('/api/outbox', { headers: { authorization: `Bearer ${process.env.OUTBOX_SECRET}` } })
  expect(res.status()).toBe(200)
  const body = await res.json()
  expect(body.failed).toBe(0)
}

/** Waits for an email to an address whose subject contains the text. */
async function email(to: string, subject: string): Promise<{ subject: string; text: string }> {
  const query = encodeURIComponent(`to:"${to}" subject:"${subject}"`)
  for (let i = 0; i < 20; i++) {
    const list = (await (await fetch(`${MAILPIT}/api/v1/search?query=${query}&limit=1`)).json()) as { messages?: { ID: string }[] }
    if (list.messages?.length) {
      const msg = await (await fetch(`${MAILPIT}/api/v1/message/${list.messages[0].ID}`)).json()
      return { subject: msg.Subject, text: msg.Text }
    }
    await new Promise((r) => setTimeout(r, 500))
  }
  throw new Error(`No email to ${to} with subject "${subject}"`)
}

test('pay → reject → pay again → confirm, with emails, record and export', async ({ page, browser }) => {
  const run = Date.now()
  const name = `Kopano Loop ${run}`
  const mail = `loop-${run}@example.test`
  await createAttendee(mail, name)

  // Attendee holds a seat on the paid event and uploads a proof.
  const attendee = await attendeePage(browser, mail)
  await attendee.goto(`/dev/events/${YOUTH_CAMP}`)
  await fillDetails(attendee, { name, whatsapp: '+26771999001', dob: '1998-04-02', gender: 'female' })
  await attendee.getByLabel('Emergency contact (name and phone) *').fill('Mmê Loop, +26771999002')
  await attendee.getByLabel('Dietary needs *').selectOption('None')
  await attendee.getByLabel('Do you have any allergies? *').selectOption('no')
  await attendee.getByRole('button', { name: 'Hold my seat' }).click()
  await expect(attendee.getByTestId('dev-status').first()).toHaveText('awaiting_payment')
  await uploadProof(attendee)
  await expect(attendee.getByTestId('dev-status').first()).toHaveText('pop_submitted')

  // Staff reject it with a reason.
  await signInStaff(page, 'organiser@sedibeng.test')
  await page.goto(`/admin/events/${YOUTH_CAMP}/review`)
  await expect(page.getByRole('heading', { name: 'PoP review' })).toBeVisible()
  await page.getByRole('list', { name: 'Proofs waiting' }).getByRole('button', { name: new RegExp(name) }).click()
  await expect(page.getByRole('link', { name })).toBeVisible()
  await page.getByLabel('Reject with reason').selectOption('Amount doesn’t match')
  await page.getByRole('button', { name: 'Reject', exact: true }).click()
  await expect(page.getByText(new RegExp(`Rejected · ${name} has`))).toBeVisible()

  await runOutbox(page)
  expect((await email(mail, 'We received your proof of payment')).text).toContain('Kopano')
  expect((await email(mail, 'needs another look')).text).toContain('Amount doesn’t match')

  // The attendee keeps their seat and uploads again.
  await attendee.reload()
  await expect(attendee.getByTestId('dev-status').first()).toHaveText('awaiting_payment')
  await expect(attendee.getByText('rejected (Amount doesn’t match)')).toBeVisible()
  await uploadProof(attendee)

  // Staff confirm; the ticket goes out.
  await page.reload()
  await page.getByRole('list', { name: 'Proofs waiting' }).getByRole('button', { name: new RegExp(name) }).click()
  await page.getByRole('button', { name: 'Confirm and issue ticket' }).click()
  await expect(page.getByText('Confirmed · ticket sent')).toBeVisible()
  await runOutbox(page)
  expect((await email(mail, 'Your ticket for Youth Camp Weekend')).subject).toBe('Your ticket for Youth Camp Weekend')
  await attendee.reload()
  await expect(attendee.getByTestId('dev-status').first()).toHaveText('confirmed')

  // The attendee record shows the whole story; a note is kept for staff.
  await page.goto(`/admin/events/${YOUTH_CAMP}/registrations`)
  await page.getByPlaceholder('Search name, ref or phone…').fill(name)
  await page.getByRole('row', { name: new RegExp(name) }).getByRole('link').first().click()
  await expect(page.getByRole('heading', { name })).toBeVisible()
  await expect(page.getByText('Confirmed', { exact: true }).first()).toBeVisible()
  await expect(page.getByText(/PoP rejected by .* · Amount doesn’t match/)).toBeVisible()
  await expect(page.getByText(/Payment confirmed by /)).toBeVisible()
  await page.getByLabel('Internal note').fill('Paid in two parts; second slip matches.')
  await page.getByRole('button', { name: 'Save note' }).click()
  await expect(page.getByText('Note saved')).toBeVisible()
  await page.reload()
  await expect(page.getByText('Paid in two parts; second slip matches.')).toBeVisible()

  // Export the confirmed list as CSV.
  await page.goto(`/admin/events/${YOUTH_CAMP}/registrations?status=confirmed`)
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Export CSV' }).click()
  const csv = await readFile((await (await download).path())!, 'utf8')
  expect(csv.charCodeAt(0)).toBe(0xfeff)
  expect(csv).toContain(name)
  expect(csv).toContain('Dietary needs')
  expect(csv).toContain('"Mmê Loop, +26771999002"') // a comma inside an answer stays in one cell
  expect(csv).not.toContain('Tlotlo Molapisi') // cancelled, not in the confirmed list
})

test('two reviewers on one proof: the second is told it is done', async ({ page, browser }) => {
  await signInStaff(page, 'organiser@sedibeng.test')
  await page.goto(`/admin/events/${YOUTH_CAMP}/review`)
  const first = page.getByRole('list', { name: 'Proofs waiting' }).getByRole('button').first()
  const name = (await first.locator('span.font-semibold').textContent())!.trim()

  const admin = await (await browser.newContext()).newPage()
  await signInStaff(admin, 'admin@sedibeng.test')
  await admin.goto(`/admin/events/${YOUTH_CAMP}/review`)
  await admin.getByRole('list', { name: 'Proofs waiting' }).getByRole('button', { name: new RegExp(name) }).click()
  await expect(admin.getByRole('link', { name })).toBeVisible()

  await first.click()
  await page.getByRole('button', { name: /Confirm/ }).click()
  await expect(page.getByText(/Confirmed · /)).toBeVisible()

  await admin.getByRole('button', { name: 'Reject', exact: true }).click()
  await expect(admin.getByText('Someone else already reviewed this proof.')).toBeVisible()
  await expect(admin.getByRole('list', { name: 'Proofs waiting' }).getByRole('button', { name: new RegExp(name) })).toHaveCount(0)

  // A super admin sees the same history as the organiser.
  await admin.goto(`/admin/events/${YOUTH_CAMP}/registrations?status=confirmed`)
  await admin.getByPlaceholder('Search name, ref or phone…').fill(name)
  await admin.getByRole('row', { name: new RegExp(name) }).getByRole('link').first().click()
  await expect(admin.getByRole('heading', { name })).toBeVisible()
  await expect(admin.getByText(/Payment confirmed by Thato Organiser/)).toBeVisible()
  await expect(admin.getByText(/PoP uploaded/).first()).toBeVisible()
})

test('free event with approval: guardian needed under 18, then approve', async ({ page, browser }) => {
  const run = Date.now()
  const name = `Lesedi Young ${run}`
  const mail = `young-${run}@example.test`
  await createAttendee(mail, name)

  const attendee = await attendeePage(browser, mail)
  await attendee.goto(`/dev/events/${LEADERS_RETREAT}`)
  const details = { name, whatsapp: '+26771999003', dob: '2012-06-01', gender: 'male' } as const
  await fillDetails(attendee, details)
  await attendee.getByRole('button', { name: 'Hold my seat' }).click()
  await expect(attendee.getByText(/GUARDIAN_REQUIRED/)).toBeVisible()

  await fillDetails(attendee, details)
  await attendee.getByLabel('Guardian name (under 18)').fill('Rra Young')
  await attendee.getByLabel('Guardian phone (under 18)').fill('+26771999004')
  await attendee.getByRole('button', { name: 'Hold my seat' }).click()
  await expect(attendee.getByTestId('dev-status').first()).toHaveText('pending_approval')

  await signInStaff(page, 'organiser@sedibeng.test')
  await page.goto(`/admin/events/${LEADERS_RETREAT}/approvals`)
  const card = page.getByRole('listitem', { name })
  await expect(card).toContainText('Under 18')
  await expect(card).toContainText('Rra Young')
  await card.getByRole('button', { name: `Approve ${name}` }).click()
  await expect(card).toContainText('Approved · ticket sent')

  await runOutbox(page)
  await email(mail, 'Your ticket for Leaders Retreat')
  await attendee.reload()
  await expect(attendee.getByTestId('dev-status').first()).toHaveText('confirmed')

  // The record shows the guardian.
  await card.getByRole('link', { name }).click()
  await expect(page.getByText('Rra Young')).toBeVisible()
  await expect(page.getByText(/Approved by /)).toBeVisible()
})

test('an unpaid registration expires: place and bed free up, the email goes out', async ({ page, browser }) => {
  const run = Date.now()
  const name = `Onkemetse Late ${run}`
  const mail = `late-${run}@example.test`
  await createAttendee(mail, name)
  const db = adminClient()
  const spots = async () => Number((await db.rpc('event_spots_remaining', { p_event_id: YOUTH_CAMP })).data)
  const beds = async () =>
    ((await db.rpc('accommodation_availability', { p_event_id: YOUTH_CAMP })).data ?? []) as unknown as Record<string, unknown>[]

  const attendee = await attendeePage(browser, mail)
  await attendee.goto(`/dev/events/${YOUTH_CAMP}`)
  await fillDetails(attendee, { name, whatsapp: '+26771999005', dob: '2000-01-15', gender: 'male' })
  await attendee.getByLabel('Emergency contact (name and phone) *').fill('Rra Late +26771999006')
  await attendee.getByLabel('Dietary needs *').selectOption('None')
  await attendee.getByLabel('Do you have any allergies? *').selectOption('no')
  await attendee.getByLabel('Accommodation').selectOption({ index: 1 }) // Dorm bed (men)
  await attendee.getByRole('button', { name: 'Hold my seat' }).click()
  await expect(attendee.getByTestId('dev-status').first()).toHaveText('awaiting_payment')
  const spotsHeld = await spots()
  const bedsHeld = JSON.stringify(await beds())

  // The deadline passes; the cron job runs.
  const regId = sql(`select id from public.registrations where full_name = '${name}'`)
  sql(`update public.payments set due_at = now() - interval '1 minute' where registration_id = '${regId}'`)
  sql('select public.expire_overdue()')

  await attendee.reload()
  await expect(attendee.getByTestId('dev-status').first()).toHaveText('expired')
  expect(await spots()).toBe(spotsHeld + 1)
  expect(JSON.stringify(await beds())).not.toBe(bedsHeld)

  await runOutbox(page)
  expect((await email(mail, 'has been released')).subject).toBe('Your seat for Youth Camp Weekend has been released')
})
