import type { Bot, PlatformEvent } from '../api/types';
import type { Tone } from './Badge';

/**
 * The single source for a bot's colour. Checked in this order:
 * bad: crash looping, or running and unreachable.
 * warn: unprovisioned, unknown, running and degraded, or a config push that failed.
 * neutral: stopped, starting or stopping, no health yet, or config still on its way.
 * good: running, health ok and config applied.
 */
export function botTone(bot: Bot): Tone {
  const health = bot.health?.status;
  if (bot.state === 'crash_looping') return 'bad';
  if (bot.state === 'running' && health === 'unreachable') return 'bad';
  if (bot.state === 'unprovisioned' || bot.state === 'unknown') return 'warn';
  if (bot.state === 'running' && health === 'degraded') return 'warn';
  if (bot.config.stale && bot.config.lastError !== null) return 'warn';
  if (bot.state === 'running' && health === 'ok' && !bot.config.stale) return 'good';
  return 'neutral';
}

/** Event colour by outcome: a crash loop, or a container that died without being stopped on purpose, is bad. */
export function eventTone(event: PlatformEvent): Tone {
  if (event.kind === 'crash_loop') return 'bad';
  if (event.kind === 'container.die' && event.payload?.['deliberate'] === false) return 'bad';
  if (event.kind === 'config.failed' || event.kind === 'login.denied') return 'warn';
  return 'neutral';
}
