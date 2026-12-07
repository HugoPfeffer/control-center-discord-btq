#!/usr/bin/env node
/**
 * platform-sdk generate-config <bot.manifest.json> <out.ts> [--check]
 *
 * Writes the TypeScript type of the bot's configuration. With --check, exits 1
 * if the file on disk differs from what would be generated.
 */
import { readFile, writeFile } from 'node:fs/promises';
import { generateConfigType } from './codegen.js';
import { loadManifest } from './manifest.js';

function usage(): never {
  process.stderr.write(
    'usage: platform-sdk generate-config <bot.manifest.json> <out.ts> [--check] [--name TypeName]\n',
  );
  process.exit(2);
}

async function generateConfig(args: string[]): Promise<number> {
  const positional: string[] = [];
  let check = false;
  let typeName = 'BotConfig';
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i] ?? '';
    if (arg === '--check') check = true;
    else if (arg === '--name') {
      typeName = args[++i] ?? usage();
    } else positional.push(arg);
  }
  const [manifestPath, outPath] = positional;
  if (!manifestPath || !outPath) usage();

  const manifest = await loadManifest(manifestPath);
  const generated = generateConfigType(manifest.configSchema, typeName);

  if (check) {
    const existing = await readFile(outPath, 'utf8').catch(() => null);
    if (existing !== generated) {
      process.stderr.write(`${outPath} is out of date. Run: pnpm generate\n`);
      return 1;
    }
    return 0;
  }
  await writeFile(outPath, generated);
  process.stdout.write(`wrote ${outPath}\n`);
  return 0;
}

const [command, ...rest] = process.argv.slice(2);
if (command !== 'generate-config') usage();
generateConfig(rest).then(
  (code) => {
    process.exit(code);
  },
  (err: unknown) => {
    process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
    process.exit(1);
  },
);
