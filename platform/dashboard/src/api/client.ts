/** The only module that calls fetch. Every URL is relative to the dashboard origin. */
import type { FieldError } from '../schema-form/types';
import type {
  Bot,
  ConfigView,
  Guild,
  HealthSample,
  HealthSummary,
  MediaUpload,
  Me,
  PlatformEvent,
  PlatformStatus,
  Revision,
  StoredMedia,
  Version,
} from './types';

export class ApiError extends Error {
  readonly status: number;
  readonly details: FieldError[];

  constructor(status: number, message: string, details: FieldError[] = []) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.details = details;
  }
}

type Method = 'GET' | 'POST' | 'PUT' | 'DELETE';

const unauthorizedListeners = new Set<() => void>();

/** Registers a listener called on every 401. Returns the unsubscribe function. */
export function onUnauthorized(listener: () => void): () => void {
  unauthorizedListeners.add(listener);
  return (): void => {
    unauthorizedListeners.delete(listener);
  };
}

function isFieldError(value: unknown): value is FieldError {
  if (typeof value !== 'object' || value === null) return false;
  const record = value as Record<string, unknown>;
  return typeof record['path'] === 'string' && typeof record['message'] === 'string';
}

/** The image types `POST /api/v1/media` accepts (D-48), in the order the dashboard lists them. */
export const MEDIA_TYPES: readonly MediaUpload['contentType'][] = [
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
];

/** The largest upload `POST /api/v1/media` accepts: 5 MiB (D-48). */
export const MEDIA_MAX_BYTES = 5_242_880;

/** True when `type` is one of `MEDIA_TYPES`. */
export function isMediaType(type: string): type is MediaUpload['contentType'] {
  return (MEDIA_TYPES as readonly string[]).includes(type);
}

/** A Blob is sent as the raw body with its own type (D-48); anything else as JSON. */
async function send(
  method: Method,
  path: string,
  body?: unknown,
  signal?: AbortSignal,
): Promise<Response> {
  const init: RequestInit = { method, credentials: 'same-origin' };
  if (signal !== undefined) {
    init.signal = signal;
  }
  if (body instanceof Blob) {
    init.headers = {
      'content-type': isMediaType(body.type) ? body.type : 'application/octet-stream',
    };
    init.body = body;
  } else if (body !== undefined) {
    init.headers = { 'content-type': 'application/json' };
    init.body = JSON.stringify(body);
  }
  const response = await fetch(path, init);
  if (response.status === 401) {
    for (const listener of unauthorizedListeners) listener();
  }
  return response;
}

async function failure(response: Response): Promise<ApiError> {
  const text = await response.text();
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    // Not JSON: body stays undefined and the message falls back to the status.
  }
  const record: Record<string, unknown> =
    typeof body === 'object' && body !== null ? (body as Record<string, unknown>) : {};
  const error = record['error'];
  const message = typeof error === 'string' ? error : `HTTP ${String(response.status)}`;
  const raw = record['details'];
  const details = Array.isArray(raw) ? raw.filter(isFieldError) : [];
  return new ApiError(response.status, message, details);
}

async function requestJson<T>(method: Method, path: string, body?: unknown): Promise<T> {
  const response = await send(method, path, body);
  if (!response.ok) throw await failure(response);
  return (await response.json()) as T;
}

async function requestEmpty(method: Method, path: string): Promise<void> {
  const response = await send(method, path);
  if (!response.ok) throw await failure(response);
}

function botPath(id: string): string {
  return `/api/v1/bots/${encodeURIComponent(id)}`;
}

export function getMe(): Promise<Me> {
  return requestJson<Me>('GET', '/api/v1/me');
}

export async function logout(): Promise<void> {
  await requestEmpty('POST', '/auth/logout');
}

export async function listBots(): Promise<Bot[]> {
  const body = await requestJson<{ bots: Bot[] }>('GET', '/api/v1/bots');
  return body.bots;
}

export function getBot(id: string): Promise<Bot> {
  return requestJson<Bot>('GET', botPath(id));
}

export function startBot(id: string): Promise<Bot> {
  return requestJson<Bot>('POST', `${botPath(id)}/start`);
}

export function stopBot(id: string): Promise<Bot> {
  return requestJson<Bot>('POST', `${botPath(id)}/stop`);
}

export function restartBot(id: string): Promise<Bot> {
  return requestJson<Bot>('POST', `${botPath(id)}/restart`);
}

export async function getHealth(id: string, since?: string): Promise<HealthSample[]> {
  const query = since === undefined ? '' : `?since=${encodeURIComponent(since)}`;
  const body = await requestJson<{ health: HealthSample[] }>(
    'GET',
    `${botPath(id)}/health${query}`,
  );
  return body.health;
}

/** Live from the bot. A 503 (bot down) resolves with no guilds instead of throwing. */
export async function getGuilds(id: string): Promise<{ guilds: Guild[]; unavailable: boolean }> {
  const response = await send('GET', `${botPath(id)}/guilds`);
  if (response.status === 503) return { guilds: [], unavailable: true };
  if (!response.ok) throw await failure(response);
  const body = (await response.json()) as { guilds: Guild[] };
  return { guilds: body.guilds, unavailable: false };
}

export async function getBotEvents(id: string, limit?: number): Promise<PlatformEvent[]> {
  const query = limit === undefined ? '' : `?limit=${String(limit)}`;
  const body = await requestJson<{ events: PlatformEvent[] }>(
    'GET',
    `${botPath(id)}/events${query}`,
  );
  return body.events;
}

export function getConfig(id: string): Promise<ConfigView> {
  return requestJson<ConfigView>('GET', `${botPath(id)}/config`);
}

/** Resolves to the new global configuration version. */
export async function putGlobalConfig(
  id: string,
  document: Record<string, unknown>,
): Promise<number> {
  const body = await requestJson<Version>('PUT', `${botPath(id)}/config/global`, document);
  return body.version;
}

/** Resolves to the new configuration version. */
export async function putGuildConfig(
  id: string,
  guildId: string,
  document: Record<string, unknown>,
): Promise<number> {
  const body = await requestJson<Version>(
    'PUT',
    `${botPath(id)}/config/guilds/${encodeURIComponent(guildId)}`,
    document,
  );
  return body.version;
}

/** Resolves to the new configuration version. */
export async function deleteGuildConfig(id: string, guildId: string): Promise<number> {
  const body = await requestJson<Version>(
    'DELETE',
    `${botPath(id)}/config/guilds/${encodeURIComponent(guildId)}`,
  );
  return body.version;
}

export async function listRevisions(id: string): Promise<Revision[]> {
  const body = await requestJson<{ revisions: Revision[] }>(
    'GET',
    `${botPath(id)}/config/revisions`,
  );
  return body.revisions;
}

/** Resolves to the version the restore created. */
export async function restoreRevision(id: string, version: number): Promise<number> {
  const body = await requestJson<Version>(
    'POST',
    `${botPath(id)}/config/revisions/${String(version)}/restore`,
  );
  return body.version;
}

/** Sends the stored configuration to the bot again (D-44). Resolves to the version re-sent. */
export async function resendConfig(id: string): Promise<number> {
  const body = await requestJson<Version>('POST', `${botPath(id)}/config/push`);
  return body.version;
}

/** Every bot's health, worst status per bucket (D-44). */
export async function getHealthSummary(hours = 24, bucketMinutes = 15): Promise<HealthSummary> {
  return requestJson<HealthSummary>(
    'GET',
    `/api/v1/health/summary?hours=${String(hours)}&bucketMinutes=${String(bucketMinutes)}`,
  );
}

/**
 * Uploads an image (D-48) or an audio clip (D-57) for a media field. The file is the raw body; its
 * type is sent when the server accepts it by name, else application/octet-stream, since the server
 * reads the type from the bytes. Resolves to the stored file; put its `url` in the field.
 */
export function uploadMedia(file: Blob): Promise<StoredMedia> {
  return requestJson<StoredMedia>('POST', '/api/v1/media', file);
}

/**
 * Fetches a stored file's bytes for a preview (D-58). `path` is a same-origin path such as
 * `/media/<sha256>.ogg`; the media route has no Range support, so the caller plays a Blob.
 */
export async function fetchMedia(path: string, signal?: AbortSignal): Promise<Blob> {
  const response = await send('GET', path, undefined, signal);
  if (!response.ok) throw await failure(response);
  return response.blob();
}

export function logStreamUrl(id: string, tail?: number): string {
  return `${botPath(id)}/logs/stream?tail=${String(tail ?? 200)}`;
}

export function getPlatformStatus(): Promise<PlatformStatus> {
  return requestJson<PlatformStatus>('GET', '/api/v1/platform/status');
}

/** Resolves to `sent`. */
export async function sendTestAlert(): Promise<boolean> {
  const body = await requestJson<{ sent: boolean }>('POST', '/api/v1/platform/alerts/test');
  return body.sent;
}

export async function getPlatformEvents(limit?: number): Promise<PlatformEvent[]> {
  const query = limit === undefined ? '' : `?limit=${String(limit)}`;
  const body = await requestJson<{ events: PlatformEvent[] }>(
    'GET',
    `/api/v1/platform/events${query}`,
  );
  return body.events;
}
