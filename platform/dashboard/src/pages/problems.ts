import type { Bot, HealthSummary } from '../api/types';
import type { Tone } from '../components/Badge';
import { formatAgo } from '../components/TimeAgo';

/** 3 bad, 2 warn, 1 notice, 0 in progress or informational. */
export type Severity = 0 | 1 | 2 | 3;

/** The fixes a Needs-attention row can offer. */
export type FixKind = 'restart' | 'start' | 'logs' | 'config' | 'copy' | 'resend';

export interface Problem {
  /** Unique within the list: bot id and tag. */
  key: string;
  botId: string;
  botName: string;
  severity: Severity;
  tone: Tone;
  tag: string;
  text: string;
  fixes: readonly FixKind[];
  /** Shell lines to copy, for the unprovisioned row only. */
  command: string | null;
}

/** The two commands that provision a bot and recreate its container on the VM. */
export function provisionCommand(botId: string): string {
  return [
    `docker compose run --rm control-plane provision ${botId}`,
    `docker compose up -d --force-recreate --no-deps ${botId}`,
  ].join('\n');
}

const MINUTE_MS = 60_000;

/**
 * How long the bot has had its current health status, from the summary buckets. Counts back from the newest bucket
 * while the bucket matches `status`; a null bucket ends the run. Returns null when there is no summary, no bucket
 * for the bot, or the newest bucket does not match.
 */
export function forPhrase(
  summary: HealthSummary | undefined,
  botId: string,
  status: string,
  nowMs: number,
): string | null {
  if (summary === undefined) return null;
  const entry = summary.bots.find((bot) => bot.id === botId);
  if (entry === undefined) return null;
  const buckets = entry.buckets;
  let index = buckets.length - 1;
  if (index < 0 || buckets[index] !== status) return null;
  while (index > 0 && buckets[index - 1] === status) index -= 1;

  if (index === 0) {
    const hours = Math.round((buckets.length * summary.bucketMinutes) / 60);
    return `for over ${String(hours)} h`;
  }
  const onsetMs = Date.parse(summary.from) + index * summary.bucketMinutes * MINUTE_MS;
  const minutes = Math.max(0, Math.round((nowMs - onsetMs) / MINUTE_MS));
  if (minutes < 60) return `for about ${String(minutes)} min`;
  return `for about ${String(Math.round(minutes / 60))} h`;
}

interface Draft {
  severity: Severity;
  tone: Tone;
  tag: string;
  text: string;
  fixes: readonly FixKind[];
  command?: string;
}

function rowFor(bot: Bot, draft: Draft): Problem {
  return {
    key: `${bot.id}:${draft.tag}`,
    botId: bot.id,
    botName: bot.name,
    severity: draft.severity,
    tone: draft.tone,
    tag: draft.tag,
    text: draft.text,
    fixes: draft.fixes,
    command: draft.command ?? null,
  };
}

/** The row for the bot's state, or for its health while it runs. Null when there is nothing to report. */
function stateRow(bot: Bot, summary: HealthSummary | undefined, nowMs: number): Draft | null {
  const state: string = bot.state;
  if (state === 'unprovisioned') {
    return {
      severity: 2,
      tone: 'warn',
      tag: 'Not provisioned',
      text: 'It has no database schema or platform token yet. On the VM, provision it, then recreate its container:',
      fixes: ['copy'],
      command: provisionCommand(bot.id),
    };
  }
  if (state === 'crash_looping') {
    return {
      severity: 3,
      tone: 'bad',
      tag: 'Crash looping',
      text: 'The container kept exiting, so the platform stopped it. The logs show why.',
      fixes: ['logs'],
    };
  }
  if (state === 'unknown') {
    return {
      severity: 2,
      tone: 'warn',
      tag: 'State unknown',
      text: 'Docker did not report a state for its container.',
      fixes: ['logs'],
    };
  }
  if (state === 'stopped') {
    return {
      severity: 0,
      tone: 'neutral',
      tag: 'Stopped',
      text: 'Offline until someone starts it.',
      fixes: ['start'],
    };
  }
  if (state !== 'running') return null;

  const health = bot.health;
  if (health === null) {
    return {
      severity: 1,
      tone: 'neutral',
      tag: 'No health data',
      text: 'No health check has come back yet.',
      fixes: ['logs'],
    };
  }
  const checked = formatAgo(health.checkedAt, nowMs);
  const since = forPhrase(summary, bot.id, health.status, nowMs);
  const during = since === null ? '' : ` ${since}`;
  switch (health.status) {
    case 'unreachable':
      return {
        severity: 3,
        tone: 'bad',
        tag: 'Unreachable',
        text: `The health endpoint has not answered${during}; last checked ${checked}.`,
        fixes: ['restart'],
      };
    case 'degraded':
      return {
        severity: 2,
        tone: 'warn',
        tag: 'Degraded',
        text: `Health has reported degraded${during}; last checked ${checked}.`,
        fixes: ['logs'],
      };
    case 'starting':
    case 'stopping':
      return {
        severity: 0,
        tone: 'neutral',
        tag: 'Starting',
        text: 'Waiting for its first healthy check.',
        fixes: [],
      };
    default:
      return null;
  }
}

/** The configuration row, independent of the state row: a refused push, or one still on its way. */
function configRow(bot: Bot): Draft | null {
  const { storedVersion, appliedVersion, stale, lastError } = bot.config;
  if (stale && lastError !== null) {
    return {
      severity: 2,
      tone: 'warn',
      tag: 'Config not applied',
      text: `It runs v${String(appliedVersion ?? 0)}; v${String(storedVersion)} was refused: ${lastError}.`,
      fixes: ['resend', 'config'],
    };
  }
  if (stale) {
    return {
      severity: 0,
      tone: 'neutral',
      tag: 'Applying config',
      text: `v${String(storedVersion)} is on its way to the bot.`,
      fixes: [],
    };
  }
  return null;
}

/**
 * Every problem the operator can act on, worst first. A bot can have two rows: its state or health, and its
 * configuration. `summary` supplies the "for about N min" onset; without it the onset is left out.
 * `nowMs` is the clock the "last checked" and onset figures are measured against.
 */
export function problems(
  bots: readonly Bot[],
  summary: HealthSummary | undefined,
  nowMs: number,
): Problem[] {
  const out: Problem[] = [];
  for (const bot of bots) {
    const state = stateRow(bot, summary, nowMs);
    if (state !== null) out.push(rowFor(bot, state));
    const config = configRow(bot);
    if (config !== null) out.push(rowFor(bot, config));
  }
  return out.sort((a, b) => b.severity - a.severity);
}
