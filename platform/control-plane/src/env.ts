/**
 * Control plane environment. Secrets and wiring only; see docs/06-operations.md
 * for platform.env. Anything else is derived here with a safe default.
 */
export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export interface ControlPlaneEnv {
  databaseUrl: string;
  publicUrl: string;
  /** Null disables login; the API then answers 503 on /auth/login. */
  discordOAuth: { clientId: string; clientSecret: string; redirectUrl: string } | null;
  adminDiscordIds: ReadonlySet<string>;
  sessionSecret: string;
  alertWebhookUrl: string | null;
  dockerSocket: string;
  version: string;
  port: number;
  host: string;
  /** Where `provision` writes <id>.env. The compose file mounts ./env here. */
  envDir: string;
  botProtocolPort: number;
  logLevel: LogLevel;
}

export class EnvError extends Error {
  override readonly name = 'EnvError';
}

const LEVELS: readonly LogLevel[] = ['debug', 'info', 'warn', 'error'];

export function readEnv(env: NodeJS.ProcessEnv = process.env): ControlPlaneEnv {
  const databaseUrl = env['PLATFORM_DB_URL'];
  if (!databaseUrl) throw new EnvError('PLATFORM_DB_URL is required');
  const sessionSecret = env['SESSION_SECRET'];
  if (!sessionSecret || sessionSecret.length < 16) {
    throw new EnvError('SESSION_SECRET is required and must be at least 16 characters');
  }
  const publicUrl = (env['PUBLIC_URL'] ?? 'http://localhost:8080').replace(/\/+$/, '');
  const clientId = env['DISCORD_CLIENT_ID'];
  const clientSecret = env['DISCORD_CLIENT_SECRET'];
  const level = env['LOG_LEVEL'] ?? 'info';
  if (!LEVELS.includes(level as LogLevel)) {
    throw new EnvError(`LOG_LEVEL must be one of ${LEVELS.join(', ')}`);
  }
  const port = Number(env['PORT'] ?? '8080');
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new EnvError('PORT is not a port');
  const botPort = Number(env['BOT_PROTOCOL_PORT'] ?? '8080');
  if (!Number.isInteger(botPort) || botPort < 1)
    throw new EnvError('BOT_PROTOCOL_PORT is not a port');

  const webhook = env['ALERT_WEBHOOK_URL'];
  return {
    databaseUrl,
    publicUrl,
    discordOAuth:
      clientId && clientSecret
        ? {
            clientId,
            clientSecret,
            redirectUrl: env['OAUTH_REDIRECT_URL'] ?? `${publicUrl}/auth/callback`,
          }
        : null,
    adminDiscordIds: new Set(
      (env['PLATFORM_ADMIN_DISCORD_IDS'] ?? '')
        .split(',')
        .map((s) => s.trim())
        .filter((s) => s.length > 0),
    ),
    sessionSecret,
    alertWebhookUrl: webhook !== undefined && webhook.length > 0 ? webhook : null,
    dockerSocket: env['DOCKER_SOCKET'] ?? '/var/run/docker.sock',
    version: env['PLATFORM_VERSION'] ?? 'dev',
    port,
    host: env['HOST'] ?? '0.0.0.0',
    envDir: env['ENV_DIR'] ?? '/opt/platform/env',
    botProtocolPort: botPort,
    logLevel: level as LogLevel,
  };
}
