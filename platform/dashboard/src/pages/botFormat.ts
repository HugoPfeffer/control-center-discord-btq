import type { Bot } from '../api/types';

/** Intents Discord only grants after the application enables them in the developer portal. */
const PRIVILEGED_INTENTS: readonly string[] = ['GuildMembers', 'GuildPresences', 'MessageContent'];

export function isPrivilegedIntent(name: string): boolean {
  return PRIVILEGED_INTENTS.includes(name);
}

/** "defaults" before the first write, "stale: vA of vS" while the bot lags, else "vA applied". */
export function deliveryLabel(bot: Bot): string {
  const { storedVersion, appliedVersion, stale } = bot.config;
  if (storedVersion === 0) return 'defaults';
  if (stale) return `stale: v${String(appliedVersion ?? 0)} of v${String(storedVersion)}`;
  return `v${String(appliedVersion ?? storedVersion)} applied`;
}

/** Props for a stale delivery badge: the last delivery error becomes the title when there is one. */
export function deliveryBadgeProps(bot: Bot): { title?: string } {
  const props: { title?: string } = {};
  if (bot.config.lastError !== null) props.title = bot.config.lastError;
  return props;
}

/** Compact JSON text for an untyped payload, cut to `maxLength` characters with an ellipsis. */
export function summarizePayload(value: unknown, maxLength = 160): string {
  if (value === null || value === undefined) return '';
  const text: string = JSON.stringify(value);
  return text.length <= maxLength ? text : `${text.slice(0, maxLength - 1)}…`;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

/** The named checks of a health payload, as [name, result] pairs. Empty when the payload has none. */
export function healthChecks(payload: unknown): [string, string][] {
  const checks = asRecord(asRecord(payload)?.['checks']);
  if (checks === null) return [];
  return Object.entries(checks).map(([name, result]): [string, string] => [
    name,
    typeof result === 'string' ? result : summarizePayload(result),
  ]);
}

export interface DiscordSummary {
  connected: boolean;
  guildCount: number | null;
  latencyMs: number | null;
}

export function discordSummary(payload: unknown): DiscordSummary | null {
  const discord = asRecord(asRecord(payload)?.['discord']);
  if (discord === null) return null;
  const connected = discord['connected'] === true;
  const guildCount = discord['guildCount'];
  const latencyMs = discord['latencyMs'];
  return {
    connected,
    guildCount: typeof guildCount === 'number' ? guildCount : null,
    latencyMs: typeof latencyMs === 'number' ? latencyMs : null,
  };
}

/** "connected, N guilds, latency X ms" or "not connected". */
export function discordLine(payload: unknown): string {
  const discord = discordSummary(payload);
  if (discord?.connected !== true) return 'not connected';
  const guilds =
    discord.guildCount === null ? 'guilds unknown' : `${String(discord.guildCount)} guilds`;
  const latency =
    discord.latencyMs === null ? 'latency unknown' : `latency ${String(discord.latencyMs)} ms`;
  return `connected, ${guilds}, ${latency}`;
}
