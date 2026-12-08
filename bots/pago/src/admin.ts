/**
 * What /pago-admin does, without Discord. The handler turns the interaction
 * into an `AdminCommand`, asks `rejectAdmin` whether to refuse it before the
 * database is touched, and otherwise posts what `runAdmin` returns.
 */
import type { BotConfig } from './config.generated.js';
import { dayKey, pointsLabel } from './ranking.js';
import type { CheckinStore, DeletedRows, SeasonSummary } from './store.js';

/** What an administrator types in `confirmar` to let `/pago-admin apagar` delete. */
export const DELETE_CONFIRMATION = 'APAGAR';

/** Bounds of `/pago-admin ajustar pontos`. */
export const MAX_ADJUSTMENT = 1000;

/** Seasons `/pago-admin temporadas` lists before it counts the rest, to stay under Discord's 2000 characters. */
export const MAX_SEASON_LINES = 15;

export const DELETE_TARGETS = ['atual', 'anteriores'] as const;

export type DeleteTarget = (typeof DELETE_TARGETS)[number];

export function isDeleteTarget(value: string): value is DeleteTarget {
  return (DELETE_TARGETS as readonly string[]).includes(value);
}

export type AdminCommand =
  | { kind: 'nova-temporada' }
  | { kind: 'temporadas' }
  | { kind: 'ajustar'; userId: string; points: number; reason: string }
  | { kind: 'desfazer'; userId: string }
  | { kind: 'apagar'; target: DeleteTarget; confirmation: string };

export interface AdminRequest {
  store: CheckinStore;
  guildId: string;
  /** The administrator who sent the command. */
  actorId: string;
  /** When they sent it. */
  now: Date;
  /** The guild's effective configuration, read for this interaction. */
  settings: BotConfig;
}

/** Only the season list is private. Everything that changes the ranking is announced. */
export function isPrivate(command: AdminCommand): boolean {
  return command.kind === 'temporadas';
}

/** The reason to refuse a command without running it, or null when it may run. */
export function rejectAdmin(command: AdminCommand): string | null {
  if (command.kind === 'ajustar' && command.points === 0) {
    return 'Nada foi ajustado: informe um número de pontos diferente de zero.';
  }
  if (command.kind === 'apagar' && command.confirmation !== DELETE_CONFIRMATION) {
    return `Nada foi apagado. Apagar não tem volta: para confirmar, escreva ${DELETE_CONFIRMATION} no campo \`confirmar\`.`;
  }
  return null;
}

function plural(count: number, one: string, many: string): string {
  return `${String(count)} ${count === 1 ? one : many}`;
}

function deletedLabel(deleted: DeletedRows): string {
  return `${plural(deleted.checkins, 'check-in', 'check-ins')} e ${plural(deleted.adjustments, 'ajuste', 'ajustes')}`;
}

function seasonLine(summary: SeasonSummary): string {
  const name = `**Temporada ${String(summary.season)}**${summary.current ? ' (atual)' : ''}`;
  // <t:…:d> renders as a date in each reader's own locale and timezone.
  const started =
    summary.startedAt === null
      ? 'desde o começo'
      : `desde <t:${String(Math.floor(summary.startedAt.getTime() / 1000))}:d>`;
  const counts = [
    plural(summary.members, 'participante', 'participantes'),
    plural(summary.checkins, 'check-in', 'check-ins'),
    plural(summary.adjustments, 'ajuste', 'ajustes'),
  ].join(', ');
  return `${name}, ${started}: ${counts}`;
}

export async function runAdmin(command: AdminCommand, request: AdminRequest): Promise<string> {
  const { store, guildId, actorId, settings } = request;
  const actor = `<@${actorId}>`;

  switch (command.kind) {
    case 'nova-temporada': {
      const season = await store.startSeason(guildId, actorId);
      return `🏁 ${actor} começou a **temporada ${String(season)}**. O ranking recomeça do zero e todo mundo pode usar \`/pago\` de novo hoje. As temporadas anteriores continuam guardadas.`;
    }

    case 'temporadas': {
      const seasons = await store.listSeasons(guildId);
      const lines = seasons.slice(0, MAX_SEASON_LINES).map(seasonLine);
      const hidden = seasons.length - lines.length;
      if (hidden > 0)
        lines.push(`… e mais ${plural(hidden, 'temporada antiga', 'temporadas antigas')}`);
      return lines.join('\n');
    }

    case 'ajustar': {
      const { userId, points } = command;
      const reason = command.reason.trim();
      await store.addAdjustment({ guildId, userId, points, reason, createdBy: actorId });
      const { rows } = await store.loadRanking(guildId);
      const total = rows.find((row) => row.userId === userId)?.total ?? 0;
      const change = `${points > 0 ? '+' : ''}${pointsLabel(points, settings)}`;
      return [
        `✏️ ${actor} ajustou <@${userId}> em **${change}**.`,
        ...(reason === '' ? [] : [`Motivo: ${reason}`]),
        `Total agora: **${pointsLabel(total, settings)}**.`,
      ].join('\n');
    }

    case 'desfazer': {
      const { userId } = command;
      const day = dayKey(request.now, settings.timezone, settings.dayStartHour);
      const undone = await store.undoCheckin(guildId, userId, day);
      return undone
        ? `↩️ ${actor} desfez o check-in de hoje de <@${userId}>. Os pontos saíram do ranking e o próximo \`/pago\` de hoje volta a contar.`
        : `<@${userId}> não tem check-in hoje nesta temporada. Nada foi desfeito.`;
    }

    case 'apagar': {
      if (command.target === 'atual') {
        const deleted = await store.deleteCurrentSeason(guildId);
        if (deleted.checkins + deleted.adjustments === 0) {
          return `A temporada ${String(deleted.season)} não tem nada para apagar.`;
        }
        return `🗑️ ${actor} apagou a temporada ${String(deleted.season)}, a atual: ${deletedLabel(deleted)}. O ranking está vazio e todo mundo pode usar \`/pago\` de novo hoje.`;
      }
      const deleted = await store.deleteOlderSeasons(guildId);
      // An earlier season can be empty and still have its start on record.
      if (deleted.checkins + deleted.adjustments + deleted.seasons === 0) {
        return `Não há nada para apagar antes da temporada ${String(deleted.season)}.`;
      }
      return `🗑️ ${actor} apagou as temporadas anteriores à ${String(deleted.season)}: ${deletedLabel(deleted)}. A temporada atual não mudou.`;
    }
  }
}
