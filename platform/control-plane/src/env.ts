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
  version: string;
  port: number;
  host: string;
  /** Where `provision` writes <id>.env. The compose file mounts ./env here. */
  envDir: string;
  logLevel: LogLevel;
  /** The transcoder image (D-57). Null means no image: ffmpeg from PATH, or the passthrough. */
  transcoderImage: string | null;
}

export class EnvError extends Error {
  override readonly name = 'EnvError';
}

const LEVELS: readonly LogLevel[] = ['debug', 'info', 'warn', 'error'];
/** A Docker image reference: no spaces, nothing a shell or a URL would read as more. */
const IMAGE_REFERENCE = /^[A-Za-z0-9][A-Za-z0-9._/:@-]*$/;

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

  const webhook = env['ALERT_WEBHOOK_URL'];
  const transcoderImage = env['TRANSCODER_IMAGE'];
  if (
    transcoderImage !== undefined &&
    transcoderImage.length > 0 &&
    !IMAGE_REFERENCE.test(transcoderImage)
  ) {
    throw new EnvError('TRANSCODER_IMAGE is not an image reference');
  }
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
    version: env['PLATFORM_VERSION'] ?? 'dev',
    port,
    host: env['HOST'] ?? '0.0.0.0',
    envDir: env['ENV_DIR'] ?? '/opt/platform/env',
    logLevel: level as LogLevel,
    transcoderImage:
      transcoderImage !== undefined && transcoderImage.length > 0 ? transcoderImage : null,
  };
}
