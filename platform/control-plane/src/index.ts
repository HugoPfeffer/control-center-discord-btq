/**
 * Control plane: supervises bot containers, owns configuration, serves the
 * dashboard API. See docs/01-architecture.md. The runnable entry is cli.ts.
 */
export { readEnv, EnvError } from './env.js';
export type { ControlPlaneEnv } from './env.js';
export { createLogger, memoryLogger } from './logger.js';
export type { Logger } from './logger.js';
export { MemoryStore } from './db/memory.js';
export { PgStore } from './db/pg.js';
export type { Store, BotRow, BotState } from './db/types.js';
export { SocketDockerClient, Demuxer, BOT_LABEL, OutputLimitError } from './docker/client.js';
export type { DockerClient, ContainerSummary, DockerEvent, LogLine } from './docker/client.js';
export { FakeDockerClient } from './docker/fake.js';
export { BotClient, BotRejected, BotUnreachable } from './bots/protocol-client.js';
export { provision, roleFor, upsertEnvLines, botDatabaseUrl } from './bots/provision.js';
export { ConfigValidator } from './config/validator.js';
export { ConfigService, ConfigError } from './config/service.js';
export { Alerter } from './alerts/webhook.js';
export { DiscordOAuth } from './auth/oauth.js';
export { Sessions, SESSION_COOKIE } from './auth/sessions.js';
export { Supervisor, SupervisorError } from './supervisor/supervisor.js';
export { HealthPoller } from './supervisor/health-poller.js';
export { Retention } from './supervisor/retention.js';
export { MediaSweeper } from './media/sweeper.js';
export { MEDIA_MAX_BYTES, MEDIA_MAX_BYTES_AUDIO, readOggOpus, sniffMedia } from './media/media.js';
export {
  DockerTranscoder,
  LocalFfmpegTranscoder,
  OpusPassthroughTranscoder,
  TranscodeError,
  FFMPEG_ARGS,
  selectTranscoder,
  onPath,
} from './media/transcoder.js';
export type { Transcoder, TranscodeResult, TranscodeErrorCode } from './media/transcoder.js';
export { buildApp } from './http/app.js';
export type { AppDeps } from './http/app.js';
export { botView } from './http/views.js';
export type { BotView } from './http/views.js';
export { serve } from './server.js';
