import { expect, test, type Page } from '@playwright/test';

// Every test runs against the one dev stack, and each builds on the state the earlier ones left
// (stored configuration, a restarted bot, a guild override), so the file runs in order.
test.describe.configure({ mode: 'serial' });

async function login(page: Page): Promise<void> {
  await page.goto('/dev/login');
  await expect(page.getByRole('heading', { name: 'Bots', exact: true })).toBeVisible();
}

/**
 * The Bots table row for a bot id. The link shows the manifest's display name ("Hello"),
 * so the row is found by the id printed under it.
 */
function botRow(page: Page, botId: string) {
  return page.getByRole('row').filter({ has: page.getByText(botId, { exact: true }) });
}

test('shows the login page without a session', async ({ page }) => {
  await page.goto('/');
  await expect(
    page.getByRole('link', { name: 'Log in with Discord', exact: true }),
  ).toHaveAttribute('href', '/auth/login');
});

test('lists the bots', async ({ page }) => {
  await login(page);

  const hello = botRow(page, 'hello');
  await expect(hello.getByText('running', { exact: true })).toBeVisible();
  await expect(hello.getByText('degraded', { exact: true })).toBeVisible();

  const stranger = botRow(page, 'stranger');
  await expect(stranger.getByText('unprovisioned', { exact: true })).toBeVisible();
  await expect(stranger.getByText('provision stranger')).toBeVisible();

  const demo = botRow(page, 'demo-tracker');
  await expect(demo.getByText('MessageContent', { exact: true })).toBeVisible();

  const platform = botRow(page, 'platform-bot');
  await expect(platform.getByText('running', { exact: true })).toBeVisible();
});

test('edits global configuration and the bot applies it', async ({ page }) => {
  await login(page);
  await botRow(page, 'hello').getByRole('link').click();
  await page.getByRole('link', { name: 'Configuration', exact: true }).click();
  await expect(
    page.getByText('no stored configuration yet · bot runs on schema defaults', { exact: true }),
  ).toBeVisible();

  const globalTab = page.getByRole('tabpanel', { name: 'Global', exact: true });
  await globalTab.getByLabel('Greeting', { exact: true }).fill('Howdy');
  await globalTab.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(globalTab.getByText('Saved as v1', { exact: true })).toBeVisible();
  await expect(page.getByText('stored v1 · bot runs v1', { exact: true })).toBeVisible();

  await page.reload();
  await expect(
    page
      .getByRole('tabpanel', { name: 'Global', exact: true })
      .getByLabel('Greeting', { exact: true }),
  ).toHaveValue('Howdy');
});

test('adds a per-server override', async ({ page }) => {
  await login(page);
  await page.goto('/bots/hello/config');

  // The bot is in no guild, so the only way to add a server is by its id.
  await page.getByLabel('Add server by id', { exact: true }).fill('123456789012345678');
  await page.getByRole('button', { name: 'Add', exact: true }).click();

  const guildTab = page.getByRole('tabpanel', { name: '123456789012345678', exact: true });
  await guildTab
    .getByRole('checkbox', { name: 'Override Greeting for this server', exact: true })
    .check();
  await guildTab.getByLabel('Greeting', { exact: true }).fill('Oi');
  await guildTab.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(guildTab.getByText('Saved as v2', { exact: true })).toBeVisible();

  await page.getByRole('tab', { name: 'History', exact: true }).click();
  const history = page.getByRole('tabpanel', { name: 'History', exact: true });
  await expect(
    history
      .getByRole('row')
      .filter({ has: page.getByRole('button', { name: 'Restore', exact: true }) }),
  ).toHaveCount(2);
  await expect(history.getByRole('cell', { name: 'Global', exact: true })).toBeVisible();
  await expect(
    history.getByRole('cell', { name: '123456789012345678', exact: true }),
  ).toBeVisible();
});

test("streams the bot's logs", async ({ page }) => {
  await login(page);
  await page.goto('/bots/hello/logs');
  await expect(page.getByRole('status')).toHaveText('connected');
  await expect(page.getByRole('log', { name: 'Bot logs', exact: true })).toContainText(
    'config applied',
  );
});

test('restarts, stops and starts a bot', async ({ page }) => {
  await login(page);
  const hello = botRow(page, 'hello');

  page.once('dialog', (dialog) => {
    void dialog.accept();
  });
  await hello.getByRole('button', { name: 'Restart hello', exact: true }).click();
  await expect(hello.getByText('running', { exact: true })).toBeVisible();

  page.once('dialog', (dialog) => {
    void dialog.accept();
  });
  await hello.getByRole('button', { name: 'Stop hello', exact: true }).click();
  await expect(hello.getByText('stopped', { exact: true })).toBeVisible();

  await hello.getByRole('button', { name: 'Start hello', exact: true }).click();
  await expect(hello.getByText('running', { exact: true })).toBeVisible();

  // The row read "running" before the restart too, so prove each action reached the control
  // plane: its event log on the detail page records all three.
  await hello.getByRole('link').click();
  const events = page.getByRole('table', { name: 'Recent events', exact: true });
  for (const kind of ['bot.restart', 'bot.stop', 'bot.start']) {
    await expect(events.getByRole('cell', { name: kind, exact: true }).first()).toBeVisible();
  }
});

test('renders a rich schema and flags restart-required changes', async ({ page }) => {
  await login(page);
  await page.goto('/bots/demo-tracker/config');

  const globalTab = page.getByRole('tabpanel', { name: 'Global', exact: true });
  // The default map pool has two items, so each item's Slug field carries the same label.
  await expect(globalTab.getByLabel('Slug', { exact: true }).first()).toBeVisible();
  await expect(globalTab.getByLabel('Embed color', { exact: true })).toBeVisible();

  await globalTab.getByLabel('Mode', { exact: true }).selectOption('loud');
  await globalTab.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(globalTab.getByText('Saved as v1', { exact: true })).toBeVisible();
  await expect(
    globalTab.getByText('Restart required for some changes.', { exact: true }),
  ).toBeVisible();

  await globalTab.getByRole('button', { name: 'Restart now', exact: true }).click();
  await expect(
    globalTab.getByText('Restart required for some changes.', { exact: true }),
  ).toBeHidden();
});

test("configures the platform bot's help", async ({ page }) => {
  await login(page);
  await page.goto('/bots/platform-bot/config');

  const globalTab = page.getByRole('tabpanel', { name: 'Global', exact: true });
  // dashboardUrl is nullable with a null default, so its "none" box starts checked.
  const noneBox = globalTab.getByRole('checkbox', { name: 'Dashboard url: none', exact: true });
  await expect(noneBox).toBeChecked();
  await noneBox.uncheck();

  const dashboardUrl = globalTab.getByLabel('Dashboard url', { exact: true });
  await dashboardUrl.fill('https://cc.example.test');
  await globalTab.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(globalTab.getByText('Saved as v1', { exact: true })).toBeVisible();

  // The control plane rejects a bad URI; the message sits under the field as an alert.
  await dashboardUrl.fill('not a url');
  await globalTab.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(globalTab.getByRole('alert').filter({ hasText: 'uri' })).toBeVisible();
});

test('shows platform status and sends a test alert', async ({ page }) => {
  await login(page);
  await page
    .getByRole('navigation', { name: 'Main', exact: true })
    .getByRole('link', { name: 'Platform', exact: true })
    .click();
  await expect(page.getByRole('heading', { name: 'Platform', exact: true })).toBeVisible();
  await expect(page.getByText('dev-stack', { exact: true })).toBeVisible();

  // The dev stack has no alert webhook, so the test alert is reported as not sent.
  await page.getByRole('button', { name: 'Send test alert', exact: true }).click();
  await expect(
    page.getByText('Not sent: no webhook configured or the webhook rejected it.', { exact: true }),
  ).toBeVisible();
});

test('logs out', async ({ page }) => {
  await login(page);
  await page.getByRole('button', { name: 'Logout', exact: true }).click();
  await expect(page.getByRole('link', { name: 'Log in with Discord', exact: true })).toBeVisible();
});
