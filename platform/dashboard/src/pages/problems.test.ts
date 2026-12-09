import { describe, expect, it } from 'vitest';
import type { Bot, HealthBucket, HealthSummary } from '../api/types';
import { makeBot } from '../components/testFixtures';
import { forPhrase, problems, provisionCommand } from './problems';

/** The clock the tests measure from: 12:10 on 9 Dec. The summary window starts exactly 24 h earlier. */
const NOW = Date.parse('2026-12-09T12:10:00.000Z');
const FROM = '2026-12-08T12:10:00.000Z';
const BUCKETS = 96;

function bucketsEndingWith(
  status: HealthBucket,
  count: number,
  rest: HealthBucket = 'ok',
): HealthBucket[] {
  return [
    ...Array.from({ length: BUCKETS - count }, () => rest),
    ...Array.from({ length: count }, () => status),
  ];
}

function summaryFor(entries: Record<string, HealthBucket[]>): HealthSummary {
  return {
    from: FROM,
    bucketMinutes: 15,
    bots: Object.entries(entries).map(([id, buckets]) => ({ id, buckets })),
  };
}

const RECENT = '2026-12-09T12:08:00.000Z'; // "2 min ago" at NOW

describe('provisionCommand', () => {
  it('gives the provision and the recreate command, one per line', () => {
    expect(provisionCommand('hello')).toBe(
      'docker compose run --rm control-plane provision hello\ndocker compose up -d --force-recreate --no-deps hello',
    );
  });
});

describe('forPhrase', () => {
  it('counts the run back from the newest bucket and reports its onset in minutes', () => {
    const summary = summaryFor({ hello: bucketsEndingWith('unreachable', 3) });
    expect(forPhrase(summary, 'hello', 'unreachable', NOW)).toBe('for about 45 min');
  });

  it('reports hours once the run is an hour or longer', () => {
    const summary = summaryFor({ hello: bucketsEndingWith('degraded', 12) });
    expect(forPhrase(summary, 'hello', 'degraded', NOW)).toBe('for about 3 h');
  });

  it('says for over 24 h when the whole window has the status', () => {
    const summary = summaryFor({ hello: bucketsEndingWith('unreachable', BUCKETS) });
    expect(forPhrase(summary, 'hello', 'unreachable', NOW)).toBe('for over 24 h');
  });

  it('stops the run at a null bucket', () => {
    const buckets = bucketsEndingWith('unreachable', 2);
    buckets[BUCKETS - 3] = null;
    expect(forPhrase(summaryFor({ hello: buckets }), 'hello', 'unreachable', NOW)).toBe(
      'for about 30 min',
    );
  });

  it('is null without a summary, for an unlisted bot, or when the newest bucket differs', () => {
    const summary = summaryFor({ hello: bucketsEndingWith('ok', 1) });
    expect(forPhrase(undefined, 'hello', 'ok', NOW)).toBeNull();
    expect(forPhrase(summary, 'tracker', 'ok', NOW)).toBeNull();
    expect(forPhrase(summary, 'hello', 'unreachable', NOW)).toBeNull();
  });
});

describe('problems', () => {
  it('returns nothing for a healthy, configured, running bot', () => {
    expect(problems([makeBot({})], undefined, NOW)).toEqual([]);
  });

  it('returns nothing for no bots', () => {
    expect(problems([], undefined, NOW)).toEqual([]);
  });

  it('flags an unprovisioned bot with the provisioning commands to copy', () => {
    const [row] = problems(
      [
        makeBot({
          id: 'newbie',
          name: 'Newbie',
          state: 'unprovisioned',
          container: null,
          health: null,
        }),
      ],
      undefined,
      NOW,
    );
    expect(row).toMatchObject({
      key: 'newbie:Not provisioned',
      botId: 'newbie',
      botName: 'Newbie',
      severity: 2,
      tone: 'warn',
      tag: 'Not provisioned',
      fixes: ['copy'],
      command: provisionCommand('newbie'),
    });
    expect(row?.text).toBe(
      'It has no database schema or platform token yet. On the VM, provision it, then recreate its container:',
    );
  });

  it('flags a crash-looping bot as bad with a logs fix', () => {
    const [row] = problems(
      [makeBot({ state: 'crash_looping', container: null, health: null })],
      undefined,
      NOW,
    );
    expect(row).toMatchObject({ severity: 3, tone: 'bad', tag: 'Crash looping', fixes: ['logs'] });
    expect(row?.text).toBe(
      'The container kept exiting, so the platform stopped it. The logs show why.',
    );
  });

  it('flags a bot in unknown state as warn with a logs fix', () => {
    const [row] = problems(
      [makeBot({ state: 'unknown', container: null, health: null })],
      undefined,
      NOW,
    );
    expect(row).toMatchObject({ severity: 2, tone: 'warn', tag: 'State unknown', fixes: ['logs'] });
    expect(row?.text).toBe('Docker did not report a state for its container.');
  });

  it('flags a stopped bot as a neutral notice with a start fix', () => {
    const [row] = problems(
      [makeBot({ state: 'stopped', container: null, health: null })],
      undefined,
      NOW,
    );
    expect(row).toMatchObject({
      severity: 0,
      tone: 'neutral',
      tag: 'Stopped',
      text: 'Offline until someone starts it.',
      fixes: ['start'],
    });
  });

  it('flags a running bot with no health check yet as a neutral notice with a logs fix', () => {
    const [row] = problems([makeBot({ health: null })], undefined, NOW);
    expect(row).toMatchObject({
      severity: 1,
      tone: 'neutral',
      tag: 'No health data',
      text: 'No health check has come back yet.',
      fixes: ['logs'],
    });
  });

  it('shows the onset of an unreachable bot from the summary, with a restart fix', () => {
    const health = makeBot({
      health: { status: 'unreachable', checkedAt: RECENT, configVersion: 1, payload: {} },
    });
    const summary = summaryFor({ hello: bucketsEndingWith('unreachable', 3) });
    const [row] = problems([health], summary, NOW);
    expect(row).toMatchObject({ severity: 3, tone: 'bad', tag: 'Unreachable', fixes: ['restart'] });
    expect(row?.text).toBe(
      'The health endpoint has not answered for about 45 min; last checked 2 min ago.',
    );
  });

  it('leaves the onset out of an unreachable row when there is no summary', () => {
    const health = makeBot({
      health: { status: 'unreachable', checkedAt: RECENT, configVersion: 1, payload: {} },
    });
    const [row] = problems([health], undefined, NOW);
    expect(row?.text).toBe('The health endpoint has not answered; last checked 2 min ago.');
  });

  it('flags a degraded bot as warn with the onset and a logs fix', () => {
    const health = makeBot({
      health: { status: 'degraded', checkedAt: RECENT, configVersion: 1, payload: {} },
    });
    const summary = summaryFor({ hello: bucketsEndingWith('degraded', 1) });
    const [row] = problems([health], summary, NOW);
    expect(row).toMatchObject({ severity: 2, tone: 'warn', tag: 'Degraded', fixes: ['logs'] });
    expect(row?.text).toBe(
      'Health has reported degraded for about 15 min; last checked 2 min ago.',
    );
  });

  it('shows a neutral starting row with no fix while health is starting or stopping', () => {
    for (const status of ['starting', 'stopping']) {
      const [row] = problems(
        [makeBot({ health: { status, checkedAt: RECENT, configVersion: 1, payload: {} } })],
        undefined,
        NOW,
      );
      expect(row).toMatchObject({
        severity: 0,
        tone: 'neutral',
        tag: 'Starting',
        text: 'Waiting for its first healthy check.',
        fixes: [],
      });
    }
  });

  it('flags a refused configuration push with resend and config fixes', () => {
    const [row] = problems(
      [
        makeBot({
          config: {
            storedVersion: 4,
            pushedVersion: 4,
            appliedVersion: 2,
            stale: true,
            lastError: 'timeout',
          },
        }),
      ],
      undefined,
      NOW,
    );
    expect(row).toMatchObject({
      severity: 2,
      tone: 'warn',
      tag: 'Config not applied',
      fixes: ['resend', 'config'],
    });
    expect(row?.text).toBe('It runs v2; v4 was refused: timeout.');
  });

  it('treats a missing applied version as v0 in a refused push', () => {
    const [row] = problems(
      [
        makeBot({
          config: {
            storedVersion: 4,
            pushedVersion: 4,
            appliedVersion: null,
            stale: true,
            lastError: 'x',
          },
        }),
      ],
      undefined,
      NOW,
    );
    expect(row?.text).toBe('It runs v0; v4 was refused: x.');
  });

  it('shows a config push still on its way as a neutral notice with no fix', () => {
    const [row] = problems(
      [
        makeBot({
          config: {
            storedVersion: 5,
            pushedVersion: 5,
            appliedVersion: 4,
            stale: true,
            lastError: null,
          },
        }),
      ],
      undefined,
      NOW,
    );
    expect(row).toMatchObject({
      severity: 0,
      tone: 'neutral',
      tag: 'Applying config',
      text: 'v5 is on its way to the bot.',
      fixes: [],
    });
  });

  it('gives a bot with a state problem and a refused push two independent rows', () => {
    const rows = problems(
      [
        makeBot({
          id: 'tracker',
          name: 'CS2 Tracker',
          health: { status: 'degraded', checkedAt: RECENT, configVersion: 1, payload: {} },
          config: {
            storedVersion: 4,
            pushedVersion: 4,
            appliedVersion: 2,
            stale: true,
            lastError: 'timeout',
          },
        }),
      ],
      undefined,
      NOW,
    );
    expect(rows.map((row) => row.tag)).toEqual(['Degraded', 'Config not applied']);
    expect(rows.map((row) => row.key)).toEqual(['tracker:Degraded', 'tracker:Config not applied']);
  });

  it('sorts worst first and keeps the input order for equal severities', () => {
    const bots: Bot[] = [
      makeBot({ id: 'a', name: 'A', state: 'stopped', container: null, health: null }),
      makeBot({ id: 'b', name: 'B', state: 'crash_looping', container: null, health: null }),
      makeBot({ id: 'c', name: 'C', state: 'stopped', container: null, health: null }),
      makeBot({
        id: 'd',
        name: 'D',
        health: { status: 'unreachable', checkedAt: RECENT, configVersion: 1, payload: {} },
      }),
    ];
    const rows = problems(bots, undefined, NOW);
    expect(rows.map((row) => row.botId)).toEqual(['b', 'd', 'a', 'c']);
    expect(rows.map((row) => row.severity)).toEqual([3, 3, 0, 0]);
  });
});
