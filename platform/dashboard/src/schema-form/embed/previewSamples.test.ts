import { describe, expect, it } from 'vitest';
import { resolvePreviewSample, resolvePreviewValues } from './previewSamples';
import type { PreviewSample } from '../types';

const RANKING: PreviewSample = {
  when: 'showMedals',
  true: '🥇 <@1> — **12 {pointLabelPlural}**\n**4.** <@4> — **1 {pointLabelSingular}**',
  false: '**1.** <@1> — **12 {pointLabelPlural}**\n**4.** <@4> — **1 {pointLabelSingular}**',
};

describe('resolvePreviewSample', () => {
  it('passes a plain string through, with its {field} filled', () => {
    expect(resolvePreviewSample('#1 of 8', { count: 8 })).toBe('#1 of 8');
    expect(resolvePreviewSample('{label} here', { label: 'treinos' })).toBe('treinos here');
  });

  it('picks the true sample when the boolean is true and the false sample otherwise', () => {
    expect(resolvePreviewSample(RANKING, { showMedals: true })).toContain('🥇');
    expect(resolvePreviewSample(RANKING, { showMedals: false })).toContain('**1.**');
    expect(resolvePreviewSample(RANKING, { showMedals: false })).not.toContain('🥇');
  });

  it('takes the false sample when the boolean is missing or not a boolean', () => {
    expect(resolvePreviewSample(RANKING, {})).toBe(
      resolvePreviewSample(RANKING, { showMedals: false }),
    );
    expect(resolvePreviewSample(RANKING, { showMedals: 'yes' })).toContain('**1.**');
  });

  it('fills {field} from the current string and number values', () => {
    const top = { showMedals: true, pointLabelPlural: 'pontos', pointLabelSingular: 'ponto' };
    expect(resolvePreviewSample(RANKING, top)).toBe(
      '🥇 <@1> — **12 pontos**\n**4.** <@4> — **1 ponto**',
    );
    expect(resolvePreviewSample('{total} total', { total: 3 })).toBe('3 total');
    expect(resolvePreviewSample('{total} total', { total: 2.5 })).toBe('2.5 total');
  });

  it('follows edits to the field that the sample names', () => {
    const before = resolvePreviewSample('{label}', { label: 'treinos' });
    const after = resolvePreviewSample('{label}', { label: 'sessões' });
    expect(before).toBe('treinos');
    expect(after).toBe('sessões');
  });

  it('leaves braces alone when the name is not a string or number top-level value', () => {
    const top = { showMedals: true, embed: { title: 'x' }, empty: undefined };
    expect(resolvePreviewSample('{showMedals} {embed} {empty} {ghost}', top)).toBe(
      '{showMedals} {embed} {empty} {ghost}',
    );
    expect(resolvePreviewSample('{constructor} {toString}', {})).toBe('{constructor} {toString}');
  });

  it('does not fill from a sample name, only from the top-level document', () => {
    expect(resolvePreviewSample('{season}', { season: 1 })).toBe('1');
  });
});

describe('resolvePreviewValues', () => {
  it('resolves every sample and keeps the declared order and names', () => {
    const resolved = resolvePreviewValues(
      { season: '1', ranking: RANKING, label: '{pointLabelPlural}' },
      { showMedals: false, pointLabelPlural: 'treinos', pointLabelSingular: 'treino' },
    );
    expect(Object.keys(resolved)).toEqual(['season', 'ranking', 'label']);
    expect(resolved['ranking']).toContain('**1.** <@1> — **12 treinos**');
    expect(resolved['label']).toBe('treinos');
  });
});
