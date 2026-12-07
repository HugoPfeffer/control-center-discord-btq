/**
 * The environment the platform guarantees (docs/02-bot-contract.md section 2.3).
 * Bot code never reads process.env itself; it gets secrets through the SDK and
 * behaviour through configuration.
 */
import type { LogLevel } from './logger.js';

export interface BotEnv {
  botId: string;
  discordToken: string;
  discordApplicationId: string;
  /** Null when the bot has no database, which the contract allows. */
  databaseUrl: string | null;
  platformUrl: string;
  platformBotToken: string;
  logLevel: LogLevel;
  /** 8080 by contract. Overridable only for local development and tests. */
  protocolPort: number;
}

const REQUIRED = [
  'BOT_ID',
  'DISCORD_TOKEN',
  'DISCORD_APPLICATION_ID',
  'PLATFORM_URL',
  'PLATFORM_BOT_TOKEN',
] as const;

const LOG_LEVELS: readonly LogLevel[] = ['debug', 'info', 'warn', 'error'];

export class EnvError extends Error {
  override readonly name = 'EnvError';
}

export function readEnv(env: NodeJS.ProcessEnv = process.env): BotEnv {
  const missing = REQUIRED.filter((key) => !env[key]);
  if (missing.length > 0) {
    throw new EnvError(`Missing required environment variables: ${missing.join(', ')}`);
  }

  const level = env['LOG_LEVEL'] ?? 'info';
  if (!LOG_LEVELS.includes(level as LogLevel)) {
    throw new EnvError(`LOG_LEVEL must be one of ${LOG_LEVELS.join(', ')}, got "${level}"`);
  }

  const portRaw = env['PROTOCOL_PORT'] ?? '8080';
  const port = Number(portRaw);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new EnvError(`PROTOCOL_PORT must be a port number, got "${portRaw}"`);
  }

  const required = (key: (typeof REQUIRED)[number]): string => env[key] ?? '';
  return {
    botId: required('BOT_ID'),
    discordToken: required('DISCORD_TOKEN'),
    discordApplicationId: required('DISCORD_APPLICATION_ID'),
    databaseUrl: env['DATABASE_URL'] ?? null,
    platformUrl: required('PLATFORM_URL').replace(/\/+$/, ''),
    platformBotToken: required('PLATFORM_BOT_TOKEN'),
    logLevel: level as LogLevel,
    protocolPort: port,
  };
}
