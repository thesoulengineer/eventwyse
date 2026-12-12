import { expect, test } from '@playwright/test'
import { adminClient, signInStaff } from './helpers'

const YOUTH_CAMP = 'e0000000-0000-4000-8000-000000000002'

test('create → form → publish → close and reopen registration', async ({ page }) => {
  const run = Date.now()
  const title = `Spring Retreat ${run}`
  await signInStaff(page, 'admin@sedibeng.test')

  // Step 1: basics & payment. The link fills itself from the name.
  await page.getByRole('link', { name: 'New event' }).first().click()
  await expect(page.getByRole('heading', { name: 'New event' })).toBeVisible()
  await page.getByLabel('Event name').fill(title)
  await expect(page.getByLabel('Public link')).toHaveValue(`spring-retreat-${run}`)
  await expect(page.getByText('available')).toBeVisible()
  await page.getByLabel('Starts', { exact: true }).fill('2027-09-10T09:00')
  await page.getByLabel('Ends', { exact: true }).fill('2027-09-12T15:00')
  await page.getByLabel('Capacity', { exact: true }).fill('80')
  await page.getByLabel('Venue', { exact: true }).fill('Mokolodi')
  await page.getByLabel('Registration closes').fill('2027-09-01T23:59')
  await page.getByRole('switch', { name: 'Paid event' }).click()
  await page.getByLabel('Price (BWP)').fill('250')
  // Continue checks the form first: bank details are needed for a paid event.
  await page.getByRole('button', { name: 'Continue to form →' }).click()
  await expect(page.getByText('Enter the bank name. Paid events need it.')).toBeVisible()
  await page.getByLabel('Bank', { exact: true }).fill('Absa Botswana')
  await page.getByLabel('Account number').fill('1234567890')
  await page.getByRole('button', { name: 'Continue to form →' }).click()

  // Step 2: one event question.
  await expect(page.getByRole('heading', { name: 'Registration form' })).toBeVisible()
  await expect(page.getByText('No extra questions.')).toBeVisible()
  await page.getByRole('button', { name: 'Add a question' }).click()
  await page.getByRole('menuitem', { name: 'Yes / No' }).click()
  await page.getByLabel('Question', { exact: true }).fill('Have you been before?')
  await page.getByRole('switch', { name: 'Required' }).click()
  await expect(page.getByRole('list', { name: 'Event questions' })).toContainText('Have you been before?')
  await expect(page.getByText('Step 2 of 5 · saved as draft')).toBeVisible()
  await page.getByRole('link', { name: 'Continue →' }).click()

  // Steps 3 and 4 are optional: no meals, beds or bus for this event.
  await expect(page.getByRole('heading', { name: 'Catering' })).toBeVisible()
  await page.getByRole('link', { name: 'Continue →' }).click()
  await expect(page.getByRole('heading', { name: 'Stay & travel' })).toBeVisible()
  await page.getByRole('link', { name: 'Continue →' }).click()

  // Step 5: assign the organiser, then publish.
  await expect(page.getByRole('heading', { name: 'Organisers & publish' })).toBeVisible()
  await expect(page.getByText('6 standard + 1 event question.')).toBeVisible()
  await page.getByRole('checkbox', { name: /organiser@sedibeng\.test/ }).click()
  await expect(page.getByText('1 organiser assigned.')).toBeVisible()
  await page.getByRole('button', { name: 'Publish and open registration' }).click()
  await expect(page.getByText(`${title} is live. Share the link.`)).toBeVisible()

  // Overview: close registration, then step back.
  await expect(page.getByRole('heading', { name: title })).toBeVisible()
  await expect(page.getByRole('listitem').filter({ hasText: 'Registration open' }).first()).toHaveAttribute('aria-current', 'step')
  await page.getByRole('button', { name: 'Close registration…' }).click()
  const dialog = page.getByRole('alertdialog')
  await expect(dialog.getByRole('heading', { name: 'Close registration?' })).toBeVisible()
  await expect(dialog.getByRole('button', { name: 'Not yet' })).toBeFocused()
  await dialog.getByRole('button', { name: 'Close registration' }).click()
  await expect(page.getByText(`${title} is now in Registration closed.`)).toBeVisible()
  await page.getByRole('button', { name: 'Move back to Registration open…' }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Move back to Registration open' }).click()
  await expect(page.getByText(`${title} is now in Registration open.`)).toBeVisible()

  // The database agrees, and every change is in the audit log.
  const db = adminClient()
  const { data: event } = await db.from('events').select('id, phase, price, bank_name').eq('title', title).single()
  expect(event).toMatchObject({ phase: 'registration_open', price: 250, bank_name: 'Absa Botswana' })
  const { data: audit } = await db.from('audit_log').select('details').eq('event_id', event!.id).eq('action', 'event.settings_changed')
  const phases = (audit ?? []).map((a) => (a.details as { phase?: { new: string } }).phase?.new).filter(Boolean)
  expect(phases).toEqual(expect.arrayContaining(['registration_open', 'registration_closed']))
  expect(phases).toHaveLength(3)
})

test('organiser: overview matches the database; settings without payment', async ({ page }) => {
  await signInStaff(page, 'organiser@sedibeng.test')
  await page.goto(`/admin/events/${YOUTH_CAMP}`)
  await expect(page.getByRole('heading', { name: 'Youth Camp Weekend' })).toBeVisible()

  // KPI tiles match a direct count.
  const db = adminClient()
  const { data: regs } = await db.from('registrations').select('status').eq('event_id', YOUTH_CAMP)
  const active = (regs ?? []).filter((r) => !['cancelled', 'expired'].includes(r.status)).length
  const confirmed = (regs ?? []).filter((r) => r.status === 'confirmed').length
  const tile = (name: string) => page.getByRole('region', { name: 'Registrations' }).getByRole('link', { name: new RegExp(`^${name}`) })
  await expect(tile('Registered')).toContainText(String(active))
  await expect(tile('Confirmed')).toContainText(String(confirmed))

  // Organisers can close registration but not unpublish (D9).
  await expect(page.getByRole('button', { name: 'Close registration…' })).toBeVisible()
  await expect(page.getByRole('button', { name: /Move back to Draft/ })).toHaveCount(0)

  // Settings: payment is locked; other fields save.
  await page.getByRole('link', { name: 'Settings', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible()
  await expect(page.getByText('Only an admin can change payment details.')).toBeVisible()
  await expect(page.getByLabel('Price (BWP)')).toBeDisabled()
  await expect(page.getByRole('switch', { name: 'Paid event' })).toBeDisabled()
  await expect(page.getByRole('button', { name: 'Save changes' })).toBeDisabled()
  const venue = `Kanye Campsite ${Date.now()}`
  await page.getByLabel('Venue', { exact: true }).fill(venue)
  await page.getByRole('button', { name: 'Save changes' }).click()
  await expect(page.getByText('Settings saved')).toBeVisible()
  const { data: event } = await db.from('events').select('venue, price').eq('id', YOUTH_CAMP).single()
  expect(event).toMatchObject({ venue, price: 350 })
  await db.from('events').update({ venue: 'Kanye Campsite' }).eq('id', YOUTH_CAMP)
})
