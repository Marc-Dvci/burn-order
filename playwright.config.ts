import { defineConfig, devices } from '@playwright/test'

// BASE_URL points the suite at a running server (the Docker container in CI); without it, Playwright
// starts the production preview itself.
const external = process.env.BASE_URL
// PORT moves the preview when another project already holds 4173
const port = process.env.PORT ?? '4173'

export default defineConfig({
  testDir: './tests/browser',
  timeout: 25_000,
  fullyParallel: false,
  forbidOnly: true,
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    ...devices['Desktop Chrome'],
    viewport: { width: 1366, height: 768 },
    baseURL: external ?? `http://127.0.0.1:${port}`,
    trace: 'retain-on-failure',
  },
  webServer: external
    ? undefined
    : {
        command: `npm run preview -- --port ${port} --strictPort`,
        url: `http://127.0.0.1:${port}`,
        reuseExistingServer: !process.env.CI,
      },
})
