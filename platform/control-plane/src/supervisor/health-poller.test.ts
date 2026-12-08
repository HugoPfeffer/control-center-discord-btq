import { describe, expect, it } from 'vitest';
import { harness } from '../test-helpers.js';
import { HealthPoller } from './health-poller.js';

describe('HealthPoller', () => {
  it('records health rows and clears crash_looping on ok', async () => {
    const h = await harness();
    await h.store.updateBot('hello', { state: 'crash_looping' });
    const rt = h.supervisor.get('hello');
    if (rt?.row) rt.row.state = 'crash_looping';
    const poller = new HealthPoller({
      store: h.store,
      supervisor: h.supervisor,
      alerter: h.alerter,
      logger: (await import('../logger.js')).memoryLogger().logger,
    });
    await poller.tick();
    const latest = await h.store.latestHealth('hello');
    expect(latest?.status).toBe('ok');
    expect((await h.store.getBot('hello'))?.state).toBe('running');
  });

  it('alerts once after the bot has been degraded for five minutes', async () => {
    let clock = 1_000_000;
    const h = await harness({ now: () => clock });
    const { memoryLogger } = await import('../logger.js');
    const poller = new HealthPoller({
      store: h.store,
      supervisor: h.supervisor,
      alerter: h.alerter,
      logger: memoryLogger().logger,
      now: () => clock,
    });
    h.bot.health['status'] = 'degraded';
    h.bot.health['checks'] = { database: 'fail' };
    await poller.tick();
    clock += 4 * 60_000;
    await poller.tick();
    expect(h.alerter.sent).toHaveLength(0);
    clock += 2 * 60_000;
    await poller.tick();
    await poller.tick();
    expect(h.alerter.sent.filter((a) => a.kind === 'health.degraded')).toHaveLength(1);
    expect(h.alerter.sent[0]?.lines?.[0]).toContain('database');
  });

  it('records unreachable when the bot does not answer', async () => {
    const h = await harness();
    const { memoryLogger } = await import('../logger.js');
    const poller = new HealthPoller({
      store: h.store,
      supervisor: h.supervisor,
      alerter: h.alerter,
      logger: memoryLogger().logger,
    });
    h.bot.reachable = false;
    await poller.tick();
    expect((await h.store.latestHealth('hello'))?.status).toBe('unreachable');
  });
});
