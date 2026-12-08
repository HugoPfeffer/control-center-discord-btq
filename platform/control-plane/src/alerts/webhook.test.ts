import { describe, expect, it, vi } from 'vitest';
import { memoryLogger } from '../logger.js';
import { Alerter } from './webhook.js';

describe('Alerter', () => {
  it('posts to the webhook, rate limits per bot and kind, and never limits test alerts', async () => {
    let clock = 0;
    const fetchImpl = vi.fn(() => Promise.resolve(new Response(null, { status: 204 })));
    const alerter = new Alerter({
      webhookUrl: 'https://discord.test/webhook',
      logger: memoryLogger().logger,
      fetchImpl: fetchImpl,
      now: () => clock,
    });
    expect(await alerter.send({ kind: 'container.died', botId: 'a', title: 'x' })).toBe(true);
    expect(await alerter.send({ kind: 'container.died', botId: 'a', title: 'x' })).toBe(false);
    expect(await alerter.send({ kind: 'container.died', botId: 'b', title: 'x' })).toBe(true);
    expect(await alerter.send({ kind: 'crash_loop', botId: 'a', title: 'x' })).toBe(true);
    clock = 16 * 60_000;
    expect(await alerter.send({ kind: 'container.died', botId: 'a', title: 'x' })).toBe(true);
    expect(await alerter.send({ kind: 'test', botId: null, title: 't' })).toBe(true);
    expect(await alerter.send({ kind: 'test', botId: null, title: 't' })).toBe(true);
    expect(fetchImpl).toHaveBeenCalledTimes(6);
    const [, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(JSON.parse(init.body as string) as { content: string }).toMatchObject({
      content: expect.stringContaining('`a`') as string,
    });
  });

  it('sends attachments as multipart and survives webhook failures', async () => {
    const fetchImpl = vi.fn(() => Promise.reject(new Error('down')));
    const alerter = new Alerter({
      webhookUrl: 'https://x',
      logger: memoryLogger().logger,
      fetchImpl: fetchImpl,
    });
    expect(
      await alerter.send({
        kind: 'crash_loop',
        botId: 'a',
        title: 'x',
        attachment: { name: 'l.txt', content: 'hi' },
      }),
    ).toBe(false);
    const [, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(init.body).toBeInstanceOf(FormData);
  });

  it('logs and drops when no webhook is configured', async () => {
    const { logger, lines } = memoryLogger();
    const alerter = new Alerter({ webhookUrl: null, logger });
    expect(await alerter.send({ kind: 'test', botId: null, title: 'x' })).toBe(false);
    expect(lines.some((l) => l['msg'] === 'alert (no webhook configured)')).toBe(true);
  });
});
