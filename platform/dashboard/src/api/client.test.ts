import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ApiError,
  fetchMedia,
  getGuilds,
  getMe,
  logStreamUrl,
  onUnauthorized,
  putGlobalConfig,
  sendTestAlert,
  uploadMedia,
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

  it('uploads an image as the raw body with its own type and resolves to the stored image', async () => {
    const stored = {
      id: 'a'.repeat(64),
      url: `https://cc.example/media/${'a'.repeat(64)}.png`,
      contentType: 'image/png',
      size: 4,
    };
    const fetchMock = stubFetch(jsonResponse(201, stored));
    const file = new File([new Uint8Array([137, 80, 78, 71])], 'logo.png', { type: 'image/png' });

    await expect(uploadMedia(file)).resolves.toEqual(stored);

    expect(fetchMock).toHaveBeenCalledWith('/api/v1/media', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'image/png' },
      body: file,
    });
  });

  it('sends application/octet-stream when the file type is not one the server accepts by name', async () => {
    const fetchMock = stubFetch(jsonResponse(201, {}));

    await uploadMedia(new File(['x'], 'logo', { type: '' }));
    await uploadMedia(new File(['x'], 'logo.svg', { type: 'image/svg+xml' }));

    for (const call of fetchMock.mock.calls) {
      expect(call[1]).toMatchObject({ headers: { 'content-type': 'application/octet-stream' } });
    }
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('throws ApiError with the server message on a refused upload, and reports a 401', async () => {
    stubFetch(jsonResponse(413, { error: 'the image is larger than 5 MiB' }));
    const failure: unknown = await uploadMedia(
      new File(['x'], 'big.png', { type: 'image/png' }),
    ).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(ApiError);
    if (!(failure instanceof ApiError)) throw new Error('unreachable');
    expect(failure.status).toBe(413);
    expect(failure.message).toBe('the image is larger than 5 MiB');

    stubFetch(jsonResponse(401, { error: 'unauthorized' }));
    const listener = vi.fn();
    const unsubscribe = onUnauthorized(listener);
    await expect(
      uploadMedia(new File(['x'], 'a.png', { type: 'image/png' })),
    ).rejects.toBeInstanceOf(ApiError);
    expect(listener).toHaveBeenCalledTimes(1);
    unsubscribe();
  });

  it('sends an audio clip as octet-stream and resolves to its answer, with the duration when present', async () => {
    const stored = {
      id: 'b'.repeat(64),
      url: `https://cc.example/media/${'b'.repeat(64)}.ogg`,
      contentType: 'audio/ogg',
      size: 14847,
      durationSeconds: 1,
    };
    const fetchMock = stubFetch(jsonResponse(201, stored));
    const file = new File([new Uint8Array(8)], 'sine.mp3', { type: 'audio/mpeg' });

    await expect(uploadMedia(file)).resolves.toEqual(stored);
    expect(fetchMock).toHaveBeenCalledWith('/api/v1/media', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/octet-stream' },
      body: file,
    });
  });

  it('fetches a stored file as a Blob on the same origin, and refuses one that is missing', async () => {
    const fetchMock = stubFetch(new Response(new Uint8Array([79, 103, 103, 83]), { status: 200 }));
    const blob = await fetchMedia('/media/x.ogg');
    expect(blob).toBeInstanceOf(Blob);
    expect(fetchMock).toHaveBeenCalledWith('/media/x.ogg', {
      method: 'GET',
      credentials: 'same-origin',
    });

    stubFetch(new Response('', { status: 404 }));
    await expect(fetchMedia('/media/missing.ogg')).rejects.toBeInstanceOf(ApiError);
  });

  it('builds the log stream URL with a default and an explicit tail', () => {
    expect(logStreamUrl('hello')).toBe('/api/v1/bots/hello/logs/stream?tail=200');
    expect(logStreamUrl('hello', 500)).toBe('/api/v1/bots/hello/logs/stream?tail=500');
  });
});
