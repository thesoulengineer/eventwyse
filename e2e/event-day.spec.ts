import { execFileSync } from 'node:child_process'
import { expect, test, type Page } from '@playwright/test'
import { enrolAuthenticator, resetFactors, signInStaff } from './helpers'

const YOUTH_CAMP = 'e0000000-0000-4000-8000-000000000002'
const BUS_1 = 'b0000000-0000-4000-8000-000000000001'
const BUS_2 = 'b0000000-0000-4000-8000-000000000002'
const MAILPIT = process.env.MAILPIT_URL ?? 'http://127.0.0.1:54324'

// A tiny valid PNG, standing in for a photo of a bank receipt.
const RECEIPT = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')

/** Runs SQL as postgres in the local stack's database container (test set-up only). */
function sql(query: string): string {
  return execFileSync('docker', ['exec', 'supabase_db_eventwyse', 'psql', '-U', 'postgres', '-Atc', query], { encoding: 'utf8' }).trim()
}

const regsOf = `(select id from public.registrations where event_id = '${YOUTH_CAMP}')`

// The youth camp is seeded in registration_open. These tests put it on its
// event day with no scans and no departed buses, and put it back after.
test.beforeAll(() => {
  sql(`
    delete from public.scans where event_id = '${YOUTH_CAMP}';
    delete from public.gate_checkins where registration_id in ${regsOf};
    delete from public.meal_servings where registration_id in ${regsOf};
    delete from public.scanner_devices where event_id = '${YOUTH_CAMP}';
    update public.seat_assignments set boarded_at = null, boarded_scanner = null, missed_at = null
      where bus_id in (select id from public.buses where event_id = '${YOUTH_CAMP}');
    update public.buses set departed_at = null, departed_by = null where event_id = '${YOUTH_CAMP}';
    update public.events set phase = 'event_day' where id = '${YOUTH_CAMP}';
  `)
})

test.afterAll(() => {
  sql(`update public.events set phase = 'registration_open' where id = '${YOUTH_CAMP}'`)
})

/** Signs a volunteer in; they land on their station, not in admin. */
async function signInVolunteer(page: Page, email: string) {
  await resetFactors(email)
  await page.goto('/admin/login')
  await page.getByLabel('Email').fill(email)
  await page.getByLabel('Password', { exact: true }).fill('password1234')
  await page.getByRole('button', { name: 'Sign in' }).click()
  await enrolAuthenticator(page)
}

/** Types a code into the scan box and submits it, as a USB scanner does. */
async function scan(page: Page, code: string) {
  const box = page.getByLabel(/^Scan a ticket/)
  await box.fill(code)
  await box.press('Enter')
}

/** Waits for the newest email to an address with this subject, sent after a time. */
async function emailAfter(to: string, subject: string, after: number): Promise<{ subject: string; text: string }> {
  const query = encodeURIComponent(`to:"${to}" subject:"${subject}"`)
  for (let i = 0; i < 30; i++) {
    const list = (await (await fetch(`${MAILPIT}/api/v1/search?query=${query}&limit=1`)).json()) as {
      messages?: { ID: string; Created: string }[]
    }
    const m = list.messages?.[0]
    if (m && new Date(m.Created).getTime() >= after - 2000) {
      const msg = await (await fetch(`${MAILPIT}/api/v1/message/${m.ID}`)).json()
      return { subject: msg.Subject, text: msg.Text }
    }
    await new Promise((r) => setTimeout(r, 500))
  }
  throw new Error(`No email to ${to} with subject "${subject}"`)
}

test('gate: a volunteer checks people in online and offline', async ({ page, context }) => {
  await context.addInitScript(() => localStorage.setItem('sedibeng.scanner.name', 'Gate laptop'))
  const unpaid = sql(
    `select public.reg_code(reg_number) from public.registrations
      where event_id = '${YOUTH_CAMP}' and status = 'awaiting_payment' order by reg_number limit 1`,
  )

  const total = sql(`select count(*) from public.registrations where event_id = '${YOUTH_CAMP}' and status = 'confirmed'`)

  await signInVolunteer(page, 'gate@sedibeng.test')
  // One event, one station: straight to the gate. Admin is off limits.
  await expect(page).toHaveURL(new RegExp(`/scan/${YOUTH_CAMP}/gate`))
  await expect(page.getByText(`0 of ${total} checked in`)).toBeVisible()

  await scan(page, 'REG-0016')
  await expect(page.getByText('Welcome in')).toBeVisible()
  await expect(page.getByText('Thabo Letsholo').first()).toBeVisible()
  await expect(page.getByText(`1 of ${total} checked in`)).toBeVisible()

  await scan(page, 'REG-0016')
  await expect(page.getByText('Already checked in')).toBeVisible()
  await expect(page.getByText(/on Gate laptop/)).toBeVisible()

  await scan(page, unpaid)
  await expect(page.getByText('Not paid', { exact: true }).first()).toBeVisible()

  // The volunteer's own station only.
  await page.goto(`/scan/${YOUTH_CAMP}/meal`)
  await expect(page.getByText('Not your station')).toBeVisible()
  await page.goto('/admin')
  // Admin sends them back to /scan, which opens their only station.
  await expect(page).toHaveURL(new RegExp(`/scan/${YOUTH_CAMP}/gate`))
  await expect(page.getByText(`1 of ${total} checked in`)).toBeVisible()

  // The internet drops: the scan is judged on this device and kept.
  await context.setOffline(true)
  await scan(page, 'REG-0017')
  await expect(page.getByText('Welcome in')).toBeVisible()
  await expect(page.getByText(/Saved on this device/)).toBeVisible()
  await expect(page.getByText(/Offline · 1 to upload/)).toBeVisible()
  expect(sql(`select count(*) from public.gate_checkins where registration_id in ${regsOf}`)).toBe('1')

  // Back online: it uploads by itself.
  await context.setOffline(false)
  await expect(page.getByText('Online', { exact: true })).toBeVisible({
    timeout: 40_000,
  })
  await expect.poll(() => sql(`select count(*) from public.gate_checkins where registration_id in ${regsOf}`), { timeout: 40_000 }).toBe('2')
  expect(sql(`select scanner_id from public.scans where event_id = '${YOUTH_CAMP}' and kind = 'gate' and result = 'valid' limit 1`)).toMatch(
    /^Gate laptop · /,
  )
})

test('bus: boarding, then the bus leaves and the organiser hears who missed it', async ({ page, context }) => {
  await context.addInitScript(() => localStorage.setItem('sedibeng.scanner.name', 'Conductor phone'))
  await signInStaff(page, 'organiser@sedibeng.test')

  // Who is on each bus now (the add-ons test moves seats before this runs).
  const passengers = (bus: string) =>
    sql(
      `select public.reg_code(r.reg_number) || '|' || sa.seat_number || '|' || r.full_name
         from public.seat_assignments sa join public.registrations r on r.id = sa.registration_id
        where sa.bus_id = '${bus}' and r.status = 'confirmed' order by sa.seat_number`,
    )
      .split('\n')
      .filter(Boolean)
      .map((line) => line.split('|'))
  const onBus1 = passengers(BUS_1)
  const onBus2 = passengers(BUS_2)
  expect(onBus1.length).toBeGreaterThan(0)
  expect(onBus2.length).toBeGreaterThan(0)
  const [code1, seat1] = onBus1[0]
  const missed = onBus2.length

  // Bus 1: the first passenger boards by scan.
  await page.goto(`/scan/${YOUTH_CAMP}/bus/${BUS_1}`)
  await expect(page.getByText(`0 of ${onBus1.length} on board`)).toBeVisible()
  await scan(page, code1)
  await expect(page.getByText(`Seat ${seat1} · welcome`)).toBeVisible()
  await expect(page.getByText(`1 of ${onBus1.length} on board`)).toBeVisible()

  // Bus 2: nobody has boarded when it leaves.
  await page.goto(`/scan/${YOUTH_CAMP}/bus/${BUS_2}`)
  await expect(page.getByText(`0 of ${missed} on board`)).toBeVisible()
  const sentAfter = Date.now()
  await page.getByRole('button', { name: 'Bus is leaving' }).click()
  const dialog = page.getByRole('alertdialog')
  await expect(dialog).toContainText(missed === 1 ? '1 person isn’t on board' : `${missed} people aren’t on board`)
  await dialog.getByRole('button', { name: 'Leave now' }).click()
  await expect(page.getByText(new RegExp(`Left \\d{2}:\\d{2} · ${missed} missed`))).toBeVisible()
  await expect(page.getByRole('button', { name: 'Bus is leaving' })).toHaveCount(0)

  // The organisers get an email (the outbox runs as pg_cron would).
  const res = await page.request.post('/api/outbox', {
    headers: { authorization: `Bearer ${process.env.OUTBOX_SECRET}` },
  })
  expect(res.status()).toBe(200)
  expect((await res.json()).failed).toBe(0)
  const mail = await emailAfter('organiser@sedibeng.test', `${missed} missed Bus 2`, sentAfter)
  for (const [, , name] of onBus2) expect(mail.text).toContain(name)

  // Transport shows who boarded and who missed the bus.
  await page.goto(`/admin/events/${YOUTH_CAMP}/transport?bus=${BUS_2}&tab=missed`)
  const buses = page.getByRole('list', { name: 'Buses' })
  await expect(buses).toContainText(`On board 1 of ${onBus1.length}`)
  await expect(buses).toContainText(/Left .*\d{2}:\d{2}/)
  await expect(page.getByRole('tab', { name: `Missed the bus (${missed})` })).toBeVisible()
  await expect(page.getByRole('table')).toContainText(onBus2[0][2])

  // The live view counts it too.
  await page.goto(`/admin/events/${YOUTH_CAMP}/event-day`)
  await expect(page.getByRole('heading', { name: 'Event day' })).toBeVisible()
  await expect(page.getByText(new RegExp(`${missed} missed`)).first()).toBeVisible()
})

test('help desk: a late payment needs a proof, then confirms and issues the ticket', async ({ page }) => {
  const [id, code, name] = sql(
    `select id || '|' || public.reg_code(reg_number) || '|' || full_name from public.registrations
      where event_id = '${YOUTH_CAMP}' and status = 'awaiting_payment' order by reg_number desc limit 1`,
  ).split('|')
  await signInStaff(page, 'organiser@sedibeng.test')

  await page.goto(`/admin/events/${YOUTH_CAMP}/help-desk?q=${code}`)
  await expect(page.getByText(name).first()).toBeVisible()
  const confirm = page.getByRole('button', {
    name: 'Confirm and issue ticket',
  })
  await expect(confirm).toBeDisabled()
  await expect(page.getByText('Add a photo of their proof of payment first.')).toBeVisible()

  await page.locator('#desk-proof').setInputFiles({
    name: 'receipt.png',
    mimeType: 'image/png',
    buffer: RECEIPT,
  })
  await expect(confirm).toBeEnabled()
  await confirm.click()
  await expect(page.getByText(`${name} is confirmed. Ticket sent.`)).toBeVisible()
  await expect(page.getByRole('link', { name: 'Print badge' })).toBeVisible()

  expect(sql(`select status || ' ' || (ticket_token is not null) from public.registrations where id = '${id}'`)).toBe('confirmed true')
  expect(
    sql(
      `select count(*) from public.proofs f join public.payments p on p.id = f.payment_id
        where p.registration_id = '${id}' and f.storage_path like 'desk/${YOUTH_CAMP}/%'`,
    ),
  ).toBe('1')
  await expect(page.getByText('Today’s cases')).toBeVisible()
  await expect(page.getByRole('table')).toContainText(name)
})
