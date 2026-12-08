import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: 'e2e',
  reporter: 'list',
  retries: 0,
  use: {
    baseURL: process.env['BASE_URL'] ?? 'http://127.0.0.1:8080',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
});
