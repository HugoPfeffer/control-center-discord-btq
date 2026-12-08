import { describe, expect, it, vi } from 'vitest';
import { harness } from '../test-helpers.js';

describe('Supervisor', () => {
  it('discovers labelled containers, marks provisioned bots running and fetches the manifest', async () => {
    const h = await harness({ manifestStored: false });
    const rt = h.supervisor.get('hello');
    expect(rt?.container?.state).toBe('running');
    expect(rt?.row?.state).toBe('running');
    expect((await h.store.getBot('hello'))?.manifest).not.toBeNull();
    expect((await h.store.getBot('hello'))?.name).toBe('Hello');
  });

  it('reports unprovisioned containers and unknown rows', async () => {
    const h = await harness();
    h.docker.add('stranger');
    await h.store.insertBot({ id: 'ghost', name: 'ghost', protocolToken: 'x'.repeat(32) });
    await h.supervisor.refresh();
    expect(h.supervisor.get('stranger')).toMatchObject({ row: null });
    expect(h.supervisor.get('ghost')?.row?.state).toBe('unknown');
    expect(h.supervisor.list().map((r) => r.id)).toEqual(['ghost', 'hello', 'stranger']);
  });

  it('keeps every bot visible during discovery and orders overlapping refreshes', async () => {
    const h = await harness();
    h.docker.add('second');
    await h.supervisor.refresh();
    const entered = Promise.withResolvers<undefined>();
    const release = Promise.withResolvers<undefined>();
    const update = h.store.updateBot.bind(h.store);
    vi.spyOn(h.store, 'updateBot').mockImplementationOnce(async (id, patch) => {
      entered.resolve(undefined);
      await release.promise;
      await update(id, patch);
    });
    const list = vi.spyOn(h.docker, 'listBotContainers');
    const first = h.supervisor.refresh();
    await entered.promise;
    const second = h.supervisor.refresh();
    try {
      expect(h.supervisor.get('second')?.container?.state).toBe('running');
      expect(list).toHaveBeenCalledTimes(1);
    } finally {
      release.resolve(undefined);
      await Promise.all([first, second]);
    }
    expect(list).toHaveBeenCalledTimes(2);
  });

  it('stop asks the bot to shut down first, records the event and keeps it stopped', async () => {
    const h = await harness();
    await h.supervisor.stop('hello', 'user1');
    expect(h.bot.requests).toContain('POST /v1/shutdown');
    expect(h.docker.calls).toContain('stop:ctr-hello');
    const row = await h.store.getBot('hello');
    expect(row?.desiredState).toBe('stopped');
    expect(row?.state).toBe('stopped');
    await h.supervisor.onEvent({
      action: 'die',
      containerId: 'ctr-hello',
      botId: 'hello',
      exitCode: 0,
      time: new Date(),
    });
    const kinds = (await h.store.listEvents('hello', 10)).map((e) => e.kind);
    expect(kinds).toContain('bot.stop');
    expect(kinds).toContain('container.die');
    expect(h.alerter.sent).toHaveLength(0); // a deliberate stop is not a crash
    await h.supervisor.start('hello', 'user1');
    expect((await h.store.getBot('hello'))?.state).toBe('running');
  });

  it('alerts with logs on an unexpected die and stops the bot on a crash loop', async () => {
    const h = await harness();
    h.docker.logLines.set('ctr-hello', [{ stream: 'stdout', line: '{"msg":"boom"}' }]);
    h.docker.emit({ action: 'die', containerId: 'ctr-hello', exitCode: 1 });
    await new Promise((r) => setTimeout(r, 5));
    await h.supervisor.onEvent({
      action: 'die',
      containerId: 'ctr-hello',
      botId: 'hello',
      exitCode: 1,
      time: new Date(),
    });
    expect(h.alerter.sent[0]).toMatchObject({ kind: 'container.died', botId: 'hello' });
    expect(h.alerter.sent[0]?.attachment?.content).toContain('boom');

    await h.supervisor.onEvent({
      action: 'die',
      containerId: 'ctr-hello',
      botId: 'hello',
      exitCode: 1,
      time: new Date(),
    });
    await h.supervisor.onEvent({
      action: 'die',
      containerId: 'ctr-hello',
      botId: 'hello',
      exitCode: 1,
      time: new Date(),
    });
    expect(h.alerter.sent.map((a) => a.kind)).toContain('crash_loop');
    expect((await h.store.getBot('hello'))?.state).toBe('crash_looping');
    expect(h.docker.calls.filter((c) => c === 'stop:ctr-hello').length).toBeGreaterThan(0);
  });

  it('restart is not counted as a crash', async () => {
    const h = await harness();
    await h.supervisor.restart('hello', 'u');
    await h.supervisor.restart('hello', 'u');
    await h.supervisor.restart('hello', 'u');
    expect(h.alerter.sent).toHaveLength(0);
    expect((await h.store.getBot('hello'))?.state).toBe('running');
  });

  it('refuses actions on unknown or unprovisioned bots', async () => {
    const h = await harness();
    h.docker.add('stranger');
    await h.supervisor.refresh();
    await expect(h.supervisor.start('nope', 'u')).rejects.toMatchObject({ status: 404 });
    await expect(h.supervisor.start('stranger', 'u')).rejects.toMatchObject({ status: 409 });
  });
});
