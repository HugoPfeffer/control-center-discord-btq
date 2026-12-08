/** Pure helpers for the logs page. Bot log lines are JSON objects written by the SDK logger. */

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export interface ParsedLine {
  raw: string;
  /** `raw` in lower case, computed once so the search filter does not repeat the work. */
  lower: string;
  ts: string | null;
  level: LogLevel | null;
  msg: string | null;
  fields: [string, string][];
}

/** The `data` of one `log` event from the control plane: `{ stream, line }`. */
export interface StreamEvent {
  stream: string;
  line: string;
}

const LEVELS: readonly string[] = ['debug', 'info', 'warn', 'error'];
const RANKS: Record<LogLevel, number> = { debug: 10, info: 20, warn: 30, error: 40 };
const UNKNOWN_RANK = 20;
const FIELD_VALUE_LIMIT = 200;
const TIME_PART = /^\d{4}-\d{2}-\d{2}T(\d{2}:\d{2}:\d{2}\.\d{3})/;

function isLevel(value: unknown): value is LogLevel {
  return typeof value === 'string' && LEVELS.includes(value);
}

function parseObject(text: string): Record<string, unknown> | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null;
  return parsed as Record<string, unknown>;
}

/**
 * JSON object lines yield ts, level and msg (each only when it has the right type) and the other
 * keys as fields, except botId. Any other line keeps only its raw text.
 */
export function parseLogLine(raw: string): ParsedLine {
  const lower = raw.toLowerCase();
  const record = parseObject(raw);
  if (record === null) return { raw, lower, ts: null, level: null, msg: null, fields: [] };

  const tsValue = record['ts'];
  const levelValue = record['level'];
  const msgValue = record['msg'];
  const ts = typeof tsValue === 'string' ? tsValue : null;
  const level = isLevel(levelValue) ? levelValue : null;
  const msg = typeof msgValue === 'string' ? msgValue : null;

  const fields: [string, string][] = [];
  for (const [key, value] of Object.entries(record)) {
    const consumed =
      (key === 'ts' && ts !== null) ||
      (key === 'level' && level !== null) ||
      (key === 'msg' && msg !== null);
    if (consumed || key === 'botId') continue;
    const text = typeof value === 'string' ? value : JSON.stringify(value);
    fields.push([key, text.length > FIELD_VALUE_LIMIT ? text.slice(0, FIELD_VALUE_LIMIT) : text]);
  }
  return { raw, lower, ts, level, msg, fields };
}

/** True for a line the logger wrote as JSON with at least one of ts, level or msg. */
export function isStructured(line: ParsedLine): boolean {
  return line.ts !== null || line.level !== null || line.msg !== null;
}

/** Reads the `data` of a `log` event. Returns null when it is not `{ line: string }`. */
export function parseStreamEvent(data: unknown): StreamEvent | null {
  if (typeof data !== 'string') return null;
  const record = parseObject(data);
  if (record === null) return null;
  const line = record['line'];
  if (typeof line !== 'string') return null;
  const stream = record['stream'];
  return { stream: typeof stream === 'string' ? stream : 'stdout', line };
}

/** Reads the message of an `event: error` payload `{ error: string }`. Returns null for anything else. */
export function parseServerError(data: unknown): string | null {
  if (typeof data !== 'string') return null;
  const record = parseObject(data);
  if (record === null) return null;
  const message = record['error'];
  return typeof message === 'string' ? message : null;
}

/** Numeric rank of a level. Lines without a level rank as info. */
export function levelRank(level: LogLevel | null): number {
  return level === null ? UNKNOWN_RANK : RANKS[level];
}

/** The HH:MM:SS.mmm part of an ISO timestamp, or the input when it does not match. */
export function timeOf(ts: string): string {
  const match = TIME_PART.exec(ts);
  return match?.[1] ?? ts;
}

/**
 * At or above the minimum level, and the raw text contains the search (case-insensitive).
 * A line without a parsed level always passes the level check, so non-JSON output such as a
 * stack trace stays visible under Warn and Error.
 */
export function matchesFilter(line: ParsedLine, minLevel: LogLevel, search: string): boolean {
  if (line.level !== null && levelRank(line.level) < levelRank(minLevel)) return false;
  return line.lower.includes(search.toLowerCase());
}

/** A new array holding the last `cap` entries of buffer followed by items. */
export function appendCapped<T>(buffer: readonly T[], items: readonly T[], cap: number): T[] {
  const all = [...buffer, ...items];
  return all.length > cap ? all.slice(all.length - cap) : all;
}
