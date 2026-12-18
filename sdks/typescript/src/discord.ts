/**
 * discord.js wiring: gateway connection, guild cache, per-guild command
 * registration. Commands register per guild, never globally. Registration
 * happens when setCommands is called after connect() (bot.ts does this), on
 * guild join, and whenever the command set changes.
 *
 * An unrecoverable gateway close (bad token, bad intents) is reported through
 * onFatal, so the caller can crash and let the platform restart the bot.
 *
 * With DISCORD_TOKEN=contract-test the gateway is skipped entirely and the
 * runtime reports disconnected, which the contract tests rely on.
 */
import {
  Client,
  Events,
  GatewayIntentBits,
  Options,
  Routes,
  Status,
  type ChatInputCommandInteraction,
  type ClientEvents,
  type Interaction,
  type RESTPostAPIApplicationCommandsJSONBody,
} from 'discord.js';
import type { Logger } from './logger.js';
import type { GatewayIntentName, Guild } from './protocol.js';

export interface CommandDefinition {
  toJSON(): RESTPostAPIApplicationCommandsJSONBody;
}

/** The guild fields the runtime reads from a discord.js Guild. */
export interface GuildLike {
  readonly id: string;
  readonly name: string;
  iconURL(options: { size: number }): string | null;
}

/** The shard fields the runtime reads from a discord.js WebSocketShard. */
export interface ShardLike {
  readonly status: Status;
}

/**
 * The slice of discord.js Client that DiscordRuntime uses. The real Client
 * satisfies it structurally; tests substitute a fake.
 */
export interface DiscordClientLike {
  readonly ws: {
    /**
     * Set to Ready once, when the client first becomes ready, and never
     * changed afterwards. It does not reflect the gateway's current health.
     */
    readonly status: Status;
    readonly ping: number;
    /** One entry per shard. Each shard's status changes on every reconnect and close. */
    readonly shards: {
      readonly size: number;
      values(): Iterable<ShardLike>;
    };
  };
  readonly guilds: {
    readonly cache: {
      map<T>(fn: (guild: GuildLike) => T): T[];
      readonly size: number;
    };
  };
  readonly rest: {
    put(route: string, options: { body: unknown }): Promise<unknown>;
  };
  on<Event extends keyof ClientEvents>(
    event: Event,
    listener: (...args: ClientEvents[Event]) => void,
  ): unknown;
  once<Event extends keyof ClientEvents>(
    event: Event,
    listener: (...args: ClientEvents[Event]) => void,
  ): unknown;
  login(token: string): Promise<string>;
  destroy(): Promise<void>;
}

export type DiscordClientFactory = (intents: GatewayIntentBits[]) => DiscordClientLike;

export interface DiscordRuntimeOptions {
  token: string;
  applicationId: string;
  intents: readonly GatewayIntentName[];
  logger: Logger;
  /** Skip the gateway. Set when the token is the contract-test sentinel. */
  offline: boolean;
  /** Builds the discord.js client. Defaults to the real Client; tests inject a fake. */
  clientFactory?: DiscordClientFactory;
}

function defaultClientFactory(intents: GatewayIntentBits[]): DiscordClientLike {
  // Client satisfies DiscordClientLike structurally, so no cast is needed.
  // No bot reads the message cache; interactions carry their own data.
  return new Client({
    intents,
    makeCache: Options.cacheWithLimits({
      ...Options.DefaultMakeCacheSettings,
      MessageManager: 0,
    }),
  });
}

export type InteractionHandler = (interaction: Interaction) => Promise<void>;
export type FatalListener = (error: Error) => void;

/** The close code from a discord.js ShardDisconnect event, if the event carries one. */
function closeCodeOf(event: unknown): number | null {
  if (typeof event !== 'object' || event === null || !('code' in event)) return null;
  return typeof event.code === 'number' ? event.code : null;
}

export class DiscordRuntime {
  private readonly client: DiscordClientLike | null;
  private readonly logger: Logger;
  private readonly applicationId: string;
  private readonly token: string;
  private readonly registered = new Map<string, string>();
  private readonly inFlightInteractions = new Set<Promise<void>>();
  private readonly inFlightListeners = new Set<Promise<void>>();
  private readonly fatalListeners: FatalListener[] = [];
  private currentCommands: RESTPostAPIApplicationCommandsJSONBody[] = [];
  /** False until setCommands is first called; nothing is registered before that. */
  private commandsSet = false;
  private ready = false;
  /** Stops new interactions and suppresses fatal disconnects during shutdown. */
  private closing = false;
  private fatalReported = false;

  constructor(options: DiscordRuntimeOptions) {
    this.logger = options.logger;
    this.applicationId = options.applicationId;
    this.token = options.token;
    const factory = options.clientFactory ?? defaultClientFactory;
    this.client = options.offline
      ? null
      : factory(options.intents.map((name) => GatewayIntentBits[name]));
  }

  get offline(): boolean {
    return this.client === null;
  }

  /**
   * True when the client is ready, has at least one shard, and every shard is
   * Ready. A shard that is reconnecting or disconnected makes this false, even
   * though ws.status stays Ready after the first ready.
   */
  get connected(): boolean {
    if (this.client === null || !this.ready) return false;
    let shards = 0;
    for (const shard of this.client.ws.shards.values()) {
      shards += 1;
      if (shard.status !== Status.Ready) return false;
    }
    return shards > 0;
  }

  get latencyMs(): number | null {
    if (!this.connected || this.client === null) return null;
    const ping = this.client.ws.ping;
    return ping >= 0 ? Math.round(ping) : null;
  }

  guilds(): Guild[] {
    if (this.client === null) return [];
    return this.client.guilds.cache.map((g) => ({
      id: g.id,
      name: g.name,
      iconUrl: g.iconURL({ size: 128 }),
    }));
  }

  onInteraction(handler: InteractionHandler): void {
    this.client?.on(Events.InteractionCreate, (interaction) => {
      if (this.closing) return;
      const work = handler(interaction).catch((err: unknown) => {
        this.logger.error('interaction handler failed', { err });
      });
      this.inFlightInteractions.add(work);
      void work.then(() => this.inFlightInteractions.delete(work));
    });
  }

  /**
   * Attaches a gateway event listener. A no-op when offline. Events arriving
   * after shutdown has begun are ignored. A listener that throws or rejects is
   * logged and never reaches the process. destroy() waits for listeners still
   * running, the same way it waits for interactions.
   */
  on<Event extends keyof ClientEvents>(
    event: Event,
    listener: (...args: ClientEvents[Event]) => Promise<void> | void,
  ): void {
    this.client?.on(event, (...args: ClientEvents[Event]) => {
      if (this.closing) return;
      const work = (async (): Promise<void> => {
        await listener(...args);
      })().catch((err: unknown) => {
        this.logger.error('gateway event handler failed', { event, err });
      });
      this.inFlightListeners.add(work);
      void work.then(() => this.inFlightListeners.delete(work));
    });
  }

  /**
   * Called once, when the gateway closes with a code that discord.js will not
   * reconnect from. The listener receives an Error naming the close code.
   */
  onFatal(listener: FatalListener): void {
    this.fatalListeners.push(listener);
  }

  /** Connects and resolves once the client is ready. Resolves at once when offline. */
  async connect(): Promise<void> {
    const client = this.client;
    if (client === null) {
      this.logger.info('gateway skipped, running without a Discord connection');
      return;
    }
    const readyPromise = new Promise<void>((resolve) => {
      client.once(Events.ClientReady, () => {
        resolve();
      });
    });
    client.on(Events.GuildCreate, (guild) => {
      this.logger.info('joined guild', { guildId: guild.id });
      void this.registerForGuild(guild.id);
    });
    client.on(Events.GuildDelete, (guild) => {
      this.logger.info('left guild', { guildId: guild.id });
      this.registered.delete(guild.id);
    });
    client.on(Events.ShardDisconnect, (event: unknown, shardId: unknown) => {
      this.handleUnrecoverableClose(closeCodeOf(event), shardId);
    });
    client.on(Events.ShardResume, () => {
      this.logger.info('gateway resumed');
    });
    client.on(Events.Error, (err) => {
      this.logger.error('discord client error', { err });
    });
    await client.login(this.token);
    await readyPromise;
    this.ready = true;
    this.logger.info('gateway connected', { guildCount: client.guilds.cache.size });
  }

  private handleUnrecoverableClose(code: number | null, shardId: unknown): void {
    if (this.closing) {
      this.logger.info('gateway closed during shutdown', { code, shardId });
      return;
    }
    this.logger.error('gateway closed and will not reconnect', { code, shardId });
    if (this.fatalReported) return;
    this.fatalReported = true;
    const suffix = code === null ? '' : ` (code ${String(code)})`;
    const error = new Error(`gateway closed and will not reconnect${suffix}`);
    for (const listener of this.fatalListeners) listener(error);
  }

  /**
   * Sets the command set and registers it in every guild where it differs
   * from what was last registered there. An empty set clears a guild's commands.
   */
  async setCommands(commands: readonly CommandDefinition[]): Promise<void> {
    this.currentCommands = commands.map((c) => c.toJSON());
    this.commandsSet = true;
    if (this.client === null || !this.ready) return;
    await Promise.all(this.client.guilds.cache.map((g) => this.registerForGuild(g.id)));
  }

  private async registerForGuild(guildId: string): Promise<void> {
    // Guild joins after ready but before the first setCommands have no command
    // set to register yet. Registering an empty set there would wipe the
    // guild's commands, so the guard skips it; the setCommands call that
    // follows registers the guild.
    if (this.client === null || !this.ready || !this.commandsSet) return;
    const body = this.currentCommands;
    const fingerprint = JSON.stringify(body);
    if (this.registered.get(guildId) === fingerprint) return;
    try {
      await this.client.rest.put(Routes.applicationGuildCommands(this.applicationId, guildId), {
        body,
      });
      this.registered.set(guildId, fingerprint);
      this.logger.info('commands registered', { guildId, count: body.length });
    } catch (err) {
      this.logger.error('command registration failed', { guildId, err });
    }
  }

  async destroy(): Promise<void> {
    if (this.client === null) return;
    this.closing = true;
    await Promise.all([...this.inFlightInteractions, ...this.inFlightListeners]);
    this.ready = false;
    await this.client.destroy();
  }
}

export function isChatInputCommand(
  interaction: Interaction,
): interaction is ChatInputCommandInteraction {
  return interaction.isChatInputCommand();
}
