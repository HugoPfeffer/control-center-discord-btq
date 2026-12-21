import { expect, test, type Locator, type Page } from '@playwright/test';
import { fileURLToPath } from 'node:url';

// Every test runs against the one dev stack, and each builds on the state the earlier ones left
// (stored configuration, a restarted bot, a guild override), so the file runs in order.
test.describe.configure({ mode: 'serial' });

async function login(page: Page): Promise<void> {
  await page.goto('/dev/login');
  await expect(page.getByRole('heading', { name: 'Overview', exact: true })).toBeVisible();
}

/**
 * The Bots table row for a bot id. The link shows the manifest's display name ("Hello"),
 * so the row is found by the id printed under it.
 */
function botRow(page: Page, botId: string): Locator {
  return page.getByRole('row').filter({ has: page.getByText(botId, { exact: true }) });
}

/** A raised card on the page, found by its heading. Cards are plain sections, so they are not named regions. */
function card(page: Page, title: string): Locator {
  return page.locator('section.card').filter({
    has: page.getByRole('heading', { name: title, exact: true }),
  });
}

/**
 * The in-page confirmation that replaces window.confirm. It is a group named by its question, so it is
 * found by that question and confirmed with the button of the same verb.
 */
function confirmation(scope: Locator, question: string, verb: string): Locator {
  return scope
    .getByRole('group', { name: question, exact: true })
    .getByRole('button', { name: verb, exact: true });
}

test('shows the login page without a session', async ({ page }) => {
  await page.goto('/');
  await expect(
    page.getByRole('link', { name: 'Log in with Discord', exact: true }),
  ).toHaveAttribute('href', '/auth/login');
});

test('lists the bots and what needs attention', async ({ page }) => {
  await login(page);

  const hello = botRow(page, 'hello');
  await expect(hello.getByText('running', { exact: true })).toBeVisible();
  await expect(hello.getByText('degraded', { exact: true })).toBeVisible();

  const stranger = botRow(page, 'stranger');
  await expect(stranger.getByText('unprovisioned', { exact: true })).toBeVisible();

  const demo = botRow(page, 'demo-tracker');
  await expect(demo.getByText('MessageContent', { exact: true })).toBeVisible();

  const platform = botRow(page, 'platform-bot');
  await expect(platform.getByText('running', { exact: true })).toBeVisible();

  // Needs attention lists the unprovisioned bot with the commands to fix it, and the degraded hello.
  const attention = card(page, 'Needs attention');
  await expect(attention.getByText('Not provisioned', { exact: true })).toBeVisible();
  await expect(
    attention.locator('code.cmd', { hasText: 'control-plane provision stranger' }),
  ).toBeVisible();
  await expect(attention.getByText('Degraded', { exact: true }).first()).toBeVisible();

  // Copy commands says "Copied" when the clipboard accepts the text, or selects it when it does not.
  await attention
    .getByRole('button', { name: 'Copy the commands for stranger', exact: true })
    .click();
  await expect(
    attention.getByRole('button', { name: 'Copy the commands for stranger', exact: true }),
  ).toHaveText(/Copied|Select and copy it by hand/);
});

test('shows the last 24 hours strips and opens a bot from them', async ({ page }) => {
  await login(page);

  const strips = card(page, 'Last 24 hours');
  await expect(
    strips.getByText('Worst health status per 15 minutes, newest on the right', { exact: true }),
  ).toBeVisible();

  // One strip per bot: 24 h in 15 minute cells, labelled with the bot and the words for the window.
  const hello = strips.getByRole('img', { name: /^Hello health, last 24 hours: / });
  await expect(hello).toBeVisible();
  await expect(hello).toHaveAttribute('aria-label', /% ok/);
  await expect(hello.locator('.health-cell')).toHaveCount(96);

  await strips.getByRole('link', { name: 'Hello', exact: true }).click();
  await expect(page).toHaveURL(/\/bots\/hello$/);
  await expect(page.getByRole('heading', { name: 'Hello', exact: true })).toBeVisible();
});

test('edits global configuration and the bot applies it', async ({ page }) => {
  await login(page);
  await botRow(page, 'hello').getByRole('link', { name: 'Hello', exact: true }).click();
  await page.getByRole('link', { name: 'Configuration', exact: true }).click();
  await expect(
    page.getByText('no stored configuration yet · bot runs on schema defaults', { exact: true }),
  ).toBeVisible();

  const globalTab = page.getByRole('tabpanel', { name: 'Global', exact: true });
  await globalTab.getByLabel('Greeting', { exact: true }).fill('Howdy');
  // The save bar is sticky, so its Save button is always in view while the form is long.
  await expect(globalTab.getByText('1 field changed', { exact: true })).toBeVisible();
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

test('adds a per-server override and reads the history', async ({ page }) => {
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

test('restores an earlier revision after an in-page confirmation', async ({ page }) => {
  await login(page);
  await page.goto('/bots/hello/config');
  await page.getByRole('tab', { name: 'History', exact: true }).click();
  const history = page.getByRole('tabpanel', { name: 'History', exact: true });

  // The oldest revision is the Global save of v1, the one that set Greeting to Howdy.
  const oldest = history.getByRole('row').filter({ hasText: 'v1' });
  await oldest.getByRole('button', { name: 'Restore', exact: true }).click();
  const question = 'Restore v1?';
  await expect(history.getByRole('group', { name: question, exact: true })).toBeVisible();

  // Cancel closes the question and changes nothing.
  await history
    .getByRole('group', { name: question, exact: true })
    .getByRole('button', { name: 'Cancel', exact: true })
    .click();
  await expect(history.getByRole('group', { name: question, exact: true })).toBeHidden();

  await oldest.getByRole('button', { name: 'Restore', exact: true }).click();
  await confirmation(history, question, 'Restore').click();
  await expect(history.getByText(/^Restored as v\d+$/)).toBeVisible();

  await page.getByRole('tab', { name: 'Global', exact: true }).click();
  await expect(
    page
      .getByRole('tabpanel', { name: 'Global', exact: true })
      .getByLabel('Greeting', { exact: true }),
  ).toHaveValue('Howdy');
});

test("streams the bot's logs", async ({ page }) => {
  await login(page);
  await page.goto('/bots/hello/logs');
  await expect(page.getByRole('status').filter({ hasText: /^connected$/ })).toBeVisible();
  await expect(page.getByRole('log', { name: 'Bot logs', exact: true })).toContainText(
    'config applied',
  );
});

test('restarts, stops and starts a bot, each behind its own confirmation', async ({ page }) => {
  await login(page);
  const hello = botRow(page, 'hello');

  // Restart asks first; Cancel leaves the bot alone.
  const restartQuestion = 'Restart hello? It goes offline for a moment.';
  await hello.getByRole('button', { name: 'Restart hello', exact: true }).click();
  await expect(hello.getByRole('group', { name: restartQuestion, exact: true })).toBeVisible();
  await hello
    .getByRole('group', { name: restartQuestion, exact: true })
    .getByRole('button', { name: 'Cancel', exact: true })
    .click();
  await expect(hello.getByRole('group', { name: restartQuestion, exact: true })).toBeHidden();

  await hello.getByRole('button', { name: 'Restart hello', exact: true }).click();
  await confirmation(hello, restartQuestion, 'Restart').click();
  await expect(hello.getByText('running', { exact: true })).toBeVisible();

  // Stop asks too, and its confirm button is the danger one.
  const stopQuestion = 'Stop hello? It goes offline until it is started again.';
  await hello.getByRole('button', { name: 'Stop hello', exact: true }).click();
  await confirmation(hello, stopQuestion, 'Stop').click();
  await expect(hello.getByText('stopped', { exact: true })).toBeVisible();

  // Start has no confirmation.
  await hello.getByRole('button', { name: 'Start hello', exact: true }).click();
  await expect(hello.getByText('running', { exact: true })).toBeVisible();

  // The row read "running" before the restart too, so prove each action reached the control
  // plane: its event log on the detail page records all three.
  await hello.getByRole('link', { name: 'Hello', exact: true }).click();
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
  // Only the first group starts open. Open the two groups that hold the fields this test uses.
  await globalTab.getByRole('button', { name: /^Appearance\b/ }).click();
  await globalTab.getByRole('button', { name: /^Behaviour\b/ }).click();
  await expect(globalTab.getByLabel('Embed color', { exact: true })).toBeVisible();

  await globalTab.getByLabel('Mode', { exact: true }).selectOption('loud');
  await globalTab.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(globalTab.getByText('Saved as v1', { exact: true })).toBeVisible();
  await expect(
    globalTab.getByText('Restart required for some of the saved changes.', { exact: true }),
  ).toBeVisible();

  // The hint's Restart confirms in place, like every other restart.
  const question = 'Restart demo-tracker? It goes offline for a moment.';
  await globalTab.getByRole('button', { name: 'Restart demo-tracker', exact: true }).click();
  await confirmation(globalTab, question, 'Restart').click();
  await expect(
    globalTab.getByText('Restart required for some of the saved changes.', { exact: true }),
  ).toBeHidden();
});

test('uploads an audio clip into an audio field and sees its duration', async ({ page }) => {
  await login(page);
  await page.goto('/bots/demo-tracker/config');

  const globalTab = page.getByRole('tabpanel', { name: 'Global', exact: true });
  await globalTab.getByRole('button', { name: /^Sound\b/ }).click();
  const upload = globalTab.getByRole('button', {
    name: 'Upload audio for Intro audio',
    exact: true,
  });
  await expect(upload).toBeEnabled();

  // An Ogg Opus sample from the control plane's fixtures. Without ffmpeg on PATH the dev stack's
  // transcoder passes Opus through; with it, ffmpeg converts it. Either way the answer carries the duration.
  const clip = fileURLToPath(
    new URL('../../control-plane/src/media/fixtures/sine-1s-opus.ogg', import.meta.url),
  );
  await globalTab.getByLabel('Audio file for Intro audio', { exact: true }).setInputFiles(clip);

  // The URL fills in and the duration follows the answer, about one second. No preview is fetched
  // until the operator asks for one, so the duration comes from the upload's answer alone.
  await expect(globalTab.getByLabel('Intro audio', { exact: true })).toHaveValue(
    /\/media\/[0-9a-f]{64}\.ogg$/,
  );
  await expect(globalTab.getByText(/^Duration: 0:0[12]$/)).toBeVisible();
  // Nothing is saved: the clip stays a draft, so the stored configuration is not changed.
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

  // The control plane rejects a bad URI. The save bar says so, and the message sits under the field.
  await dashboardUrl.fill('not a url');
  await globalTab.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(
    globalTab.getByText('Not saved: 1 field needs attention.', { exact: true }),
  ).toBeVisible();
  await expect(globalTab.getByRole('alert').filter({ hasText: 'uri' })).toBeVisible();
});

test('sends the configuration again after a failed push', async ({ page }) => {
  await login(page);

  // Stop hello, then save a change. The push cannot reach a stopped container, so the bot is left on its
  // old version and the Overview asks for a resend.
  const stopQuestion = 'Stop hello? It goes offline until it is started again.';
  const hello = botRow(page, 'hello');
  await hello.getByRole('button', { name: 'Stop hello', exact: true }).click();
  await confirmation(hello, stopQuestion, 'Stop').click();
  await expect(hello.getByText('stopped', { exact: true })).toBeVisible();

  await page.goto('/bots/hello/config');
  const globalTab = page.getByRole('tabpanel', { name: 'Global', exact: true });
  await globalTab.getByLabel('Greeting', { exact: true }).fill('Hola');
  await globalTab.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(globalTab.getByText(/^Saved as v\d+$/)).toBeVisible();

  await page.goto('/');
  const attention = card(page, 'Needs attention');
  await expect(attention.getByText('Config not applied', { exact: true })).toBeVisible();
  await expect(attention.getByText(/was refused: bot container not running\.$/)).toBeVisible();

  // Start the bot again, then send the stored configuration. The row clears once the bot acknowledges it.
  await botRow(page, 'hello').getByRole('button', { name: 'Start hello', exact: true }).click();
  await expect(botRow(page, 'hello').getByText('running', { exact: true })).toBeVisible();

  await attention.getByRole('button', { name: 'Send again to hello', exact: true }).click();
  await expect(attention.getByText('Config not applied', { exact: true })).toBeHidden();

  await page.goto('/bots/hello/config');
  await expect(page.getByText(/^stored v(\d+) · bot runs v\1$/)).toBeVisible();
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
  await page.getByRole('button', { name: 'Sign out', exact: true }).click();
  await expect(page.getByRole('link', { name: 'Log in with Discord', exact: true })).toBeVisible();
});
