import type { Bot, HealthSummary } from '../api/types';
import type { Tone } from '../components/Badge';

/** Intents Discord only grants after the application enables them in the developer portal. */
const PRIVILEGED_INTENTS: readonly string[] = ['GuildMembers', 'GuildPresences', 'MessageContent'];

export function isPrivilegedIntent(name: string): boolean {
  return PRIVILEGED_INTENTS.includes(name);
}

/** "defaults" before the first write, "vA applied" when current, "vS pending" while a push is in flight, "stale: vA of vS" when the push failed. */
export function deliveryLabel(bot: Bot): string {
  const { storedVersion, appliedVersion, stale, lastError } = bot.config;
  if (storedVersion === 0) return 'defaults';
  if (!stale) return `v${String(appliedVersion ?? storedVersion)} applied`;
  if (lastError === null) return `v${String(storedVersion)} pending`;
  return `stale: v${String(appliedVersion ?? 0)} of v${String(storedVersion)}`;
}

/** Badge tone for the delivery label: neutral before the first write and while pending, warn when the push failed. */
export function deliveryTone(bot: Bot): 'good' | 'warn' | 'neutral' {
  const { storedVersion, stale, lastError } = bot.config;
  if (storedVersion === 0) return 'neutral';
  if (!stale) return 'good';
  return lastError === null ? 'neutral' : 'warn';
}

/** Props for the delivery badge: the last delivery error becomes the title only for a failed push. */
export function deliveryBadgeProps(bot: Bot): { title?: string } {
  const { lastError } = bot.config;
  if (deliveryTone(bot) !== 'warn' || lastError === null) return {};
  return { title: lastError };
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

/**
 * "1 problem", "2 problems": the count and the word, with a plural s unless the count is 1. Pass `plural` for
 * words that do not take a plain s ("push" becomes "pushes").
 */
export function pluralize(count: number, word: string, plural = `${word}s`): string {
  return `${String(count)} ${count === 1 ? word : plural}`;
}

/** Overview wording for the delivery badge: "v4 not applied" when the push failed, otherwise deliveryLabel. */
export function deliveryShortLabel(bot: Bot): string {
  const { storedVersion, stale, lastError } = bot.config;
  if (storedVersion !== 0 && stale && lastError !== null) {
    return `v${String(storedVersion)} not applied`;
  }
  return deliveryLabel(bot);
}

export interface OkShare {
  ok: number;
  total: number;
  /** Percent of the buckets with data that are ok, or null when no bucket has data. */
  percent: number | null;
}

/** The ok share over every bot's buckets that have data. Unprovisioned bots and null buckets do not count. */
export function healthOkShare(summary: HealthSummary | undefined): OkShare {
  let ok = 0;
  let total = 0;
  for (const bot of summary?.bots ?? []) {
    for (const bucket of bot.buckets) {
      if (bucket === null) continue;
      total += 1;
      if (bucket === 'ok') ok += 1;
    }
  }
  return { ok, total, percent: total === 0 ? null : (ok / total) * 100 };
}

/** Tile tone for the ok share: good from 99 %, warn from 90 %, bad below; neutral with no data. */
export function okShareTone(percent: number | null): Tone {
  if (percent === null) return 'neutral';
  if (percent >= 99) return 'good';
  if (percent >= 90) return 'warn';
  return 'bad';
}

/** The buckets of one bot in the health summary, or undefined when the summary does not list it. */
export function bucketsFor(
  summary: HealthSummary | undefined,
  botId: string,
): HealthSummary['bots'][number]['buckets'] | undefined {
  return summary?.bots.find((entry) => entry.id === botId)?.buckets;
}
