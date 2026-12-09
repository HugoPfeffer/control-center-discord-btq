import { describe, expect, it, vi } from 'vitest';
import { GLOBAL_GUILD } from '../db/types.js';
import { GUILD, harness, helloManifest } from '../test-helpers.js';
import { ConfigError } from './service.js';

describe('ConfigService', () => {
  it('serves defaults with version 0 before any write and no stale flag', async () => {
    const h = await harness();
    const view = await h.config.view('hello');
    expect(view.version).toBe(0);
    expect(view.global).toEqual({ greeting: 'Hello', mode: 'quiet' });
    expect(view.delivery.stale).toBe(false);
    expect((await h.config.effectivePayload('hello')).version).toBe(1);
  });

  it('writes a revision, pushes the full effective payload and records delivery', async () => {
    const h = await harness();
    const version = await h.config.putGlobal('hello', { mode: 'loud' }, 'user1');
    expect(version).toBe(1);
    await h.config.settled('hello');
    expect(h.bot.pushes).toHaveLength(1);
    expect(h.bot.pushes[0]).toEqual({
      version: 1,
      global: { mode: 'loud', greeting: 'Hello' },
      guilds: {},
    });
    const view = await h.config.view('hello');
    expect(view.delivery.appliedVersion).toBe(1);
    expect(view.delivery.stale).toBe(false);
    const kinds = (await h.store.listEvents('hello', 10)).map((e) => e.kind);
    expect(kinds).toContain('config.saved');
    expect(kinds).toContain('config.applied');
  });

  it('layers guild overrides, removes them, and restores old revisions', async () => {
    const h = await harness();
    await h.config.putGlobal('hello', { mode: 'loud' }, 'u');
    await h.config.putGuild('hello', GUILD, { greeting: 'Oi' }, 'u');
    await h.config.settled('hello');
    let payload = await h.config.effectivePayload('hello');
    expect(payload).toEqual({
      version: 2,
      global: { mode: 'loud', greeting: 'Hello' },
      guilds: { [GUILD]: { greeting: 'Oi' } },
    });

    await h.config.deleteGuild('hello', GUILD, 'u');
    payload = await h.config.effectivePayload('hello');
    expect(payload.version).toBe(3);
    expect(payload.guilds).toEqual({});

    const restored = await h.config.restore('hello', 2, 'u');
    expect(restored).toBe(4);
    payload = await h.config.effectivePayload('hello');
    expect(payload.guilds).toEqual({ [GUILD]: { greeting: 'Oi' } });
    const revisions = await h.config.revisions('hello');
    expect(revisions.map((r) => [r.version, r.guildId])).toEqual([
      [4, GUILD],
      [3, GUILD],
      [2, GUILD],
      [1, GLOBAL_GUILD],
    ]);
  });

  it('rejects invalid documents and unknown bots with typed errors', async () => {
    const h = await harness();
    await expect(h.config.putGlobal('hello', { mode: 'medium' }, 'u')).rejects.toMatchObject({
      status: 400,
    });
    await expect(h.config.putGuild('hello', 'abc', { greeting: 'x' }, 'u')).rejects.toMatchObject({
      status: 400,
    });
    await expect(h.config.putGuild('hello', GUILD, { mode: 'loud' }, 'u')).rejects.toMatchObject({
      status: 400,
    });
    await expect(h.config.view('nope')).rejects.toBeInstanceOf(ConfigError);
    await expect(h.config.restore('hello', 99, 'u')).rejects.toMatchObject({ status: 404 });
  });

  it('leaves out of the payload what the current manifest no longer declares', async () => {
    const h = await harness();
    await h.config.putGlobal('hello', { mode: 'loud', greeting: 'Hi' }, 'u');
    await h.config.putGuild('hello', GUILD, { greeting: 'Oi' }, 'u');
    await h.config.settled('hello');

    // A later release drops `mode` and makes `greeting` global-only.
    const manifest = helloManifest();
    manifest['configSchema'] = {
      type: 'object',
      additionalProperties: false,
      properties: { greeting: { 'x-scope': 'global', type: 'string', default: 'Hello' } },
    };
    await h.store.updateBot('hello', { manifest });

    expect(await h.config.effectivePayload('hello')).toEqual({
      version: 2,
      global: { greeting: 'Hi' },
      guilds: { [GUILD]: {} },
    });
    // The dashboard edits what the payload shows, so the next save is valid again.
    const view = await h.config.view('hello');
    expect(view.global).toEqual({ greeting: 'Hi' });
    expect(await h.config.putGlobal('hello', view.global, 'u')).toBe(3);
  });

  it('refuses writes until the manifest has been seen', async () => {
    const h = await harness({ manifestStored: false });
    h.bot.reachable = false;
    await h.store.updateBot('hello', { manifest: null });
    await expect(h.config.putGlobal('hello', {}, 'u')).rejects.toMatchObject({ status: 409 });
  });

  it('marks delivery stale and alerts when the bot is unreachable after retries', async () => {
    const h = await harness();
    h.bot.reachable = false;
    await h.config.putGlobal('hello', { mode: 'loud' }, 'u');
    await h.config.settled('hello');
    const view = await h.config.view('hello');
    expect(view.delivery.stale).toBe(true);
    expect(view.delivery.pushedVersion).toBe(1);
    expect(view.delivery.lastError).toMatch(/unreachable/);
    expect(h.alerter.sent.map((a) => a.kind)).toContain('config.failed');
    expect(h.bot.requests.filter((r) => r.includes('/v1/config'))).toHaveLength(3);
  });

  it('does not retry a 422 and records the reason', async () => {
    const h = await harness();
    h.bot.rejectPush = true;
    await h.config.putGlobal('hello', { mode: 'loud' }, 'u');
    await h.config.settled('hello');
    expect(h.bot.requests.filter((r) => r.includes('/v1/config'))).toHaveLength(1);
    expect((await h.config.view('hello')).delivery.lastError).toMatch(/rejected version 1/);
  });

  it('coalesces concurrent pushes into the in-flight one plus a single follow-up', async () => {
    const h = await harness();
    await h.config.putGlobal('hello', { mode: 'loud' }, 'u');
    await h.config.settled('hello');
    const before = h.bot.pushes.length;
    await Promise.all([1, 2, 3, 4, 5].map(() => h.config.push('hello')));
    expect(h.bot.pushes.length - before).toBe(2);
  });

  it('still runs the follow-up push, and accepts new pushes, after an in-flight push rejects', async () => {
    const h = await harness();
    await h.config.putGlobal('hello', { mode: 'loud' }, 'u');
    await h.config.settled('hello');
    const target = h.config as unknown as { doPush: (botId: string) => Promise<void> };
    const real = target.doPush.bind(h.config);
    const spy = vi
      .spyOn(target, 'doPush')
      .mockImplementationOnce(() => Promise.reject(new Error('store down')));
    spy.mockImplementation(real);
    const before = h.bot.pushes.length;
    const first = h.config.push('hello');
    const follow = h.config.push('hello');
    // A failed push is logged, never surfaced as a rejection that nobody awaits.
    await expect(first).resolves.toBeUndefined();
    await follow;
    expect(h.bot.pushes.length - before).toBe(1);
    await h.config.push('hello');
    await h.config.settled('hello');
    expect(h.bot.pushes.length - before).toBe(2);
    spy.mockRestore();
  });

  it('resolves, and logs, when the store fails during a push, so fire-and-forget callers cannot crash the process', async () => {
    const h = await harness();
    // getBot is the first store call of a push, outside the retry loop.
    vi.spyOn(h.store, 'getBot').mockRejectedValueOnce(
      new Error('Connection terminated unexpectedly'),
    );
    await expect(h.config.push('hello')).resolves.toBeUndefined();
    expect(h.logs.filter((line) => line['msg'] === 'config push aborted')).toHaveLength(1);
    // The next push works again.
    await h.config.push('hello');
    expect(h.bot.pushes.length).toBeGreaterThan(0);
  });

  it('records a delivery error when the container is not running', async () => {
    const h = await harness();
    h.docker.emit({ action: 'die', containerId: 'ctr-hello', exitCode: 1 });
    await h.supervisor.refresh();
    await h.config.putGlobal('hello', { mode: 'loud' }, 'u');
    await h.config.settled('hello');
    expect((await h.config.view('hello')).delivery.lastError).toMatch(/not running/);
  });

  it('records config.failed when the container is not running, so the outcome is an event', async () => {
    const h = await harness();
    h.docker.emit({ action: 'die', containerId: 'ctr-hello', exitCode: 1 });
    await h.supervisor.refresh();
    await h.config.putGlobal('hello', { mode: 'loud' }, 'u');
    await h.config.settled('hello');
    const events = await h.store.listEvents('hello', 10);
    expect(events.find((e) => e.kind === 'config.failed')?.payload).toEqual({
      version: 1,
      error: 'bot container not running',
    });
    expect(h.alerter.sent.map((a) => a.kind)).not.toContain('config.failed');
  });
});
