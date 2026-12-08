import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ApiError,
  getGuilds,
  getMe,
  logStreamUrl,
  onUnauthorized,
  putGlobalConfig,
  sendTestAlert,
} from './client';

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function stubFetch(response: Response): ReturnType<typeof vi.fn> {
  const fetchMock = vi.fn((_input: string, _init?: RequestInit) =>
    Promise.resolve(response.clone()),
  );
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('api client', () => {
  it('parses a successful response and uses a relative URL with same-origin credentials', async () => {
    const fetchMock = stubFetch(
      jsonResponse(200, {
        discordUserId: '1',
        username: 'hugo',
        expiresAt: '2026-12-09T00:00:00.000Z',
      }),
    );

    const me = await getMe();

    expect(me.username).toBe('hugo');
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/v1/me',
      expect.objectContaining({ credentials: 'same-origin' }),
    );
  });

  it('throws ApiError with status, message and details on a 400 body', async () => {
    stubFetch(
      jsonResponse(400, {
        error: 'document does not match the schema',
        details: [{ path: '/mapPool/0/slug', message: 'required' }],
      }),
    );

    const failure: unknown = await putGlobalConfig('hello', { mapPool: [{}] }).catch(
      (error: unknown) => error,
    );

    expect(failure).toBeInstanceOf(ApiError);
    if (!(failure instanceof ApiError)) throw new Error('unreachable');
    expect(failure.status).toBe(400);
    expect(failure.message).toBe('document does not match the schema');
    expect(failure.details).toEqual([{ path: '/mapPool/0/slug', message: 'required' }]);
  });

  it('defaults details to an empty array when the body has none', async () => {
    stubFetch(jsonResponse(409, { error: 'nope' }));

    const failure: unknown = await getMe().catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(ApiError);
    if (!(failure instanceof ApiError)) throw new Error('unreachable');
    expect(failure.details).toEqual([]);
  });

  it('calls every onUnauthorized listener on a 401 and stops after unsubscribe', async () => {
    stubFetch(jsonResponse(401, { error: 'unauthorized' }));
    const listener = vi.fn();
    const unsubscribe = onUnauthorized(listener);

    await expect(getMe()).rejects.toBeInstanceOf(ApiError);
    expect(listener).toHaveBeenCalledTimes(1);

    unsubscribe();
    await expect(getMe()).rejects.toBeInstanceOf(ApiError);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('resolves getGuilds to unavailable with no guilds on a 503', async () => {
    stubFetch(jsonResponse(503, { error: 'bot is not running', guilds: [] }));

    await expect(getGuilds('hello')).resolves.toEqual({ guilds: [], unavailable: true });
  });

  it('returns guilds from a 200 with unavailable false', async () => {
    stubFetch(
      jsonResponse(200, {
        guilds: [{ id: '123456789012345678', name: 'Test', iconUrl: null }],
      }),
    );

    await expect(getGuilds('hello')).resolves.toEqual({
      guilds: [{ id: '123456789012345678', name: 'Test', iconUrl: null }],
      unavailable: false,
    });
  });

  it('sends JSON with a content-type header and resolves putGlobalConfig to the version', async () => {
    const fetchMock = stubFetch(jsonResponse(200, { version: 7 }));

    await expect(putGlobalConfig('hello', { greeting: 'hi' })).resolves.toBe(7);

    expect(fetchMock).toHaveBeenCalledWith(
      '/api/v1/bots/hello/config/global',
      expect.objectContaining({
        method: 'PUT',
        body: JSON.stringify({ greeting: 'hi' }),
        headers: { 'content-type': 'application/json' },
      }),
    );
  });

  it('resolves sendTestAlert to the sent flag', async () => {
    stubFetch(jsonResponse(200, { sent: false }));

    await expect(sendTestAlert()).resolves.toBe(false);
  });

  it('builds the log stream URL with a default and an explicit tail', () => {
    expect(logStreamUrl('hello')).toBe('/api/v1/bots/hello/logs/stream?tail=200');
    expect(logStreamUrl('hello', 500)).toBe('/api/v1/bots/hello/logs/stream?tail=500');
  });
});
