import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { HealthBucket } from '../api/types';
import { HealthLegend, HealthStrip, stripWords } from './HealthStrip';

describe('stripWords', () => {
  it('says there are no samples for an empty list or only empty buckets', () => {
    expect(stripWords([])).toBe('No samples yet');
    expect(stripWords([null, null, null])).toBe('No samples yet');
  });

  it('counts the ok share over the buckets that have data, and each other status in words', () => {
    const buckets: HealthBucket[] = [
      'ok',
      'ok',
      'ok',
      'degraded',
      'starting',
      'stopping',
      'unreachable',
      null,
    ];
    // Seven buckets have data: 3 ok (43 %), 1 degraded, 2 starting (starting and stopping), 1 unreachable.
    expect(stripWords(buckets)).toBe('43% ok · 1 degraded · 2 starting · 1 unreachable');
  });

  it('counts starting and stopping together as starting', () => {
    expect(stripWords(['starting', 'stopping'])).toBe('0% ok · 2 starting');
  });

  it('takes the ok share over buckets with data, ignoring the empty ones', () => {
    expect(stripWords(['ok', null, null, null])).toBe('100% ok');
    expect(stripWords(['ok', 'degraded', null, null])).toBe('50% ok · 1 degraded');
  });
});

describe('HealthStrip', () => {
  it('is an image named with the label and the status words', () => {
    render(<HealthStrip buckets={['ok', 'degraded', null]} label="Hello Bot" />);
    expect(
      screen.getByRole('img', { name: 'Hello Bot health, last 24 hours: 50% ok · 1 degraded' }),
    ).toBeInTheDocument();
  });

  it('gives one cell per bucket, coloured by status, with no data as its own class', () => {
    render(<HealthStrip buckets={['ok', 'unreachable', null]} label="Hello Bot" compact />);
    const strip = screen.getByRole('img');
    expect(strip).toHaveClass('health-strip', 'compact');
    const cells = strip.children;
    expect(cells).toHaveLength(3);
    expect(cells[0]).toHaveClass('health-cell', 'health-ok');
    expect(cells[1]).toHaveClass('health-unreachable');
    expect(cells[2]).toHaveClass('health-none');
  });
});

describe('HealthLegend', () => {
  it('names the four colours in words', () => {
    render(<HealthLegend />);
    expect(screen.getByText('ok')).toBeInTheDocument();
    expect(screen.getByText('degraded or starting')).toBeInTheDocument();
    expect(screen.getByText('unreachable')).toBeInTheDocument();
    expect(screen.getByText('no data')).toBeInTheDocument();
  });
});
