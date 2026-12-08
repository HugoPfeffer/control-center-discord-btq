/**
 * HTTP client for the bot side of the contract (platform/protocol/bot.openapi.yaml).
 * One instance per bot; the base URL is the bot's compose service name.
 */
import type { components } from '../generated/bot-protocol.js';

export type Health = components['schemas']['Health'];
export type GuildList = components['schemas']['GuildList'];
export type ConfigApplied = components['schemas']['ConfigApplied'];
export type ConfigRejected = components['schemas']['ConfigRejected'];
export type Manifest = components['schemas']['manifest.schema'];

export interface ConfigPayload {
  version: number;
  global: Record<string, unknown>;
  guilds: Record<string, Record<string, unknown>>;
}

export class BotUnreachable extends Error {
  override readonly name = 'BotUnreachable';
}

export class BotRejected extends Error {
  override readonly name = 'BotRejected';
  constructor(
    readonly status: number,
    readonly body: unknown,
  ) {
    super(`bot answered ${String(status)}`);
  }
}

export interface BotClientOptions {
  baseUrl: string;
  token: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

export class BotClient {
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;

  constructor(private readonly options: BotClientOptions) {
    this.timeoutMs = options.timeoutMs ?? 5000;
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  private async call<T>(
    method: 'GET' | 'POST',
    path: string,
    body?: unknown,
    timeoutMs?: number,
  ): Promise<T> {
    const init: RequestInit = {
      method,
      headers: {
        authorization: `Bearer ${this.options.token}`,
        accept: 'application/json',
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      signal: AbortSignal.timeout(timeoutMs ?? this.timeoutMs),
    };
    if (body !== undefined) init.body = JSON.stringify(body);
    let res: Response;
    try {
      res = await this.fetchImpl(`${this.options.baseUrl}${path}`, init);
    } catch (err) {
      throw new BotUnreachable(err instanceof Error ? err.message : String(err), { cause: err });
    }
    const text = await res.text();
    let parsed: unknown;
    try {
      parsed = text.length > 0 ? JSON.parse(text) : null;
    } catch {
      parsed = text;
    }
    if (!res.ok) throw new BotRejected(res.status, parsed);
    return parsed as T;
  }

  manifest(): Promise<Manifest> {
    return this.call<Manifest>('GET', '/v1/manifest');
  }
  health(): Promise<Health> {
    return this.call<Health>('GET', '/v1/health', undefined, 2000);
  }
  guilds(): Promise<GuildList> {
    return this.call<GuildList>('GET', '/v1/guilds');
  }
  pushConfig(payload: ConfigPayload): Promise<ConfigApplied> {
    return this.call<ConfigApplied>('POST', '/v1/config', payload);
  }
  shutdown(): Promise<void> {
    return this.call<unknown>('POST', '/v1/shutdown').then(() => undefined);
  }
}
