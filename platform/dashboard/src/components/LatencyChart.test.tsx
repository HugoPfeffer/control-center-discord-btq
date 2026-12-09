import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { LatencyChart, latencyOf } from './LatencyChart';
import type { HealthSample } from '../api/types';
import { makeSample } from './testFixtures';

describe('latencyOf', () => {
  it('reads discord.latencyMs, the path the bot protocol defines', () => {
    const sample: HealthSample = {
      checkedAt: '2026-12-09T10:00:00.000Z',
      status: 'ok',
      configVersion: 1,
      payload: {
        status: 'ok',
        uptimeSeconds: 10,
        configVersion: 1,
        discord: { connected: true, latencyMs: 87, guildCount: 2 },
        checks: {},
      },
    };
    expect(latencyOf(sample)).toBe(87);
  });

  it('ignores a gateway key the protocol does not define', () => {
    const sample = makeSample(null, '2026-12-09T10:00:00.000Z');
    sample.payload = { gateway: { latencyMs: 12 } };
    expect(latencyOf(sample)).toBeNull();
  });
});

describe('LatencyChart', () => {
  it('names its summary: latest, median and max of the reported latency', () => {
    const samples = [
      makeSample(30, '2026-12-09T10:00:00.000Z'),
      makeSample(50, '2026-12-09T10:05:00.000Z'),
      makeSample(null, '2026-12-09T10:10:00.000Z'),
      makeSample(142, '2026-12-09T10:15:00.000Z'),
    ];
    render(<LatencyChart samples={samples} label="Gateway latency" />);
    expect(
      screen.getByRole('img', { name: 'Gateway latency: latest 142 ms, median 50 ms, max 142 ms' }),
    ).toBeInTheDocument();
  });

  it('says so when no sample has a latency', () => {
    render(
      <LatencyChart
        samples={[makeSample(null, '2026-12-09T10:00:00.000Z')]}
        label="Gateway latency"
      />,
    );
    expect(screen.getByText('No latency reported')).toBeInTheDocument();
    expect(
      screen.getByRole('img', { name: 'Gateway latency: no latency reported' }),
    ).toBeInTheDocument();
  });
});
