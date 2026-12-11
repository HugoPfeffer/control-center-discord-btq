import { describe, expect, it } from 'vitest';
import { manifestConfig, manifestFile } from './helpers.js';

/** The manifest 0.6.0 defaults that the points plan (section 2 and 3) pins. */
describe('manifest 0.6.0 defaults', () => {
  it('is version 0.6.0', async () => {
    expect((await manifestFile()).version).toBe('0.6.0');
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

  it('starts the message fields on the plan defaults', async () => {
    const defaults = (await manifestConfig()).defaults();
    expect(defaults.pointLabelSingular).toBe('ponto');
    expect(defaults.pointLabelPlural).toBe('pontos');
    expect(defaults.countedMessage).toBe(
      '✅ Treino pago, {user}! **+{gained}** · {streak} treinos seguidos · x{multiplier}. Você agora tem **{total}** no ranking.',
    );
    expect(defaults.progressMessage).toBe(
      'Próximo: x{nextMultiplier} no {nextAt}º treino seguido.',
    );
    expect(defaults.capMessage).toBe('Multiplicador máximo (x{multiplier}).');
    expect(defaults.penaltyMessage).toBe(
      '🔁 Nova sequência começando. A de {streakLost} treinos seguidos terminou (-{lost}).',
    );
    expect(defaults.restMessage).toBe('');
    expect(defaults.achievementMessage).toBe('🏅 Nova conquista: {achievement}!');
  });

  it('lets a dated adjustment omit its day, and keeps day out of required', async () => {
    const adjustments = (await manifestFile()).configSchema.properties['adjustments'];
    expect(adjustments?.items?.properties?.['day']).toBeDefined();
    expect(adjustments?.items?.required).not.toContain('day');
  });
});
