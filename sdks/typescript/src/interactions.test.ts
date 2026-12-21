import { MessageFlags, type Interaction } from 'discord.js';
import { describe, expect, it, vi } from 'vitest';
import type { BotContext, CommandHandler } from './bot.js';
import { captureLogger, sampleManifest } from './fixtures.test-helper.js';
import { ConfigStore } from './config.js';
import { dispatchCommand, type DispatchDeps } from './interactions.js';
import { createMediaFetcher } from './media.js';
import { createLogger, type Logger } from './logger.js';

const TOKEN = 'interaction-token-SECRET-0123456789'; // trufflehog:ignore
const OPTION_PAYLOAD = 'option-payload-SECRET-value'; // trufflehog:ignore

interface FakeInteraction {
  id: string;
  token: string;
  guildId: string | null;
  user: { id: string };
  commandName: string;
  options: { data: { name: string; value: string }[] };
  isChatInputCommand: () => boolean;
  deferred: boolean;
  replied: boolean;
  reply: ReturnType<typeof vi.fn<(payload: unknown) => Promise<void>>>;
  followUp: ReturnType<typeof vi.fn<(payload: unknown) => Promise<void>>>;
}

/** Builds a fake interaction. Callers cast the result once through asInteraction. */
function fakeInteraction(overrides: Partial<FakeInteraction> = {}): FakeInteraction {
  return {
    id: 'interaction-1',
    token: TOKEN,
    guildId: 'guild-1',
    user: { id: 'user-1' },
    commandName: 'hello',
    options: { data: [{ name: 'word', value: OPTION_PAYLOAD }] },
    isChatInputCommand: () => true,
    deferred: false,
    replied: false,
    reply: vi.fn((_payload: unknown) => Promise.resolve()),
    followUp: vi.fn((_payload: unknown) => Promise.resolve()),
    ...overrides,
  };
}

function asInteraction(fake: FakeInteraction): Interaction {
  return fake as unknown as Interaction;
}

function setup(
  handlers: Record<string, CommandHandler<Record<string, unknown>>> | undefined,
  options: { stopping?: boolean } = {},
): {
  deps: DispatchDeps<Record<string, unknown>>;
  lines: Record<string, unknown>[];
  logger: Logger;
} {
  const { lines, write } = captureLogger();
  const logger = createLogger({ botId: 'interactions-test', level: 'debug', write });
  const manifest = sampleManifest();
  const ctx: BotContext<Record<string, unknown>> = {
    botId: 'interactions-test',
    logger,
    config: new ConfigStore<Record<string, unknown>>(manifest.configSchema),
    sql: null,
    manifest,
    media: createMediaFetcher({ platformUrl: 'http://127.0.0.1:1' }),
  };
  const stopping = options.stopping ?? false;
  return {
    deps: { handlers, ctx, logger, stopping: () => stopping },
    lines,
    logger,
  };
}

describe('dispatchCommand', () => {
  it('ignores interactions that are not chat-input commands', async () => {
    const handler = vi.fn(() => Promise.resolve());
    const { deps } = setup({ hello: handler });
    const button = fakeInteraction({ isChatInputCommand: () => false });
    await dispatchCommand(asInteraction(button), deps);
    expect(handler).not.toHaveBeenCalled();
    expect(button.reply).not.toHaveBeenCalled();
    expect(button.followUp).not.toHaveBeenCalled();
  });

  it('calls the handler with a context whose logger carries the command fields', async () => {
    let seen: { logLine: () => void; ctx: BotContext<Record<string, unknown>> } | undefined;
    const handler: CommandHandler<Record<string, unknown>> = (_interaction, ctx) => {
      seen = {
        logLine: () => {
          ctx.logger.info('inside handler');
        },
        ctx,
      };
      return Promise.resolve();
    };
    const { deps, lines } = setup({ hello: handler });
    const interaction = fakeInteraction();
    await dispatchCommand(asInteraction(interaction), deps);

    expect(seen).toBeDefined();
    seen?.logLine();
    expect(lines.at(-1)).toMatchObject({
      msg: 'inside handler',
      command: 'hello',
      guildId: 'guild-1',
      userId: 'user-1',
      interactionId: 'interaction-1',
    });
    expect(seen?.ctx.botId).toBe('interactions-test');
    expect(interaction.reply).not.toHaveBeenCalled();
  });

  it('replies ephemerally "Unknown command." when no handler exists', async () => {
    const { deps, lines } = setup({});
    const interaction = fakeInteraction({ commandName: 'nope' });
    await dispatchCommand(asInteraction(interaction), deps);
    expect(interaction.reply).toHaveBeenCalledOnce();
    expect(interaction.reply).toHaveBeenCalledWith({
      content: 'Unknown command.',
      flags: MessageFlags.Ephemeral,
    });
    expect(lines.some((l) => l['msg'] === 'no handler for command' && l['level'] === 'warn')).toBe(
      true,
    );
  });

  it('also replies "Unknown command." when there are no handlers at all', async () => {
    const { deps } = setup(undefined);
    const interaction = fakeInteraction();
    await dispatchCommand(asInteraction(interaction), deps);
    expect(interaction.reply).toHaveBeenCalledWith({
      content: 'Unknown command.',
      flags: MessageFlags.Ephemeral,
    });
  });

  it('logs a throwing handler at error level and replies ephemerally when nothing was sent', async () => {
    const { deps, lines } = setup({
      hello: () => Promise.reject(new Error('handler broke')),
    });
    const interaction = fakeInteraction();
    await dispatchCommand(asInteraction(interaction), deps);
    expect(interaction.reply).toHaveBeenCalledWith({
      content: 'Something went wrong.',
      flags: MessageFlags.Ephemeral,
    });
    expect(interaction.followUp).not.toHaveBeenCalled();
    const logged = lines.find((l) => l['msg'] === 'command handler failed');
    expect(logged).toMatchObject({ level: 'error', command: 'hello' });
  });

  it('uses followUp for a throwing handler when the interaction was already deferred', async () => {
    const { deps } = setup({
      hello: () => Promise.reject(new Error('late failure')),
    });
    const interaction = fakeInteraction({ deferred: true });
    await dispatchCommand(asInteraction(interaction), deps);
    expect(interaction.followUp).toHaveBeenCalledWith({
      content: 'Something went wrong.',
      flags: MessageFlags.Ephemeral,
    });
    expect(interaction.reply).not.toHaveBeenCalled();
  });

  it('uses followUp for a throwing handler when the interaction was already replied', async () => {
    const { deps } = setup({
      hello: () => Promise.reject(new Error('late failure')),
    });
    const interaction = fakeInteraction({ replied: true });
    await dispatchCommand(asInteraction(interaction), deps);
    expect(interaction.followUp).toHaveBeenCalledOnce();
    expect(interaction.reply).not.toHaveBeenCalled();
  });

  it('does not throw when the error reply itself fails', async () => {
    const { deps } = setup({
      hello: () => Promise.reject(new Error('handler broke')),
    });
    const interaction = fakeInteraction();
    interaction.reply.mockImplementation(() => Promise.reject(new Error('Unknown interaction')));
    await expect(dispatchCommand(asInteraction(interaction), deps)).resolves.toBeUndefined();
    expect(interaction.reply).toHaveBeenCalledOnce();
  });

  it('does not throw when the error followUp fails', async () => {
    const { deps } = setup({
      hello: () => Promise.reject(new Error('handler broke')),
    });
    const interaction = fakeInteraction({ deferred: true });
    interaction.followUp.mockImplementation(() => Promise.reject(new Error('expired')));
    await expect(dispatchCommand(asInteraction(interaction), deps)).resolves.toBeUndefined();
  });

  it('dispatches nothing while stopping', async () => {
    const handler = vi.fn(() => Promise.resolve());
    const { deps } = setup({ hello: handler }, { stopping: true });
    const interaction = fakeInteraction();
    await dispatchCommand(asInteraction(interaction), deps);
    expect(handler).not.toHaveBeenCalled();
    expect(interaction.reply).not.toHaveBeenCalled();
  });

  it('never logs the interaction token or its options payload', async () => {
    const { deps, lines } = setup({
      hello: () => Promise.reject(new Error('handler broke')),
    });
    const interaction = fakeInteraction();
    await dispatchCommand(asInteraction(interaction), deps);
    await dispatchCommand(asInteraction(fakeInteraction({ commandName: 'nope' })), deps);
    const output = JSON.stringify(lines);
    expect(lines.length).toBeGreaterThan(0);
    expect(output).not.toContain(TOKEN);
    expect(output).not.toContain(OPTION_PAYLOAD);
  });
});
