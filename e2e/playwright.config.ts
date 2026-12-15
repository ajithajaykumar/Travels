import { defineConfig, devices } from '@playwright/test';

// Linux CI uses the system Chrome at /usr/bin/google-chrome; elsewhere use the installed Chrome
// channel, or point E2E_CHROME_PATH at a browser.
const chromePath = process.env.E2E_CHROME_PATH || (process.platform === 'linux' ? '/usr/bin/google-chrome' : '');
const browserLaunch = chromePath ? { launchOptions: { executablePath: chromePath } } : { channel: 'chrome' };

export default defineConfig({
  testDir: './tests',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 90_000,
  expect: {
    timeout: 10_000,
  },
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    headless: true,
    ...browserLaunch,
    viewport: { width: 1280, height: 800 },
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    { name: 'desktop' },
    {
      // The customer site on a phone-sized screen with touch (the admin tests stay desktop-only).
      name: 'mobile',
      testMatch: /customer-site\.spec\.ts/,
      use: { ...devices['Pixel 7'], ...browserLaunch },
    },
  ],
});
