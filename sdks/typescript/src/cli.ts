#!/usr/bin/env node
/**
 * platform-sdk generate-config <bot.manifest.json> <out.ts>
 *
 * Writes the TypeScript type of the bot's configuration to <out.ts>. The bots'
 * generate scripts run prettier afterwards; drift is checked by `pnpm generate:check`.
 */
import { writeFile } from 'node:fs/promises';
import { generateConfigType } from './codegen.js';
import { loadManifest } from './manifest.js';

function usage(): never {
  process.stderr.write('usage: platform-sdk generate-config <bot.manifest.json> <out.ts>\n');
  process.exit(2);
}

async function generateConfig(args: string[]): Promise<number> {
  const [manifestPath, outPath, ...extra] = args;
  if (!manifestPath || !outPath || extra.length > 0) usage();

  const manifest = await loadManifest(manifestPath);
  await writeFile(outPath, generateConfigType(manifest.configSchema, 'BotConfig'));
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
