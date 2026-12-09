/**
 * Resolves x-ui.previewValues for the embed preview (D-45). A conditional sample takes its `true`
 * or `false` text by the current value of the boolean top-level property it names; then `{field}`
 * inside the chosen text is replaced by the current value of that top-level string or number
 * property. Any other `{name}` stays as written. Pure: no React here.
 */
import type { PreviewSample } from '../types';

/** The top-level document the samples read: the effective value of every top-level property. */
type TopLevel = Readonly<Record<string, unknown>>;

/** One sample resolved to text against the current top-level values. */
export function resolvePreviewSample(sample: PreviewSample, topLevel: TopLevel): string {
  const chosen =
    typeof sample === 'string'
      ? sample
      : topLevel[sample.when] === true
        ? sample.true
        : sample.false;
  return chosen.replace(/\{(\w+)\}/g, (whole: string, name: string): string => {
    if (!Object.hasOwn(topLevel, name)) {
      return whole;
    }
    const value = topLevel[name];
    return typeof value === 'string' || typeof value === 'number' ? String(value) : whole;
  });
}

/** Every sample of x-ui.previewValues resolved, keyed by its placeholder name, in declared order. */
export function resolvePreviewValues(
  samples: Readonly<Record<string, PreviewSample>>,
  topLevel: TopLevel,
): Record<string, string> {
  return Object.fromEntries(
    Object.entries(samples).map(([name, sample]) => [name, resolvePreviewSample(sample, topLevel)]),
  );
}
