/** Wires everything and runs `serve`. */
import { Alerter } from './alerts/webhook.js';
import { DiscordOAuth } from './auth/oauth.js';
import { Sessions } from './auth/sessions.js';
import { ConfigService } from './config/service.js';
import { PgStore } from './db/pg.js';
import { SocketDockerClient } from './docker/client.js';
import type { ControlPlaneEnv } from './env.js';
import { buildApp } from './http/app.js';
import type { Logger } from './logger.js';
import { MediaSweeper } from './media/sweeper.js';
import { onPath, removeLeftoverTranscoders, selectTranscoder } from './media/transcoder.js';
import { HealthPoller } from './supervisor/health-poller.js';
import { Retention } from './supervisor/retention.js';
import { Supervisor } from './supervisor/supervisor.js';

/** The socket path compose mounts into the control plane container. */
const DOCKER_SOCKET = '/var/run/docker.sock';
/** Bots listen here; the contract fixes the port and the platform never sets PROTOCOL_PORT (D-36). */
const BOT_PROTOCOL_PORT = 8080;

export async function serve(env: ControlPlaneEnv, logger: Logger): Promise<void> {
  const store = PgStore.open(env.databaseUrl, logger);
  const applied = await store.migrate();
  logger.info('migrations checked', { applied: applied.length });

  const docker = new SocketDockerClient(DOCKER_SOCKET);
  await removeLeftoverTranscoders(docker, logger);
  const { transcoder } = selectTranscoder({
    image: env.transcoderImage,
    docker,
    logger,
    ffmpegAvailable: onPath('ffmpeg'),
  });
  const alerter = new Alerter({ webhookUrl: env.alertWebhookUrl, logger });
  const supervisor = new Supervisor({
    store,
    docker,
    alerter,
    logger,
    botProtocolPort: BOT_PROTOCOL_PORT,
  });
  const media = new MediaSweeper(store, logger);
  const config = new ConfigService({
    store,
    clientFor: (bot) => supervisor.clientFor(bot),
    alerter,
    logger,
    afterWrite: async () => {
      await media.sweep();
    },
  });
  const sessions = new Sessions(store);
  const oauth = env.discordOAuth
    ? new DiscordOAuth({ ...env.discordOAuth, secret: env.sessionSecret })
    : null;
  const poller = new HealthPoller({ store, supervisor, alerter, logger });
  const retention = new Retention(store, logger, media);

  const app = buildApp({
    env,
    store,
    docker,
    supervisor,
    config,
    alerter,
    sessions,
    oauth,
    logger,
    transcoder,
  });
  await app.listen({ port: env.port, host: env.host });
  logger.info('control plane listening', { port: env.port, version: env.version });

  await supervisor.refresh().catch((err: unknown) => {
    logger.error('initial discovery failed; is the Docker socket mounted?', { err });
  });
  supervisor.run();
  poller.start();
  retention.start();
  const refreshTimer = setInterval(() => {
    void supervisor.refresh().catch((err: unknown) => {
      logger.warn('discovery refresh failed', { err });
    });
  }, 30_000);
  refreshTimer.unref();

  // Push any configuration the bots missed while we were down.
  for (const rt of supervisor.list()) if (rt.row?.manifest) void config.push(rt.id);

  await store.insertEvent(null, 'control_plane.started', { version: env.version });
  await alerter.send({
    kind: 'control_plane.started',
    botId: null,
    title: 'Control plane started',
    lines: [`version ${env.version}`],
  });

  let stopping = false;
  const shutdown = (signal: string): void => {
    if (stopping) return;
    stopping = true;
    logger.info('shutting down', { signal });
    clearInterval(refreshTimer);
    poller.stop();
    retention.stop();
    supervisor.shutdown();
    const deadline = setTimeout(() => process.exit(0), 8000);
    deadline.unref();
    void app
      .close()
      .then(() => store.close())
      .finally(() => {
        process.exit(0);
      });
  };
  process.once('SIGTERM', () => {
    shutdown('SIGTERM');
  });
  process.once('SIGINT', () => {
    shutdown('SIGINT');
  });
}
