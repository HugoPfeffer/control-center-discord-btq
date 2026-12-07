import { describe, expect, it } from 'vitest';
import { EnvError, readEnv } from './env.js';

const base = {
  BOT_ID: 'hello',
  DISCORD_TOKEN: 'contract-test',
  DISCORD_APPLICATION_ID: '1',
  PLATFORM_URL: 'http://control-plane:8080/',
  PLATFORM_BOT_TOKEN: 'abc',
};

describe('readEnv', () => {
  it('reads the guaranteed variables and applies defaults', () => {
    expect(readEnv(base)).toEqual({
      botId: 'hello',
      discordToken: 'contract-test',
      discordApplicationId: '1',
      databaseUrl: null,
      platformUrl: 'http://control-plane:8080',
      platformBotToken: 'abc',
      logLevel: 'info',
      protocolPort: 8080,
    });
  });

  it('lists every missing variable at once', () => {
    expect(() => readEnv({ BOT_ID: 'x' })).toThrow(
      /DISCORD_TOKEN, DISCORD_APPLICATION_ID, PLATFORM_URL, PLATFORM_BOT_TOKEN/,
    );
  });

  it('validates LOG_LEVEL and PROTOCOL_PORT', () => {
    expect(() => readEnv({ ...base, LOG_LEVEL: 'loud' })).toThrow(EnvError);
    expect(() => readEnv({ ...base, PROTOCOL_PORT: 'eighty' })).toThrow(EnvError);
    expect(readEnv({ ...base, LOG_LEVEL: 'debug', PROTOCOL_PORT: '18080' })).toMatchObject({
      logLevel: 'debug',
      protocolPort: 18080,
    });
  });
});
