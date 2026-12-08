/**
 * discord.js wiring: gateway connection, guild cache, per-guild command
 * registration. Commands register per guild, never globally; registration
 * happens on ready, on guild join and whenever the command set changes.
 *
 * With DISCORD_TOKEN=contract-test the gateway is skipped entirely and the
 * runtime reports disconnected, which the contract tests rely on.
 */
import {
  Client,
  Events,
  GatewayIntentBits,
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

/**
 * The slice of discord.js Client that DiscordRuntime uses. The real Client
 * satisfies it structurally; tests substitute a fake.
 */
export interface DiscordClientLike {
  readonly ws: {
    readonly status: Status;
    readonly ping: number;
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
  return new Client({ intents });
}

export type InteractionHandler = (interaction: Interaction) => Promise<void>;

export class DiscordRuntime {
  private readonly client: DiscordClientLike | null;
  private readonly logger: Logger;
  private readonly applicationId: string;
  private readonly token: string;
  private readonly registered = new Map<string, string>();
  private currentCommands: RESTPostAPIApplicationCommandsJSONBody[] = [];
  /** False until setCommands is first called; nothing is registered before that. */
  private commandsSet = false;
  private ready = false;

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

  get connected(): boolean {
    return this.client !== null && this.ready && this.client.ws.status === Status.Ready;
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
      handler(interaction).catch((err: unknown) => {
        this.logger.error('interaction handler failed', { err });
      });
    });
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
    client.on(Events.ShardDisconnect, () => {
      this.logger.warn('gateway disconnected');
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

  /**
   * Sets the command set and registers it in every guild where it differs
   * from what was last registered there.
   */
  async setCommands(commands: readonly CommandDefinition[]): Promise<void> {
    this.currentCommands = commands.map((c) => c.toJSON());
    this.commandsSet = true;
    if (this.client === null || !this.ready) return;
    await Promise.all(this.client.guilds.cache.map((g) => this.registerForGuild(g.id)));
  }

  private async registerForGuild(guildId: string): Promise<void> {
    // Guild events fire during login, before ready and before the bot has set
    // its commands. Registering then would PUT an empty set and wipe the guild's
    // commands; connect() and bot.ts's setCommands call cover those guilds later.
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
    this.ready = false;
    await this.client.destroy();
  }
}

export function isChatInputCommand(
  interaction: Interaction,
): interaction is ChatInputCommandInteraction {
  return interaction.isChatInputCommand();
}
