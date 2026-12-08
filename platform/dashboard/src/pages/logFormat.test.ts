import { describe, expect, it } from 'vitest';
import {
  appendCapped,
  isStructured,
  levelRank,
  matchesFilter,
  parseLogLine,
  parseServerError,
  parseStreamEvent,
  timeOf,
} from './logFormat';

const HELLO =
  '{"ts":"2026-12-08T10:00:00.123Z","level":"info","msg":"hello","botId":"hello","port":8080}';

describe('parseLogLine', () => {
  it('reads ts, level and msg and keeps the other keys as fields, without botId', () => {
    const line = parseLogLine(HELLO);
    expect(line).toEqual({
      raw: HELLO,
      lower: HELLO.toLowerCase(),
      ts: '2026-12-08T10:00:00.123Z',
      level: 'info',
      msg: 'hello',
      fields: [['port', '8080']],
    });
  });

  it('renders non-string field values with JSON.stringify', () => {
    const line = parseLogLine('{"level":"warn","msg":"x","tags":["a",1],"ok":true,"none":null}');
    expect(line.fields).toEqual([
      ['tags', '["a",1]'],
      ['ok', 'true'],
      ['none', 'null'],
    ]);
  });

  it('truncates each field value to 200 characters', () => {
    const long = 'x'.repeat(300);
    const line = parseLogLine(JSON.stringify({ msg: 'm', blob: long }));
    expect(line.fields).toEqual([['blob', 'x'.repeat(200)]]);
  });

  it('ignores level values outside the four levels and keeps them as fields', () => {
    const line = parseLogLine('{"level":"trace","msg":"m"}');
    expect(line.level).toBeNull();
    expect(line.msg).toBe('m');
    expect(line.fields).toEqual([['level', 'trace']]);
  });

  it('ignores ts and msg of the wrong type and keeps them as fields', () => {
    const line = parseLogLine('{"ts":1700000000,"msg":42,"level":"error"}');
    expect(line.ts).toBeNull();
    expect(line.msg).toBeNull();
    expect(line.level).toBe('error');
    expect(line.fields).toEqual([
      ['ts', '1700000000'],
      ['msg', '42'],
    ]);
  });

  it.each(['plain text', '', '42', '["a"]', 'null', '{broken'])(
    'returns only the raw text for %j',
    (raw) => {
      expect(parseLogLine(raw)).toEqual({
        raw,
        lower: raw.toLowerCase(),
        ts: null,
        level: null,
        msg: null,
        fields: [],
      });
    },
  );
});

describe('isStructured', () => {
  it('is true when any of ts, level or msg is present', () => {
    expect(isStructured(parseLogLine(HELLO))).toBe(true);
    expect(isStructured(parseLogLine('{"port":1}'))).toBe(false);
    expect(isStructured(parseLogLine('plain'))).toBe(false);
  });
});

describe('parseStreamEvent', () => {
  it('reads stream and line from the event data', () => {
    expect(parseStreamEvent('{"stream":"stderr","line":"boom"}')).toEqual({
      stream: 'stderr',
      line: 'boom',
    });
  });

  it('defaults the stream to stdout', () => {
    expect(parseStreamEvent('{"line":"x"}')).toEqual({ stream: 'stdout', line: 'x' });
  });

  it('returns null for anything else', () => {
    expect(parseStreamEvent(undefined)).toBeNull();
    expect(parseStreamEvent('not json')).toBeNull();
    expect(parseStreamEvent('null')).toBeNull();
    expect(parseStreamEvent('{"stream":"stdout"}')).toBeNull();
    expect(parseStreamEvent('{"line":5}')).toBeNull();
  });
});

describe('parseServerError', () => {
  it('reads the error message of an error event payload', () => {
    expect(parseServerError('{"error":"bot has stopped"}')).toBe('bot has stopped');
  });

  it('returns null for anything else', () => {
    expect(parseServerError(undefined)).toBeNull();
    expect(parseServerError('not json')).toBeNull();
    expect(parseServerError('["a"]')).toBeNull();
    expect(parseServerError('{"message":"x"}')).toBeNull();
    expect(parseServerError('{"error":5}')).toBeNull();
  });
});

describe('levelRank', () => {
  it('ranks debug 10, info 20, warn 30, error 40 and unknown lines 20', () => {
    expect(levelRank('debug')).toBe(10);
    expect(levelRank('info')).toBe(20);
    expect(levelRank('warn')).toBe(30);
    expect(levelRank('error')).toBe(40);
    expect(levelRank(null)).toBe(20);
  });
});

describe('timeOf', () => {
  it('returns the HH:MM:SS.mmm part of an ISO timestamp', () => {
    expect(timeOf('2026-12-08T10:00:00.123Z')).toBe('10:00:00.123');
    expect(timeOf('2026-12-08T23:59:59.999+01:00')).toBe('23:59:59.999');
  });

  it('returns the input when it does not match', () => {
    expect(timeOf('yesterday')).toBe('yesterday');
    expect(timeOf('')).toBe('');
  });
});

describe('matchesFilter', () => {
  const debug = parseLogLine('{"level":"debug","msg":"tick"}');
  const warn = parseLogLine('{"level":"warn","msg":"slow reply"}');
  const plain = parseLogLine('Plain Text line');

  it('hides lines below the minimum level', () => {
    expect(matchesFilter(debug, 'debug', '')).toBe(true);
    expect(matchesFilter(debug, 'info', '')).toBe(false);
    expect(matchesFilter(warn, 'warn', '')).toBe(true);
    expect(matchesFilter(warn, 'error', '')).toBe(false);
  });

  it('lets lines without a level pass every level filter', () => {
    expect(matchesFilter(plain, 'debug', '')).toBe(true);
    expect(matchesFilter(plain, 'info', '')).toBe(true);
    expect(matchesFilter(plain, 'warn', '')).toBe(true);
    expect(matchesFilter(plain, 'error', '')).toBe(true);
  });

  it('still applies the search to lines without a level', () => {
    expect(matchesFilter(plain, 'error', 'nomatch')).toBe(false);
    expect(matchesFilter(plain, 'error', 'text')).toBe(true);
  });

  it('matches the search against the raw text, case-insensitively', () => {
    expect(matchesFilter(warn, 'debug', 'SLOW')).toBe(true);
    expect(matchesFilter(warn, 'debug', 'fast')).toBe(false);
    expect(matchesFilter(plain, 'debug', 'plain text')).toBe(true);
  });

  it('matches everything for an empty search', () => {
    expect(matchesFilter(debug, 'debug', '')).toBe(true);
  });
});

describe('appendCapped', () => {
  it('returns a new array with the items appended', () => {
    const buffer = [1, 2];
    const next = appendCapped(buffer, [3], 10);
    expect(next).toEqual([1, 2, 3]);
    expect(next).not.toBe(buffer);
    expect(buffer).toEqual([1, 2]);
  });

  it('keeps only the last cap entries', () => {
    expect(appendCapped([1, 2, 3], [4, 5], 3)).toEqual([3, 4, 5]);
    expect(appendCapped([1], [2, 3, 4], 2)).toEqual([3, 4]);
    expect(appendCapped([1, 2], [], 0)).toEqual([]);
  });
});
