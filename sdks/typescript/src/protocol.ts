/**
 * Named protocol types, derived from the generated OpenAPI types so the wire
 * shapes come from platform/protocol and not from this package.
 */
import type { components } from './generated/bot-protocol.js';

export type Health = components['schemas']['Health'];
export type HealthStatus = components['schemas']['HealthStatus'];
export type CheckResult = components['schemas']['CheckResult'];
export type Guild = components['schemas']['Guild'];
export type GuildList = components['schemas']['GuildList'];
export type ConfigApplied = components['schemas']['ConfigApplied'];
export type ConfigRejected = components['schemas']['ConfigRejected'];
export type ConfigRejectReason = ConfigRejected['reasons'][number];
export type ShutdownAccepted = components['schemas']['ShutdownAccepted'];
export type ProtocolError = components['schemas']['Error'];

/** OpenAPI's bare `type: object` generates `Record<string, never>`; the real values are JSON objects. */
export type ConfigDocument = Record<string, unknown>;

export type ConfigPayload = Omit<components['schemas']['ConfigPayload'], 'global' | 'guilds'> & {
  global: ConfigDocument;
  guilds: Record<string, ConfigDocument>;
};

export type ConfigScope = 'global' | 'guild';

/** One property of a bot's configSchema. JSON Schema 2020-12 plus the platform extensions. */
export interface ConfigPropertySchema {
  'x-scope'?: ConfigScope;
  'x-restartRequired'?: boolean;
  'x-ui'?: {
    widget?: 'textarea' | 'color' | 'channel' | 'role' | 'duration' | 'embed' | 'audio';
    order?: number;
    group?: string;
    help?: string;
    /**
     * Sample text for {name} placeholders in an embed preview. Only with widget "embed". A sample is
     * a string, or { when, true, false } picked by the boolean top-level property named in when (D-45).
     */
    previewValues?: Record<string, string | { when: string; true: string; false: string }>;
    /** Top-level string properties the embed preview can show above the embed. Only with widget "embed". */
    previewMessages?: string[];
  };
  type?: string | string[];
  description?: string;
  default?: unknown;
  enum?: unknown[];
  const?: unknown;
  properties?: Record<string, ConfigPropertySchema>;
  required?: string[];
  items?: ConfigPropertySchema;
  additionalProperties?: boolean | ConfigPropertySchema;
  [keyword: string]: unknown;
}

export interface ConfigSchema {
  type: 'object';
  additionalProperties: false;
  properties: Record<string, ConfigPropertySchema>;
  required?: string[];
  [keyword: string]: unknown;
}

export type BotManifest = Omit<components['schemas']['manifest.schema'], 'configSchema'> & {
  configSchema: ConfigSchema;
};

export type GatewayIntentName = BotManifest['discord']['intents'][number];

export const CONTRACT_VERSION = '1';

/** The DISCORD_TOKEN value that makes the SDK skip the gateway. Used by the contract tests. */
export const CONTRACT_TEST_TOKEN = 'contract-test';
