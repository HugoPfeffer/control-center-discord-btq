import { describe, expect, it } from 'vitest';
import { botTone, eventTone } from './tones';
import { makeBot, makeEvent } from './testFixtures';

describe('botTone', () => {
  it('is bad for a crash loop', () => {
    expect(botTone(makeBot({ state: 'crash_looping' }))).toBe('bad');
  });

  it('is bad for a running bot whose health is unreachable', () => {
    expect(
      botTone(
        makeBot({
          health: {
            status: 'unreachable',
            checkedAt: '2026-12-09T12:00:00.000Z',
            configVersion: 1,
            payload: {},
          },
        }),
      ),
    ).toBe('bad');
  });

  it('is warn when unprovisioned or unknown', () => {
    expect(botTone(makeBot({ state: 'unprovisioned', health: null }))).toBe('warn');
    expect(botTone(makeBot({ state: 'unknown', health: null }))).toBe('warn');
  });

  it('is warn for a running bot whose health is degraded', () => {
    expect(
      botTone(
        makeBot({
          health: {
            status: 'degraded',
            checkedAt: '2026-12-09T12:00:00.000Z',
            configVersion: 1,
            payload: {},
          },
        }),
      ),
    ).toBe('warn');
  });

  it('is warn when a config push failed', () => {
    const config = {
      storedVersion: 2,
      pushedVersion: 2,
      appliedVersion: 1,
      stale: true,
      lastError: 'schema rejected',
    };
    expect(botTone(makeBot({ config }))).toBe('warn');
  });

  it('is neutral for a stopped bot', () => {
    expect(botTone(makeBot({ state: 'stopped', health: null }))).toBe('neutral');
  });

  it('is neutral while the health check is starting or stopping', () => {
    expect(
      botTone(
        makeBot({
          health: {
            status: 'starting',
            checkedAt: '2026-12-09T12:00:00.000Z',
            configVersion: 1,
            payload: {},
          },
        }),
      ),
    ).toBe('neutral');
    expect(
      botTone(
        makeBot({
          health: {
            status: 'stopping',
            checkedAt: '2026-12-09T12:00:00.000Z',
            configVersion: 1,
            payload: {},
          },
        }),
      ),
    ).toBe('neutral');
  });

  it('is neutral when running with no health yet', () => {
    expect(botTone(makeBot({ health: null }))).toBe('neutral');
  });

  it('is neutral while a config version is on its way without an error', () => {
    const config = {
      storedVersion: 2,
      pushedVersion: 2,
      appliedVersion: 1,
      stale: true,
      lastError: null,
    };
    expect(botTone(makeBot({ config }))).toBe('neutral');
  });

  it('is good when running, healthy and configured', () => {
    expect(botTone(makeBot())).toBe('good');
  });
});

describe('eventTone', () => {
  it('is bad for a crash loop', () => {
    expect(eventTone(makeEvent('crash_loop'))).toBe('bad');
  });

  it('is bad for a container that died without a deliberate stop', () => {
    expect(eventTone(makeEvent('container.die', { deliberate: false }))).toBe('bad');
  });

  it('is neutral for a container that died on purpose', () => {
    expect(eventTone(makeEvent('container.die', { deliberate: true }))).toBe('neutral');
    expect(eventTone(makeEvent('container.die', null))).toBe('neutral');
  });

  it('is warn for a failed config push and a denied login', () => {
    expect(eventTone(makeEvent('config.failed'))).toBe('warn');
    expect(eventTone(makeEvent('login.denied'))).toBe('warn');
  });

  it('is neutral for everything else', () => {
    expect(eventTone(makeEvent('bot.started'))).toBe('neutral');
  });
});
