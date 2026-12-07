/**
 * JSON lines on stdout, one object per line, with at least ts, level, msg and botId.
 * Secret values handed to the logger are replaced wherever they appear in a line.
 */

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export type LogFields = Record<string, unknown>;

export interface Logger {
  debug(msg: string, fields?: LogFields): void;
  info(msg: string, fields?: LogFields): void;
  warn(msg: string, fields?: LogFields): void;
  error(msg: string, fields?: LogFields): void;
  /** A logger that adds these fields to every line. */
  child(fields: LogFields): Logger;
}

export interface LoggerOptions {
  botId: string;
  level?: LogLevel;
  /** Values that must never appear in output. Short values are ignored to avoid mangling ordinary words. */
  redact?: readonly string[];
  /** Where lines go. Defaults to stdout. */
  write?: (line: string) => void;
  now?: () => Date;
}

const ORDER: Record<LogLevel, number> = { debug: 10, info: 20, warn: 30, error: 40 };
const MIN_REDACT_LENGTH = 8;
const REDACTED = '[redacted]';

export function serializeError(err: unknown): LogFields {
  if (err instanceof Error) {
    const out: LogFields = { name: err.name, message: err.message };
    if (err.stack !== undefined) out['stack'] = err.stack;
    if (err.cause !== undefined) out['cause'] = serializeError(err.cause);
    return out;
  }
  return { message: String(err) };
}

export function createLogger(options: LoggerOptions): Logger {
  const threshold = ORDER[options.level ?? 'info'];
  const secrets = (options.redact ?? []).filter((s) => s.length >= MIN_REDACT_LENGTH);
  const write =
    options.write ??
    ((line: string) => {
      process.stdout.write(line + '\n');
    });
  const now = options.now ?? (() => new Date());

  function emit(level: LogLevel, base: LogFields, msg: string, fields?: LogFields): void {
    if (ORDER[level] < threshold) return;
    const record: LogFields = {
      ts: now().toISOString(),
      level,
      msg,
      botId: options.botId,
      ...base,
    };
    if (fields) {
      for (const [key, value] of Object.entries(fields)) {
        record[key] = value instanceof Error ? serializeError(value) : value;
      }
    }
    let line = JSON.stringify(record, (_key, value: unknown) =>
      typeof value === 'bigint' ? value.toString() : value,
    );
    for (const secret of secrets) {
      line = line.split(secret).join(REDACTED);
      // JSON.stringify escapes quotes and backslashes; cover a secret that contains them too.
      const escaped = JSON.stringify(secret).slice(1, -1);
      if (escaped !== secret) line = line.split(escaped).join(REDACTED);
    }
    write(line);
  }

  function make(base: LogFields): Logger {
    return {
      debug: (msg, fields) => {
        emit('debug', base, msg, fields);
      },
      info: (msg, fields) => {
        emit('info', base, msg, fields);
      },
      warn: (msg, fields) => {
        emit('warn', base, msg, fields);
      },
      error: (msg, fields) => {
        emit('error', base, msg, fields);
      },
      child: (fields) => make({ ...base, ...fields }),
    };
  }

  return make({});
}
