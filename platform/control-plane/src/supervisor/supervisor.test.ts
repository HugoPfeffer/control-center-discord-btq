import { describe, expect, it, vi } from 'vitest';
import { harness, helloManifest, type Harness } from '../test-helpers.js';
import { HealthPoller } from './health-poller.js';

/** The manifest of a later release of the fixture bot: a new version and a new config field. */
function nextManifest(): Record<string, unknown> {
  const manifest = helloManifest();
  const schema = manifest['configSchema'] as { properties: Record<string, unknown> };
  schema.properties['farewell'] = { 'x-scope': 'guild', type: 'string', default: 'Bye' };
  return { ...manifest, version: '0.2.0' };
}

const manifestReads = (h: Harness) =>
  h.bot.requests.filter((request) => request === 'GET /v1/manifest').length;

/** What `docker compose up -d` does on a deploy: a new container from a new image. */
function redeploy(h: Harness): void {
  const old = h.docker.containers.get('ctr-hello');
  if (!old) throw new Error('fixture container missing');
  h.docker.containers.delete(old.id);
  h.docker.containers.set('ctr-hello-next', {
    ...old,
    id: 'ctr-hello-next',
    image: 'ghcr.io/x/hello:next',
    startedAt: new Date(),
  });
}

describe('Supervisor', () => {
  it('discovers labelled containers, marks provisioned bots running and fetches the manifest', async () => {
    const h = await harness({ manifestStored: false });
    const rt = h.supervisor.get('hello');
    expect(rt?.container?.state).toBe('running');
    expect(rt?.row?.state).toBe('running');
    expect((await h.store.getBot('hello'))?.manifest).not.toBeNull();
    expect((await h.store.getBot('hello'))?.name).toBe('Hello');
  });

  it('reads the manifest once per container start, not on every refresh', async () => {
    const h = await harness();
    expect(manifestReads(h)).toBe(1);
    await h.supervisor.refresh();
    await h.supervisor.refresh();
    expect(manifestReads(h)).toBe(1);
  });

  it('re-reads the manifest when a deploy replaces the container', async () => {
    const h = await harness();
    h.bot.manifest = nextManifest();
    // The old container is still the one running: its manifest cannot have changed.
    await h.supervisor.refresh();
    expect((await h.store.getBot('hello'))?.version).toBe('0.1.0');

    redeploy(h);
    await h.supervisor.refresh();
    expect((await h.store.getBot('hello'))?.version).toBe('0.2.0');
    expect(h.supervisor.get('hello')?.row?.version).toBe('0.2.0');
    // The dashboard's form and the control plane's validation follow the new schema.
    const view = await h.config.view('hello');
    expect(view.schema).toMatchObject({ properties: { farewell: { default: 'Bye' } } });
    expect(view.global).toMatchObject({ farewell: 'Bye' });
    expect(await h.config.putGlobal('hello', { farewell: 'Tchau' }, 'test')).toBe(1);
  });

  it('re-reads the manifest when the same container restarts', async () => {
    const h = await harness();
    h.bot.manifest = nextManifest();
    h.docker.emit({
      action: 'start',
      containerId: 'ctr-hello',
      time: new Date(Date.now() + 60_000),
    });
    await h.supervisor.refresh();
    expect((await h.store.getBot('hello'))?.version).toBe('0.2.0');
  });

  it('keeps the stored manifest when the new one cannot be read yet, and the health poll catches up', async () => {
    const h = await harness();
    h.bot.manifest = nextManifest();
    redeploy(h);
    // The new container is up but its protocol server is not listening yet.
    h.bot.reachable = false;
    await h.supervisor.refresh();
    expect((await h.store.getBot('hello'))?.version).toBe('0.1.0');

    h.bot.reachable = true;
    const poller = new HealthPoller({
      store: h.store,
      supervisor: h.supervisor,
      alerter: h.alerter,
      logger: (await import('../logger.js')).memoryLogger().logger,
    });
    await poller.tick();
    expect((await h.store.getBot('hello'))?.version).toBe('0.2.0');
    const reads = manifestReads(h);
    await poller.tick();
    expect(manifestReads(h)).toBe(reads);
  });

  it("asks a container serving another bot's manifest once, not on every refresh", async () => {
    const h = await harness();
    h.bot.manifest = { ...nextManifest(), id: 'impostor' };
    redeploy(h);
    await h.supervisor.refresh();
    const reads = manifestReads(h);
    await h.supervisor.refresh();
    await h.supervisor.refresh();
    expect(manifestReads(h)).toBe(reads);
    expect((await h.store.getBot('hello'))?.version).toBe('0.1.0');
    expect(
      h.logs.filter((line) => line['msg'] === 'manifest id does not match container label'),
    ).toHaveLength(1);
  });

  it('shows the new manifest on a row that was listed before the health poll stored it', async () => {
    const h = await harness();
    h.bot.manifest = nextManifest();
    redeploy(h);
    // The refresh reads its rows, and only then the poll's write lands.
    const listBots = h.store.listBots.bind(h.store);
    const poller = new HealthPoller({
      store: h.store,
      supervisor: h.supervisor,
      alerter: h.alerter,
      logger: (await import('../logger.js')).memoryLogger().logger,
    });
    h.bot.reachable = false;
    await h.supervisor.refresh();
    h.bot.reachable = true;
    vi.spyOn(h.store, 'listBots').mockImplementationOnce(async () => {
      const rows = await listBots();
      await poller.tick();
      return rows;
    });
    await h.supervisor.refresh();
    expect(h.supervisor.get('hello')?.row?.version).toBe('0.2.0');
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

  it('a start from Compose after a dashboard stop makes the row running again, so later crashes alert', async () => {
    let t = 1_000_000;
    const h = await harness({ now: () => t });
    await h.supervisor.stop('hello', 'user1');
    expect((await h.store.getBot('hello'))?.desiredState).toBe('stopped');
    // The deliberate window of the stop has passed, then `docker compose up -d` starts the bot again.
    t += 60_000;
    h.docker.emit({ action: 'start', containerId: 'ctr-hello' });
    await h.supervisor.onEvent({
      action: 'start',
      containerId: 'ctr-hello',
      botId: 'hello',
      exitCode: null,
      time: new Date(),
    });
    expect((await h.store.getBot('hello'))?.desiredState).toBe('running');
    expect(h.supervisor.get('hello')?.row?.desiredState).toBe('running');
    expect((await h.store.listEvents('hello', 10)).map((e) => e.kind)).toContain(
      'bot.started_externally',
    );

    const die = { action: 'die', containerId: 'ctr-hello', botId: 'hello', exitCode: 1 } as const;
    await h.supervisor.onEvent({ ...die, time: new Date() });
    expect(h.alerter.sent[0]).toMatchObject({ kind: 'container.died', botId: 'hello' });
    await h.supervisor.onEvent({ ...die, time: new Date() });
    await h.supervisor.onEvent({ ...die, time: new Date() });
    expect(h.alerter.sent.map((a) => a.kind)).toContain('crash_loop');
  });

  it('a deploy that recreates the control plane too adopts the bot on discovery, so later crashes alert', async () => {
    let t = 1_000_000;
    const h = await harness({ now: () => t });
    await h.supervisor.stop('hello', 'user1');
    t += 60_000;
    // The old control plane missed the start: only the new container exists and discovery runs.
    redeploy(h);
    const next = h.docker.containers.get('ctr-hello-next');
    if (!next) throw new Error('fixture container missing');
    h.docker.containers.set('ctr-hello-next', { ...next, state: 'running' });
    await h.supervisor.refresh();
    expect((await h.store.getBot('hello'))?.desiredState).toBe('running');
    expect(h.supervisor.get('hello')?.row?.desiredState).toBe('running');
    expect((await h.store.listEvents('hello', 10)).map((e) => e.kind)).toContain(
      'bot.started_externally',
    );

    const die = {
      action: 'die',
      containerId: 'ctr-hello-next',
      botId: 'hello',
      exitCode: 1,
    } as const;
    await h.supervisor.onEvent({ ...die, time: new Date() });
    expect(h.alerter.sent[0]).toMatchObject({ kind: 'container.died', botId: 'hello' });
  });

  it('a die handled while a Compose start is being recorded is not deliberate', async () => {
    let t = 1_000_000;
    const h = await harness({ now: () => t });
    await h.supervisor.stop('hello', 'user1');
    t += 60_000;
    const ev = { containerId: 'ctr-hello', botId: 'hello', exitCode: null, time: new Date() };
    await Promise.all([
      h.supervisor.onEvent({ ...ev, action: 'start' }),
      h.supervisor.onEvent({ ...ev, action: 'die', exitCode: 1 }),
    ]);
    expect(h.alerter.sent.map((a) => a.kind)).toContain('container.died');
  });

  it('a start while a stop is still in its deliberate window leaves the stopped row alone', async () => {
    let t = 1_000_000;
    const h = await harness({ now: () => t });
    await h.supervisor.stop('hello', 'user1');
    t += 5_000;
    await h.supervisor.onEvent({
      action: 'start',
      containerId: 'ctr-hello',
      botId: 'hello',
      exitCode: null,
      time: new Date(),
    });
    expect((await h.store.getBot('hello'))?.desiredState).toBe('stopped');
  });

  it('a die that Docker reports after a kill (stop, recreate, down) is not a crash', async () => {
    let t = 1_000_000;
    const h = await harness({ now: () => t });
    const ev = (action: string, exitCode: number | null = null) => ({
      action,
      containerId: 'ctr-hello',
      botId: 'hello',
      exitCode,
      time: new Date(),
    });
    // docker stop, or the old container of a compose recreate: kill, die, stop, destroy.
    await h.supervisor.onEvent(ev('kill'));
    await h.supervisor.onEvent(ev('die', 0));
    await h.supervisor.onEvent(ev('stop'));
    await h.supervisor.onEvent(ev('destroy'));
    expect(h.alerter.sent).toHaveLength(0);
    const deaths = (await h.store.listEvents('hello', 10)).filter(
      (e) => e.kind === 'container.die',
    );
    expect(deaths).toHaveLength(1);
    expect(deaths[0]?.payload).toMatchObject({ deliberate: true });

    // A crash of the next container, minutes later, still alerts.
    await h.supervisor.onEvent(ev('kill'));
    t += 5 * 60_000;
    await h.supervisor.onEvent(ev('die', 1));
    expect(h.alerter.sent[0]).toMatchObject({ kind: 'container.died' });
  });

  it('a die without a kill is still a crash, even right after a kill of another container', async () => {
    const t = 1_000_000;
    const h = await harness({ now: () => t });
    await h.supervisor.onEvent({
      action: 'kill',
      containerId: 'ctr-other',
      botId: 'hello',
      exitCode: null,
      time: new Date(),
    });
    await h.supervisor.onEvent({
      action: 'die',
      containerId: 'ctr-hello',
      botId: 'hello',
      exitCode: 1,
      time: new Date(),
    });
    expect(h.alerter.sent[0]).toMatchObject({ kind: 'container.died' });
  });
});
