/**
 * @platform/sdk: the TypeScript implementation of the bot contract.
 * See docs/02-bot-contract.md. Bot authors need defineBot and the re-exported
 * discord.js builders; everything else is exported for tests and tooling.
 */
export { defineBot } from './bot.js';
export type {
  Bot,
  BotContext,
  BotJob,
  CommandHandler,
  DefineBotOptions,
  GatewayEvents,
} from './bot.js';

export { ConfigStore } from './config.js';
export type {
  ConfigAccessor,
  ConfigChangeListener,
  ConfigSnapshot,
  ValidationResult,
} from './config.js';

export { Database } from './database.js';
export type { Sql } from './database.js';

export { DiscordRuntime } from './discord.js';
export type { CommandDefinition } from './discord.js';

export { readEnv, EnvError } from './env.js';
export type { BotEnv } from './env.js';

export { HealthTracker } from './health.js';

export { createLogger, serializeError } from './logger.js';
export type { Logger, LogFields, LogLevel } from './logger.js';

export {
  loadManifest,
  validateManifestObject,
  ManifestError,
  PRIVILEGED_INTENTS,
} from './manifest.js';

export { createMediaFetcher, parseMediaUrl, MediaFetchError, MEDIA_EXTENSIONS } from './media.js';
export type {
  MediaExtension,
  MediaFetchErrorCode,
  MediaFetchOptions,
  MediaFetcher,
  MediaFetcherOptions,
} from './media.js';

export { fetchConfig } from './platform-client.js';
export type { FetchConfigOptions, FetchConfigOutcome } from './platform-client.js';

export { buildProtocolServer, startProtocolServer, bearerMatches } from './protocol-server.js';
export type { ProtocolHandlers, PushConfigResult } from './protocol-server.js';

export { generateConfigType, CodegenError } from './codegen.js';

export { Scheduler } from './scheduler.js';
export type { ScheduledJob } from './scheduler.js';

export { CONTRACT_VERSION, CONTRACT_TEST_TOKEN } from './protocol.js';
export type {
  BotManifest,
  ConfigPayload,
  ConfigDocument,
  ConfigSchema,
  ConfigPropertySchema,
  ConfigScope,
  Health,
  HealthStatus,
  Guild as ProtocolGuild,
  GuildList,
  GatewayIntentName,
} from './protocol.js';

/** Protocol port every bot serves on the internal network. */
export const PROTOCOL_PORT = 8080;
export const SDK_VERSION = '0.1.0';

// discord.js surface bot authors need without depending on discord.js directly.
export {
  SlashCommandBuilder,
  SlashCommandSubcommandBuilder,
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  PermissionFlagsBits,
  MessageFlags,
  ChannelType,
  Events,
} from 'discord.js';
export type {
  ChatInputCommandInteraction,
  ButtonInteraction,
  Client,
  ClientEvents,
  Guild,
  GuildMember,
  Interaction,
  Message,
  RESTPostAPIApplicationCommandsJSONBody,
  Snowflake,
  User,
  VoiceState,
} from 'discord.js';
