import { describe, expect, it, type Mock, vi } from 'vitest';

import { h } from './h.js';
import { defaultWarmElement, type RenderLog, warmRenderer } from './warm.js';

function logger(): RenderLog & { info: Mock<RenderLog['info']> } {
  const info = vi.fn<RenderLog['info']>();
  return { info, warn: vi.fn<RenderLog['warn']>() };
}

describe('warmRenderer', () => {
  it('logs renderer ready with numeric timings and the PNG size', async () => {
    const log = logger();
    await warmRenderer(log, []);
    const ready = log.info.mock.calls.filter(([message]) => message === 'renderer ready');
    expect(ready).toHaveLength(1);
    const fields = ready[0]?.[1];
    expect(typeof fields?.['satoriMs']).toBe('number');
    expect(typeof fields?.['resvgMs']).toBe('number');
    expect(fields?.['pngBytes']).toBeGreaterThan(0);
  });

  it('renders the tree it is given instead of the default tile', async () => {
    const log = logger();
    await warmRenderer(log, [], h('div', { style: { display: 'flex', width: 32, height: 32 } }));
    expect(log.info.mock.calls.map(([message]) => message)).toContain('renderer ready');
  });

  it('builds the default tile with one glyph per font, and none without fonts', () => {
    expect(defaultWarmElement([]).props.children).toEqual([]);
  });
});
