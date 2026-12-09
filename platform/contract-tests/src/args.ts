import type { RunOptions } from './runner.js';

/** Raised for any command line the CLI cannot run. The message is shown with the usage line. */
export class UsageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UsageError';
  }
}

export interface ParsedArgs {
  botDir: string;
  options: Omit<RunOptions, 'botDir'>;
}

/**
 * Parses the contract-test command line. A value flag with no value, or with an
 * empty one (an unset shell variable such as "$TEST_POSTGRES_ADMIN_URL"), is an
 * error, so it is never passed on as an empty URL.
 */
export function parseArgs(argv: readonly string[], env: NodeJS.ProcessEnv = {}): ParsedArgs {
  let botDir: string | undefined;
  const options: Omit<RunOptions, 'botDir'> = { mode: 'docker' };

  const valueOf = (flag: string, index: number): string => {
    const value = argv[index];
    if (value === undefined || value === '') {
      throw new UsageError(`${flag} needs a value`);
    }
    return value;
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i] ?? '';
    switch (arg) {
      case '--local':
        options.mode = 'local';
        break;
      case '--image':
        options.image = valueOf(arg, ++i);
        break;
      case '--database-url':
        options.databaseUrl = valueOf(arg, ++i);
        break;
      case '--postgres-admin-url':
        options.postgresAdminUrl = valueOf(arg, ++i);
        break;
      case '--no-build':
        options.noBuild = true;
        break;
      case '--port':
        options.port = Number(valueOf(arg, ++i));
        break;
      case '-h':
      case '--help':
        throw new UsageError('help requested');
      default:
        if (arg.startsWith('-') || botDir !== undefined) {
          throw new UsageError(`unexpected argument "${arg}"`);
        }
        botDir = arg;
    }
  }
  if (botDir === undefined) throw new UsageError('missing bots/<id>');

  const envAdminUrl = env['CONTRACT_TEST_POSTGRES_ADMIN_URL'];
  if (options.postgresAdminUrl === undefined && envAdminUrl !== undefined && envAdminUrl !== '') {
    options.postgresAdminUrl = envAdminUrl;
  }
  return { botDir, options };
}
