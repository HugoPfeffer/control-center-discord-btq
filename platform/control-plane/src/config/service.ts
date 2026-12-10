/**
 * Configuration storage, validation, revisions and delivery (docs/03-config-model.md).
 * Every write creates a revision, recomputes the effective payload and pushes it
 * to the bot with retries. Delivery state records what was pushed and applied.
 */
import type { Alerter } from '../alerts/webhook.js';
import {
  BotRejected,
  BotUnreachable,
  type BotClient,
  type ConfigPayload,
} from '../bots/protocol-client.js';
import {
  GLOBAL_GUILD,
  type BotRow,
  type DeliveryRow,
  type RevisionRow,
  type Store,
} from '../db/types.js';
import type { Logger } from '../logger.js';
import { ConfigValidator, type ValidationError } from './validator.js';

export class ConfigError extends Error {
  override readonly name = 'ConfigError';
  constructor(
    readonly status: 400 | 404 | 409,
    message: string,
    readonly errors: ValidationError[] = [],
  ) {
    super(message);
  }
}

export interface ConfigView {
  schema: Record<string, unknown>;
  global: Record<string, unknown>;
  guilds: Record<string, Record<string, unknown>>;
  version: number;
  delivery: DeliveryRow & { stale: boolean };
}

export interface ConfigServiceOptions {
  store: Store;
  clientFor: (bot: BotRow) => BotClient | null;
  alerter: Alerter;
  logger: Logger;
  sleep?: (ms: number) => Promise<void>;
  retryDelaysMs?: number[];
  /**
   * Runs after every configuration write (global save, guild save, guild override
   * removal, restore), before the write answers. The media sweep hangs here (D-48).
   * A rejection is logged and never fails the write.
   */
  afterWrite?: () => Promise<void>;
}

const SNOWFLAKE = /^[0-9]{15,22}$/;

function pick(
  document: Record<string, unknown>,
  keep: (key: string) => boolean,
): Record<string, unknown> {
  return Object.fromEntries(Object.entries(document).filter(([key]) => keep(key)));
}

export class ConfigService {
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly retryDelays: number[];
  private readonly pushing = new Map<string, Promise<void>>();
  private readonly queued = new Map<string, Promise<void>>();

  constructor(private readonly o: ConfigServiceOptions) {
    this.sleep =
      o.sleep ??
      ((ms) =>
        new Promise((r) => {
          setTimeout(r, ms);
        }));
    this.retryDelays = o.retryDelaysMs ?? [1000, 3000, 6000];
  }

  private async botAndValidator(
    botId: string,
  ): Promise<{ bot: BotRow; validator: ConfigValidator }> {
    const bot = await this.o.store.getBot(botId);
    if (!bot) throw new ConfigError(404, `unknown bot "${botId}"`);
    const validator = ConfigValidator.fromManifest(bot.manifest);
    if (!validator) throw new ConfigError(409, 'bot manifest not seen yet; start the bot once');
    return { bot, validator };
  }

  async latestVersion(botId: string): Promise<number> {
    const [latest] = await this.o.store.listRevisions(botId, 1);
    return latest?.version ?? 0;
  }

  /** Effective payload: defaults, then stored global, then stored guild overrides. */
  async effectivePayload(botId: string): Promise<ConfigPayload> {
    const { validator } = await this.botAndValidator(botId);
    const rows = await this.o.store.getConfigCurrent(botId);
    const globalRow = rows.find((r) => r.guildId === GLOBAL_GUILD);
    // Stored documents outlive the schema they were saved under. A field the
    // bot's current manifest no longer declares, or no longer scopes to guilds,
    // is left out: the bot rejects a whole payload over one unknown key.
    const declared = (key: string): boolean => Object.hasOwn(validator.schema.properties, key);
    const global = pick({ ...validator.defaults(), ...(globalRow?.document ?? {}) }, declared);
    const guilds: Record<string, Record<string, unknown>> = {};
    for (const r of rows) {
      if (r.guildId === GLOBAL_GUILD) continue;
      guilds[r.guildId] = pick(r.document, (key) => validator.guildScoped.has(key));
    }
    return { version: Math.max(1, await this.latestVersion(botId)), global, guilds };
  }

  async view(botId: string): Promise<ConfigView> {
    const { validator } = await this.botAndValidator(botId);
    const payload = await this.effectivePayload(botId);
    const version = await this.latestVersion(botId);
    const delivery = (await this.o.store.getDelivery(botId)) ?? {
      botId,
      pushedVersion: null,
      appliedVersion: null,
      lastPushAt: null,
      lastError: null,
    };
    const stale = version > 0 && (delivery.appliedVersion ?? 0) < version;
    return {
      schema: validator.schema,
      global: payload.global,
      guilds: payload.guilds,
      version,
      delivery: { ...delivery, stale },
    };
  }

  async putGlobal(botId: string, input: unknown, changedBy: string): Promise<number> {
    const { validator } = await this.botAndValidator(botId);
    const result = validator.validateGlobal(input);
    if (!result.ok) throw new ConfigError(400, 'global config is invalid', result.errors);
    const version = await this.o.store.writeConfig(botId, GLOBAL_GUILD, result.document, changedBy);
    await this.o.store.insertEvent(botId, 'config.saved', {
      version,
      guildId: GLOBAL_GUILD,
      changedBy,
    });
    await this.afterWrite(botId);
    void this.push(botId);
    return version;
  }

  async putGuild(
    botId: string,
    guildId: string,
    input: unknown,
    changedBy: string,
  ): Promise<number> {
    if (!SNOWFLAKE.test(guildId))
      throw new ConfigError(400, 'guild id must be a Discord snowflake');
    const { validator } = await this.botAndValidator(botId);
    const result = validator.validateGuild(input);
    if (!result.ok) throw new ConfigError(400, 'guild override is invalid', result.errors);
    const version = await this.o.store.writeConfig(botId, guildId, result.document, changedBy);
    await this.o.store.insertEvent(botId, 'config.saved', { version, guildId, changedBy });
    await this.afterWrite(botId);
    void this.push(botId);
    return version;
  }

  async deleteGuild(botId: string, guildId: string, changedBy: string): Promise<number> {
    if (!SNOWFLAKE.test(guildId))
      throw new ConfigError(400, 'guild id must be a Discord snowflake');
    await this.botAndValidator(botId);
    const version = await this.o.store.writeConfig(botId, guildId, {}, changedBy);
    await this.o.store.insertEvent(botId, 'config.guild_removed', { version, guildId, changedBy });
    await this.afterWrite(botId);
    void this.push(botId);
    return version;
  }

  async revisions(botId: string, limit = 50): Promise<RevisionRow[]> {
    await this.botAndValidator(botId);
    return this.o.store.listRevisions(botId, limit);
  }

  /** Re-applies the document of an earlier revision as a new revision. */
  async restore(botId: string, version: number, changedBy: string): Promise<number> {
    const { validator } = await this.botAndValidator(botId);
    const rev = await this.o.store.getRevision(botId, version);
    if (!rev) throw new ConfigError(404, `no revision ${String(version)}`);
    const result =
      rev.guildId === GLOBAL_GUILD
        ? validator.validateGlobal(rev.document)
        : Object.keys(rev.document).length === 0
          ? { ok: true as const, document: {} }
          : validator.validateGuild(rev.document);
    if (!result.ok)
      throw new ConfigError(400, 'revision no longer matches the schema', result.errors);
    const next = await this.o.store.writeConfig(botId, rev.guildId, result.document, changedBy);
    await this.o.store.insertEvent(botId, 'config.restored', {
      version: next,
      from: version,
      changedBy,
    });
    await this.afterWrite(botId);
    void this.push(botId);
    return next;
  }

  private async afterWrite(botId: string): Promise<void> {
    if (!this.o.afterWrite) return;
    try {
      await this.o.afterWrite();
    } catch (err) {
      this.o.logger.warn('after-write hook failed', { botId, err });
    }
  }

  /** Resolves once no push is in flight or queued for the bot. For tests and shutdown. */
  settled(botId: string): Promise<void> {
    return this.queued.get(botId) ?? this.pushing.get(botId) ?? Promise.resolve();
  }

  /**
   * Pushes the current effective payload to the bot, retrying on unreachable.
   * Concurrent calls for one bot coalesce into the in-flight push plus one more.
   */
  push(botId: string): Promise<void> {
    const inflight = this.pushing.get(botId);
    if (!inflight) {
      const run = this.doPush(botId)
        .catch((err: unknown) => {
          // Callers fire and forget. A store error here must not become an unhandled rejection.
          this.o.logger.error('config push aborted', { botId, err });
        })
        .finally(() => {
          this.pushing.delete(botId);
        });
      this.pushing.set(botId, run);
      return run;
    }
    // One follow-up push is enough for any number of callers: it reads the latest payload when it starts.
    const queued = this.queued.get(botId);
    if (queued) return queued;
    // The follow-up runs once the in-flight push settles, so the queued entry always clears.
    const next = inflight.then(() => {
      this.queued.delete(botId);
      return this.push(botId);
    });
    this.queued.set(botId, next);
    return next;
  }

  private async doPush(botId: string): Promise<void> {
    const bot = await this.o.store.getBot(botId);
    if (!bot) return;
    const client = this.o.clientFor(bot);
    let payload: ConfigPayload;
    try {
      payload = await this.effectivePayload(botId);
    } catch (err) {
      this.o.logger.warn('cannot compute config payload', { botId, err });
      return;
    }
    if (!client) {
      // The outcome is an event like any other push, so a dashboard waiting for it is not left hanging.
      // No alert: a stopped bot is an operator choice, not an outage to page about.
      const error = 'bot container not running';
      await this.o.store.setDelivery(botId, {
        pushedVersion: payload.version,
        lastPushAt: new Date(),
        lastError: error,
      });
      await this.o.store.insertEvent(botId, 'config.failed', {
        version: payload.version,
        error,
      });
      return;
    }
    const attempts = this.retryDelays.length + 1;
    let lastError = '';
    for (let attempt = 1; attempt <= attempts; attempt += 1) {
      try {
        const ack = await client.pushConfig(payload);
        await this.o.store.setDelivery(botId, {
          pushedVersion: payload.version,
          appliedVersion: ack.appliedVersion,
          lastPushAt: new Date(),
          lastError: null,
        });
        await this.o.store.insertEvent(botId, 'config.applied', { version: ack.appliedVersion });
        this.o.logger.info('config applied by bot', { botId, version: ack.appliedVersion });
        return;
      } catch (err) {
        if (err instanceof BotRejected) {
          lastError = `bot rejected version ${String(payload.version)}: ${JSON.stringify(err.body)}`;
          break; // a 422 will not change on retry
        }
        lastError = err instanceof BotUnreachable ? `unreachable: ${err.message}` : String(err);
        if (attempt < attempts) await this.sleep(this.retryDelays[attempt - 1] ?? 1000);
      }
    }
    await this.o.store.setDelivery(botId, {
      pushedVersion: payload.version,
      lastPushAt: new Date(),
      lastError,
    });
    await this.o.store.insertEvent(botId, 'config.failed', {
      version: payload.version,
      error: lastError,
    });
    this.o.logger.error('config push failed', {
      botId,
      version: payload.version,
      error: lastError,
    });
    await this.o.alerter.send({
      kind: 'config.failed',
      botId,
      title: 'Config push failed',
      lines: [`version ${String(payload.version)}`, lastError.slice(0, 500)],
    });
  }
}
