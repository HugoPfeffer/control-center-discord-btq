import { describe, expect, it } from 'vitest';
import { EnvError, readEnv } from './env.js';

const BASE = {
  PLATFORM_DB_URL: 'postgres://x:y@localhost/platform', // trufflehog:ignore
  SESSION_SECRET: 'unit-test-session-secret-0123456789',
};

describe('readEnv TRANSCODER_IMAGE (D-57)', () => {
  it('is null when unset or empty, so the local transcoder is chosen', () => {
    expect(readEnv(BASE).transcoderImage).toBeNull();
    expect(readEnv({ ...BASE, TRANSCODER_IMAGE: '' }).transcoderImage).toBeNull();
  });

  it('keeps a registry image reference', () => {
    const image = 'ghcr.io/hugopfeffer/control-center-discord-btq/transcoder:main';
    expect(readEnv({ ...BASE, TRANSCODER_IMAGE: image }).transcoderImage).toBe(image);
    expect(
      readEnv({ ...BASE, TRANSCODER_IMAGE: 'localhost/platform-transcoder:dev' }).transcoderImage,
    ).toBe('localhost/platform-transcoder:dev');
  });

  it('refuses a value that is not an image reference', () => {
    expect(() => readEnv({ ...BASE, TRANSCODER_IMAGE: 'bad image; rm' })).toThrow(EnvError);
    expect(() => readEnv({ ...BASE, TRANSCODER_IMAGE: '-flag' })).toThrow(EnvError);
  });
});
