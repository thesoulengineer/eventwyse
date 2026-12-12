import { execFileSync } from 'node:child_process'
import { expect, test, type Page } from '@playwright/test'
import { adminClient, signInStaff } from './helpers'

const YOUTH_CAMP = 'e0000000-0000-4000-8000-000000000002'
const PASSWORD = 'attendee-password-1'

// A tiny valid PNG, standing in for a bank receipt.
const RECEIPT = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
)

/** Runs SQL as postgres in the local stack's database container (test set-up only). */
function sql(query: string): string {
  return execFileSync('docker', ['exec', 'supabase_db_eventwyse', 'psql', '-U', 'postgres', '-Atc', query], { encoding: 'utf8' }).trim()
}

/** Waits for toasts to close. They pause while hovered, so move the pointer off them first. */
async function clearToasts(page: Page) {
  await page.mouse.move(0, 0)
  await expect(page.locator('[data-sonner-toast]')).toHaveCount(0, { timeout: 15_000 })
}

/** Fills a field that saves when it loses focus. */
async function fillAndBlur(page: Page, label: string | RegExp, value: string) {
  const field = page.getByLabel(label, { exact: true })
  await field.fill(value)
  await field.blur()
}

test('add-ons: set up in the wizard → book → confirmed gets a bed → seat given', async ({ page, browser }) => {
  const run = Date.now()
  const title = `Add-ons Camp ${run}`
  const { data: event, error } = await adminClient()
    .from('events')
    .insert({
      title,
      slug: `add-ons-camp-${run}`,
      venue: 'Mokolodi',
      starts_at: '2027-10-08T07:00:00Z',
      ends_at: '2027-10-10T13:00:00Z',
      capacity: 50,
      price: 150,
      registration_closes_at: '2027-10-01T21:59:00Z',
      bank_name: 'Absa Botswana',
      bank_account: '1234567890',
    })
    .select('id')
    .single()
  if (error) throw error
  const base = `/admin/events/${event.id}`

  await signInStaff(page, 'admin@sedibeng.test')

  // Step 3: meals. Turning them on adds four packages; price Full board.
  await page.goto(`${base}/setup/3`)
  await expect(page.getByRole('heading', { name: 'Catering' })).toBeVisible()
  await page.getByRole('switch', { name: 'Offer meals at this event' }).click()
  await expect(page.getByText('Four starting packages added. Set their prices.')).toBeVisible()
  await clearToasts(page)
  const packages = page.getByRole('list', { name: 'Packages' })
  await expect(packages.getByRole('listitem')).toHaveCount(4)
  await packages.getByRole('button', { name: /^Full board/ }).click()
  await fillAndBlur(page, /^Price/, '300')
  await expect(packages.getByRole('button', { name: /^Full board/ })).toContainText('P300.00')
  await page.getByRole('link', { name: 'Continue →' }).click()

  // Step 4: beds and the bus.
  await expect(page.getByRole('heading', { name: 'Stay & travel' })).toBeVisible()
  await page.getByRole('switch', { name: 'Offer accommodation' }).click()
  await expect(page.getByText('Starting options added. Set their prices and rooms.')).toBeVisible()
  await clearToasts(page)
  await page.getByRole('button', { name: 'Edit Dorm bed · women' }).click()
  const sheet = page.getByRole('dialog')
  await sheet.getByLabel(/^Price/).fill('100')
  await sheet.getByRole('button', { name: 'Add room' }).click()
  await sheet.getByRole('button', { name: 'Save option' }).click()
  await expect(page.getByText('Option saved.')).toBeVisible()
  await clearToasts(page)
  await expect(page.getByRole('row', { name: /Dorm bed · women/ })).toContainText('1 room')

  await page.getByRole('switch', { name: 'Offer transport' }).click()
  await fillAndBlur(page, 'Seat price (return)', '200')
  await page.getByRole('link', { name: 'Add bus' }).click()
  await expect(page.getByRole('heading', { name: 'Add a bus' })).toBeVisible()
  await page.getByLabel('Name', { exact: true }).fill('Bus A')
  await page.getByRole('radio', { name: /Commuter/ }).click()
  await page.getByRole('group', { name: 'Bus A seat plan' }).getByRole('button', { name: 'Seat 1', exact: true }).click()
  await expect(page.getByText('(1 held)')).toBeVisible()
  // A new bus invites its conductor by default, as a volunteer for this bus only.
  await page.getByLabel('Conductor email').fill(`conductor-${run}@example.test`)
  await page.getByRole('button', { name: 'Add bus' }).click()
  await expect(page.getByText('Bus A added.')).toBeVisible()
  await expect(page.getByText(/Invite sent/)).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Transport', level: 1 })).toBeVisible()

  // Step 5 lists the add-ons; publish.
  await page.goto(`${base}/setup/5`)
  await page.getByRole('checkbox', { name: /organiser@sedibeng\.test/ }).click()
  await expect(page.getByText('1 organiser assigned.')).toBeVisible()
  await page.getByRole('button', { name: 'Publish and open registration' }).click()
  await expect(page.getByText(`${title} is live. Share the link.`)).toBeVisible()

  // An attendee books Full board, a dorm bed and the bus, and pays.
  const name = `Naledi Addon ${run}`
  const mail = `addon-${run}@example.test`
  const created = await adminClient().auth.admin.createUser({
    email: mail,
    password: PASSWORD,
    email_confirm: true,
    user_metadata: { full_name: name },
  })
  if (created.error) throw created.error
  const attendee = await (await browser.newContext()).newPage()
  await attendee.goto('/dev')
  const signIn = attendee.locator('form', { has: attendee.getByRole('heading', { name: 'Sign in' }) })
  await signIn.getByLabel('Email').fill(mail)
  await signIn.getByLabel('Password').fill(PASSWORD)
  await signIn.getByRole('button', { name: 'Sign in' }).click()
  await expect(attendee.getByText(`Signed in as ${mail}`)).toBeVisible()
  await attendee.goto(`/dev/events/${event.id}`)
  await attendee.getByLabel('Full name').fill(name)
  await attendee.getByLabel('WhatsApp').fill('+26771888001')
  await attendee.getByLabel('Date of birth').fill('1999-03-12')
  await attendee.getByLabel('Gender').selectOption('female')
  await attendee.getByLabel('Meal package').selectOption({ label: 'Full board · P300.00' })
  await attendee.getByLabel(/Bus ·/).check()
  await attendee.getByLabel('Accommodation').selectOption({ label: 'Dorm bed · women · P100.00' })
  await attendee.getByRole('button', { name: 'Hold my seat' }).click()
  await expect(attendee.getByTestId('dev-status').first()).toHaveText('awaiting_payment')
  await attendee.goto('/dev/registrations')
  await attendee.getByLabel('Proof of payment').setInputFiles({ name: 'receipt.png', mimeType: 'image/png', buffer: RECEIPT })
  await attendee.getByRole('button', { name: 'Upload proof' }).click()
  await expect(attendee.getByText('Proof submitted.')).toBeVisible()

  // Staff confirm: P150 + P300 + P200 + P100. A bed is given out at once.
  await page.goto(`${base}/review`)
  await page.getByRole('list', { name: 'Proofs waiting' }).getByRole('button', { name: new RegExp(name) }).click()
  await expect(page.getByText('P750.00').first()).toBeVisible()
  await page.getByRole('button', { name: 'Confirm and issue ticket' }).click()
  await expect(page.getByText('Confirmed · ticket sent')).toBeVisible()

  await page.goto(`${base}/accommodation`)
  await expect(page.getByRole('region', { name: 'Waiting for a bed' })).toContainText('Everyone who paid for a bed has one.')
  await expect(page.getByRole('region', { name: 'Options attendees can book' }).getByRole('row', { name: /Dorm bed · women/ })).toContainText('1')

  await page.goto(`${base}/catering`)
  await expect(page.getByText('Meals to serve').locator('..')).toContainText('6')
  await expect(page.getByText('Meal income').locator('..')).toContainText('P300.00')

  // Transport: no self-picked seat yet, so staff give one. The held seat is not offered as free.
  await page.goto(`${base}/transport?tab=no-seat`)
  await expect(page.getByText('No seat yet (1)')).toBeVisible()
  await page.getByRole('row', { name: new RegExp(name) }).getByRole('button', { name: 'Assign seat' }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByRole('button', { name: 'Seat 1, held for leaders' })).toBeVisible()
  await dialog.getByRole('button', { name: 'Seat 2', exact: true }).click()
  await dialog.getByRole('button', { name: 'Seat 2', exact: true }).last().click()
  await expect(page.getByText(`${name} is in seat 2 on Bus A.`)).toBeVisible()
  await page.goto(`${base}/transport`)
  await expect(page.getByRole('row', { name: new RegExp(name) })).toContainText('2')
})

test('add-ons: assign a bed, move a seat, set a role and print badges', async ({ page }) => {
  // Re-runnable: Palesa (REG-0025) waits for a bed, as seeded.
  sql(`delete from public.bed_assignments where registration_id = (select id from public.registrations
       where event_id = '${YOUTH_CAMP}' and reg_number = 25)`)
  const base = `/admin/events/${YOUTH_CAMP}`
  await signInStaff(page, 'organiser@sedibeng.test')

  // Accommodation: Assign from the waiting list.
  await page.goto(`${base}/accommodation`)
  const waiting = page.getByRole('region', { name: 'Waiting for a bed' })
  await waiting.getByRole('listitem').filter({ hasText: 'Palesa Moatlhodi' }).getByRole('button', { name: 'Assign' }).click()
  await expect(page.getByRole('heading', { name: 'Give Palesa Moatlhodi a bed' })).toBeVisible()
  await page.getByRole('button', { name: 'Assign bed' }).click()
  await expect(page.getByText('Palesa Moatlhodi has a bed.')).toBeVisible()
  await expect(waiting).not.toContainText('Palesa Moatlhodi')

  // Transport: move Tumelo to another free seat.
  await page.goto(`${base}/transport`)
  await page.getByRole('row', { name: /Tumelo Ramotswa/ }).getByRole('button', { name: 'Move' }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByRole('heading', { name: 'Move Tumelo Ramotswa' })).toBeVisible()
  const free = dialog.getByRole('group', { name: /seats$/ }).getByRole('button', { name: /^Seat \d+$/ }).last()
  const seat = (await free.textContent())!.trim()
  await free.click()
  await dialog.getByRole('button', { name: `Seat ${seat}`, exact: true }).last().click()
  await expect(page.getByText(new RegExp(`Tumelo Ramotswa is in seat ${seat} on Bus`))).toBeVisible()

  // Badges: the role an organiser sets colours the badge; print one.
  await page.goto(`${base}/badges`)
  await expect(page.getByRole('heading', { name: 'Badges' })).toBeVisible()
  await page.getByLabel('Role for Masego Rantao').selectOption('volunteer')
  await page.waitForLoadState('networkidle')
  await page.reload()
  await expect(page.getByLabel('Role for Masego Rantao')).toHaveValue('volunteer')
  await page.getByRole('checkbox', { name: 'Select Masego Rantao' }).click()
  await page.getByLabel('Which').selectOption('selected')
  await page.getByLabel('Paper').selectOption('a4')
  const popup = page.context().waitForEvent('page')
  await page.getByRole('button', { name: 'Print 1 badge' }).click()
  const sheet = await popup
  await sheet.waitForLoadState()
  await expect(sheet.getByText('1 badge · A4, 4 per page')).toBeVisible()
  await expect(sheet.getByText('Masego')).toBeVisible()
  await expect(sheet.getByText('Volunteer', { exact: true })).toBeVisible()
  await expect(sheet.getByText('REG-0022')).toBeVisible()
  await expect(sheet.locator('svg')).not.toHaveCount(0)
  expect(sql(`select badge_role from public.registrations where event_id = '${YOUTH_CAMP}' and reg_number = 22`)).toBe('volunteer')
  sql(`update public.registrations set badge_role = 'attendee' where event_id = '${YOUTH_CAMP}' and reg_number = 22`)
})
