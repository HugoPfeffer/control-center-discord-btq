import type * as React from 'react';
import { useEffect, useId, useRef, useState } from 'react';
import type { HealthSample } from '../api/types';

export interface LatencyChartProps {
  samples: HealthSample[];
  label: string;
}

const LEFT = 52;
const RIGHT = 12;
const TOP = 10;
const BOTTOM = 26;
const FALLBACK_WIDTH = 600;
const FALLBACK_HEIGHT = 200;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/** payload.gateway.latencyMs of one health sample, or null when the bot did not report it. */
export function latencyOf(sample: HealthSample): number | null {
  const gateway = sample.payload['gateway'];
  if (!isRecord(gateway)) return null;
  const ms = gateway['latencyMs'];
  return typeof ms === 'number' && Number.isFinite(ms) ? ms : null;
}

/** A top of three equal steps that is a round number of milliseconds. */
function niceMax(value: number): number {
  const raw = Math.max(value, 1);
  const magnitude = 10 ** Math.floor(Math.log10(raw / 3));
  const step =
    [1, 2, 2.5, 5, 10].map((m) => m * magnitude).find((candidate) => candidate * 3 >= raw) ??
    magnitude * 10;
  return step * 3;
}

function median(sorted: number[]): number {
  const middle = Math.floor(sorted.length / 2);
  const mid = sorted[middle] ?? 0;
  if (sorted.length % 2 === 1) return mid;
  return ((sorted[middle - 1] ?? 0) + mid) / 2;
}

function clock(iso: string): string {
  return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

/** Gateway latency over the samples, as an area chart. Gaps where a sample has no number. */
export function LatencyChart({ samples, label }: LatencyChartProps): React.JSX.Element {
  const boxRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const gradientId = `latency-${useId().replaceAll(':', '')}`;

  useEffect(() => {
    const box = boxRef.current;
    if (box === null || !('ResizeObserver' in window)) return;
    const observer = new ResizeObserver(() => {
      setSize({ width: box.clientWidth, height: box.clientHeight });
    });
    observer.observe(box);
    return () => {
      observer.disconnect();
    };
  }, []);

  const values = samples.map(latencyOf);
  const numbers = values.filter((value): value is number => value !== null);

  if (numbers.length === 0) {
    return (
      <div
        className="chart grow"
        ref={boxRef}
        role="img"
        aria-label={`${label}: no latency reported`}
      >
        <p className="muted chart-empty">No latency reported</p>
      </div>
    );
  }

  const latest = numbers[numbers.length - 1] ?? 0;
  const sorted = [...numbers].sort((a, b) => a - b);
  const summary = `${label}: latest ${String(Math.round(latest))} ms, median ${String(Math.round(median(sorted)))} ms, max ${String(Math.round(sorted[sorted.length - 1] ?? 0))} ms`;

  const width = size.width > 0 ? size.width : FALLBACK_WIDTH;
  const height = size.height > 0 ? size.height : FALLBACK_HEIGHT;
  const max = niceMax(sorted[sorted.length - 1] ?? 0);
  const innerWidth = width - LEFT - RIGHT;
  const baseline = height - BOTTOM;
  const plotHeight = baseline - TOP;
  const x = (index: number): number =>
    values.length <= 1 ? LEFT + innerWidth / 2 : LEFT + (index * innerWidth) / (values.length - 1);
  const y = (value: number): number => TOP + plotHeight * (1 - value / max);

  // Split the line at gaps so a missing sample leaves a visible break.
  const segments: { index: number; value: number }[][] = [];
  let current: { index: number; value: number }[] = [];
  values.forEach((value, index) => {
    if (value === null) {
      if (current.length > 0) segments.push(current);
      current = [];
    } else {
      current.push({ index, value });
    }
  });
  if (current.length > 0) segments.push(current);

  const gridValues = [0, 1, 2, 3].map((step) => (max * step) / 3);
  const timeLabels = [
    0,
    Math.floor((samples.length - 1) / 3),
    Math.floor((2 * (samples.length - 1)) / 3),
    samples.length - 1,
  ];
  const anchors = ['start', 'middle', 'middle', 'end'] as const;

  return (
    <div className="chart grow" ref={boxRef} role="img" aria-label={summary}>
      <svg width={width} height={height} aria-hidden="true" focusable="false">
        <defs>
          <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" style={{ stopColor: 'var(--mint-fill)', stopOpacity: 0.42 }} />
            <stop offset="1" style={{ stopColor: 'var(--mint-fill)', stopOpacity: 0 }} />
          </linearGradient>
        </defs>
        {gridValues.map((value) => (
          <g key={value}>
            <line className="grid-line" x1={LEFT} x2={width - RIGHT} y1={y(value)} y2={y(value)} />
            <text x={LEFT - 8} y={y(value) + 4} textAnchor="end">
              {`${String(Math.round(value))} ms`}
            </text>
          </g>
        ))}
        {timeLabels.map((sampleIndex, position) => {
          const sample = samples[sampleIndex];
          if (sample === undefined) return null;
          return (
            <text key={position} x={x(sampleIndex)} y={height - 6} textAnchor={anchors[position]}>
              {clock(sample.checkedAt)}
            </text>
          );
        })}
        {segments.map((segment) => {
          const first = segment[0];
          const last = segment[segment.length - 1];
          if (first === undefined || last === undefined) return null;
          const line = segment.map(
            (point) => `${x(point.index).toFixed(1)},${y(point.value).toFixed(1)}`,
          );
          const key = first.index;
          return (
            <g key={key}>
              <path
                d={`M${x(first.index).toFixed(1)},${String(baseline)} L${line.join(' L')} L${x(last.index).toFixed(1)},${String(baseline)} Z`}
                style={{ fill: `url(#${gradientId})` }}
              />
              <path
                d={`M${line.join(' L')}`}
                style={{
                  fill: 'none',
                  stroke: 'var(--mint-fill)',
                  strokeWidth: 2,
                  strokeLinejoin: 'round',
                }}
              />
            </g>
          );
        })}
      </svg>
    </div>
  );
}
