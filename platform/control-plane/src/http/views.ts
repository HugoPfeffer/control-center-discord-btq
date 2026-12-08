/** API response shapes for the dashboard. Documented in openapi/dashboard.openapi.yaml. */
import type { BotRuntime } from '../supervisor/supervisor.js';
import type { DeliveryRow, HealthRow } from '../db/types.js';

export interface BotView {
  id: string;
  name: string;
  description: string | null;
  version: string | null;
  state: 'unprovisioned' | 'running' | 'stopped' | 'crash_looping' | 'unknown';
  desiredState: 'running' | 'stopped';
  container: { id: string; state: string; image: string; startedAt: string | null } | null;
  health: {
    status: string;
    checkedAt: string;
    configVersion: number | null;
    payload: Record<string, unknown>;
  } | null;
  config: {
    storedVersion: number;
    pushedVersion: number | null;
    appliedVersion: number | null;
    stale: boolean;
    lastError: string | null;
  };
  intents: string[];
  capabilities: Record<string, boolean>;
  guildCount: number | null;
  manifest: Record<string, unknown> | null;
}

export function botView(
  rt: BotRuntime,
  health: HealthRow | null,
  delivery: DeliveryRow | null,
  storedVersion: number,
): BotView {
  const manifest = rt.row?.manifest ?? null;
  const discord = (manifest?.['discord'] as { intents?: string[] } | undefined) ?? {};
  const caps = (manifest?.['capabilities'] as Record<string, boolean> | undefined) ?? {};
  const payload = health?.payload ?? null;
  const discordHealth = payload?.['discord'] as { guildCount?: number } | undefined;
  return {
    id: rt.id,
    name: rt.row?.name ?? rt.id,
    description: rt.row?.description ?? null,
    version: rt.row?.version ?? null,
    state: rt.row ? rt.row.state : 'unprovisioned',
    desiredState: rt.row?.desiredState ?? 'running',
    container: rt.container
      ? {
          id: rt.container.id.slice(0, 12),
          state: rt.container.state,
          image: rt.container.image,
          startedAt: rt.container.startedAt?.toISOString() ?? null,
        }
      : null,
    health: health
      ? {
          status: health.status,
          checkedAt: health.checkedAt.toISOString(),
          configVersion: health.configVersion,
          payload: health.payload,
        }
      : null,
    config: {
      storedVersion,
      pushedVersion: delivery?.pushedVersion ?? null,
      appliedVersion: delivery?.appliedVersion ?? null,
      stale: storedVersion > 0 && (delivery?.appliedVersion ?? 0) < storedVersion,
      lastError: delivery?.lastError ?? null,
    },
    intents: discord.intents ?? [],
    capabilities: caps,
    guildCount: typeof discordHealth?.guildCount === 'number' ? discordHealth.guildCount : null,
    manifest: rt.row?.manifest ?? null,
  };
}
