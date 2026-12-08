/** JSON lines on stdout, same shape as the SDK logger: ts, level, msg, service. */
import type { LogLevel } from './env.js';

export type LogFields = Record<string, unknown>;

export interface Logger {
  debug(msg: string, fields?: LogFields): void;
  info(msg: string, fields?: LogFields): void;
  warn(msg: string, fields?: LogFields): void;
  error(msg: string, fields?: LogFields): void;
  child(fields: LogFields): Logger;
}

const ORDER: Record<LogLevel, number> = { debug: 10, info: 20, warn: 30, error: 40 };

export function serializeError(err: unknown): LogFields {
  if (err instanceof Error) {
    const out: LogFields = { name: err.name, message: err.message };
    if (err.stack !== undefined) out['stack'] = err.stack;
    if (err.cause !== undefined) out['cause'] = serializeError(err.cause);
    return out;
  }
  return { message: String(err) };
}

export interface LoggerOptions {
  level?: LogLevel;
  redact?: readonly string[];
  write?: (line: string) => void;
}

export function createLogger(options: LoggerOptions = {}): Logger {
  const threshold = ORDER[options.level ?? 'info'];
  const secrets = (options.redact ?? []).filter((s) => s.length >= 8);
  const write =
    options.write ??
    ((line: string) => {
      process.stdout.write(line + '\n');
    });

  function emit(level: LogLevel, base: LogFields, msg: string, fields?: LogFields): void {
    if (ORDER[level] < threshold) return;
    const record: LogFields = {
      ts: new Date().toISOString(),
      level,
      msg,
      service: 'control-plane',
      ...base,
    };
    if (fields) {
      for (const [k, v] of Object.entries(fields))
        record[k] = v instanceof Error ? serializeError(v) : v;
    }
    let line = JSON.stringify(record);
    for (const secret of secrets) {
      line = line.split(secret).join('[redacted]');
      const escaped = JSON.stringify(secret).slice(1, -1);
      if (escaped !== secret) line = line.split(escaped).join('[redacted]');
    }
    write(line);
  }

  function make(base: LogFields): Logger {
    return {
      debug: (m, f) => {
        emit('debug', base, m, f);
      },
      info: (m, f) => {
        emit('info', base, m, f);
      },
      warn: (m, f) => {
        emit('warn', base, m, f);
      },
      error: (m, f) => {
        emit('error', base, m, f);
      },
      child: (f) => make({ ...base, ...f }),
    };
  }
  return make({});
}

/** A logger that keeps lines in memory, for tests. */
export function memoryLogger(level: LogLevel = 'debug'): { logger: Logger; lines: LogFields[] } {
  const lines: LogFields[] = [];
  return {
    lines,
    logger: createLogger({
      level,
      write: (line) => {
        lines.push(JSON.parse(line) as LogFields);
      },
    }),
  };
}
