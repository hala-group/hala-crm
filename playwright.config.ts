import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './e2e',
  timeout: 60_000,
  retries: process.env.CI ? 1 : 0,
  // Full Chromium supports service-worker notification tests.
  use: { ...devices['Desktop Chrome'], channel: 'chromium', baseURL: process.env.E2E_BASE_URL ?? 'http://localhost:8080' }
});
