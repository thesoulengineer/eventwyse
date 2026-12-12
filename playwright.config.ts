import { defineConfig, devices } from '@playwright/test'
import { config as loadEnv } from 'dotenv'

loadEnv({ path: '.env.local' })

const isCI = !!process.env.CI

/**
 * End-to-end tests against the local Supabase stack (`supabase start`).
 * Run: npm run test:e2e
 *
 * Locally the tests run against `next dev`. In CI they run against a
 * production build (`next build && next start`), so they test what ships,
 * and a failure keeps a trace and a screenshot (uploaded by the workflow).
 * CI retries a failing test once: a test that passes on retry is reported
 * as flaky, not hidden.
 */
export default defineConfig({
  testDir: './e2e',
  timeout: 90_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  retries: isCI ? 1 : 0,
  reporter: isCI ? [['github'], ['list']] : [['list']],
  use: {
    baseURL: 'http://127.0.0.1:3000',
    trace: isCI ? 'retain-on-failure' : 'off',
    screenshot: 'only-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command: isCI
      ? 'npm run build && npm start -- --hostname 127.0.0.1 --port 3000'
      : 'npm run dev -- --hostname 127.0.0.1 --port 3000',
    url: 'http://127.0.0.1:3000/admin/login',
    reuseExistingServer: !isCI,
    timeout: isCI ? 240_000 : 120_000,
  },
})
