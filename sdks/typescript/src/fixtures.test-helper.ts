import type { BotManifest, ConfigSchema } from './protocol.js';

export const sampleSchema: ConfigSchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    greeting: {
      'x-scope': 'guild',
      type: 'string',
      minLength: 1,
      maxLength: 40,
      default: 'Hello',
      description: 'Word used by /hello.',
    },
    mapPool: {
      'x-scope': 'global',
      type: 'array',
      minItems: 1,
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['slug', 'name'],
        properties: {
          slug: { type: 'string', pattern: '^[a-z0-9_]+$' },
          name: { type: 'string' },
          thumbUrl: { type: 'string', format: 'uri' },
        },
      },
      default: [{ slug: 'mirage', name: 'Mirage' }],
    },
    announceChannelId: {
      'x-scope': 'guild',
      type: ['string', 'null'],
      default: null,
      'x-ui': { widget: 'channel' },
    },
    mode: {
      'x-scope': 'global',
      enum: ['quiet', 'loud'],
      default: 'quiet',
      'x-restartRequired': true,
    },
  },
};

export function sampleManifest(overrides: Partial<BotManifest> = {}): BotManifest {
  return {
    contractVersion: '1',
    id: 'sample',
    name: 'Sample',
    description: 'Fixture bot.',
    version: '0.1.0',
    runtime: { language: 'typescript', sdkVersion: '0.1.0' },
    discord: { intents: ['Guilds'], installScope: 'private' },
    configSchema: sampleSchema,
    capabilities: { scheduler: false, guildOverrides: true },
    ...overrides,
  };
}

export function captureLogger(): {
  lines: Record<string, unknown>[];
  write: (line: string) => void;
} {
  const lines: Record<string, unknown>[] = [];
  return {
    lines,
    write: (line) => {
      lines.push(JSON.parse(line) as Record<string, unknown>);
    },
  };
}
