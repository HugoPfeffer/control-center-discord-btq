/**
 * The one call a bot makes to the control plane: fetch its effective
 * configuration at startup. See platform/protocol/control-plane.openapi.yaml.
 */
import type { Logger } from './logger.js';
import type { ConfigPayload } from './protocol.js';

export interface FetchConfigOptions {
  platformUrl: string;
  botId: string;
  token: string;
  logger: Logger;
  /** Total time to keep retrying. The contract says 60 s. */
  windowMs: number;
  /** Per-request timeout. */
  requestTimeoutMs?: number;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

export type FetchConfigOutcome =
  | { ok: true; payload: unknown }
  | { ok: false; reason: 'unreachable' | 'unauthorized' | 'not-provisioned' | 'bad-response' };

const defaultSleep = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

/**
 * Retries with exponential backoff (1, 2, 4, 8, 16 s, then 16 s) until the
 * window closes. Gives up at once on 401 and 404, which retrying cannot fix.
 * Returns the raw body; the caller validates it against the bot's schema.
 */
export async function fetchConfig(options: FetchConfigOptions): Promise<FetchConfigOutcome> {
  const {
    platformUrl,
    botId,
    token,
    logger,
    windowMs,
    requestTimeoutMs = 5000,
    fetchImpl = fetch,
    sleep = defaultSleep,
    now = Date.now,
  } = options;
  const url = `${platformUrl}/v1/bots/${encodeURIComponent(botId)}/config`;
  const deadline = now() + windowMs;
  let attempt = 0;
  let lastReason: 'unreachable' | 'bad-response';

  for (;;) {
    attempt += 1;
    try {
      const response = await fetchImpl(url, {
        headers: { authorization: `Bearer ${token}`, accept: 'application/json' },
        signal: AbortSignal.timeout(requestTimeoutMs),
      });
      if (response.status === 200) {
        return { ok: true, payload: await response.json() };
      }
      if (response.status === 401) {
        logger.error('control plane rejected the bot token', { url, status: 401 });
        return { ok: false, reason: 'unauthorized' };
      }
      if (response.status === 404) {
        logger.warn('bot is not provisioned in the control plane', { url, status: 404 });
        return { ok: false, reason: 'not-provisioned' };
      }
      lastReason = 'bad-response';
      logger.warn('control plane answered with an unexpected status', {
        url,
        status: response.status,
        attempt,
      });
    } catch (err) {
      lastReason = 'unreachable';
      logger.warn('control plane unreachable', { url, attempt, err });
    }

    const delay = Math.min(16_000, 1000 * 2 ** (attempt - 1));
    if (now() + delay > deadline) return { ok: false, reason: lastReason };
    await sleep(delay);
  }
}

/** Convenience wrapper for the payload shape, used by the orchestrator. */
export type { ConfigPayload };
