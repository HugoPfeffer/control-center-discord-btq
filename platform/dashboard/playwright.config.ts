import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: 'e2e',
  reporter: 'list',
  retries: 0,
  // The tests share one dev stack and its state, so they run one at a time, in file order.
  fullyParallel: false,
  workers: 1,
  timeout: 60_000,
  // The UI polls every 5 s and the stack polls bot health every 3 s, so changes take a while to show.
  expect: { timeout: 20_000 },
  use: {
    baseURL: process.env['BASE_URL'] ?? 'http://127.0.0.1:8080',
    trace: 'retain-on-failure',
  },
  // Playwright runs this command with this file's directory (platform/dashboard) as cwd.
  webServer: {
    command: 'node ../../tools/dev-stack/stack.mjs',
    url: 'http://127.0.0.1:8080/healthz',
    reuseExistingServer: !process.env['CI'],
    timeout: 60_000,
    stdout: 'pipe',
    stderr: 'pipe',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
});
