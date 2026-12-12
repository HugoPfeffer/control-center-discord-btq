import { describe, expect, it } from 'vitest';
import { manifestConfig, manifestFile } from './helpers.js';

/** The manifest 0.7.0: the points plan defaults (D-51) and the /pago embed (D-53, docs/16 section 1a). */
describe('manifest 0.7.0 defaults', () => {
  it('is version 0.7.0', async () => {
    expect((await manifestFile()).version).toBe('0.7.0');
  });

  it('starts the streak fields on the plan defaults', async () => {
    const defaults = (await manifestConfig()).defaults();
    expect(defaults.streakSteps).toEqual([
      { fromStreak: 3, multiplier: 2 },
      { fromStreak: 5, multiplier: 3 },
    ]);
    expect(defaults.streakPenalty).toBe('bonus');
    expect(defaults.restWeekdays).toEqual(['sábado', 'domingo']);
    expect(defaults.pausedDays).toEqual([]);
  });

  it('keeps the point labels and declares none of the removed templates', async () => {
    const defaults = (await manifestConfig()).defaults();
    expect(defaults.pointLabelSingular).toBe('ponto');
    expect(defaults.pointLabelPlural).toBe('pontos');
    const keys = Object.keys((await manifestFile()).configSchema.properties);
    for (const removed of [
      'embed',
      'countedMessage',
      'repeatMessage',
      'progressMessage',
      'capMessage',
      'achievementMessage',
      'penaltyMessage',
      'restMessage',
    ]) {
      expect(keys).not.toContain(removed);
    }
  });

  it('groups the fields as docs/16 section 3.1 and 1a say, in order', async () => {
    const properties = (await manifestFile()).configSchema.properties as Record<
      string,
      { 'x-ui'?: { group?: string; order?: number } }
    >;
    const group = (name: string): string[] =>
      Object.entries(properties)
        .filter(([, node]) => node['x-ui']?.group === name)
        .sort(([, a], [, b]) => (a['x-ui']?.order ?? 0) - (b['x-ui']?.order ?? 0))
        .map(([key]) => key);
    expect(group('/pago')).toEqual(['pagoEmbed']);
    expect(group('/ranking and /stats')).toEqual([
      'imageTheme',
      'showFigure',
      'imageCooldownSeconds',
      'statsEphemeral',
      'rankingEphemeral',
      'rankingSize',
      'emptyRankingText',
      'showMedals',
    ]);
    expect(group('Shared by all commands')).toEqual([
      'timezone',
      'dayStartHour',
      'pointsPerCheckin',
      'pointLabelSingular',
      'pointLabelPlural',
      'streakSteps',
      'streakPenalty',
      'restWeekdays',
      'pausedDays',
      'season',
      'adjustments',
    ]);
    // Every field is in one of the three groups, and the groups come in that order.
    expect(Object.keys(properties)).toEqual([
      ...group('/pago'),
      ...group('/ranking and /stats'),
      ...group('Shared by all commands'),
    ]);
  });

  it('lets a dated adjustment omit its day, and keeps day out of required', async () => {
    const adjustments = (await manifestFile()).configSchema.properties['adjustments'];
    expect(adjustments?.items?.properties?.['day']).toBeDefined();
    expect(adjustments?.items?.required).not.toContain('day');
  });
});
