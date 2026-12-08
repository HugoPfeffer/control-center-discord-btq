import { execFileSync } from 'node:child_process';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { isMap, parseDocument } from 'yaml';
import { isValidBotId, schemaNameFor } from './index.js';

const formTest = 'platform/dashboard/src/schema-form/all-manifests.test.tsx';
const formSnapshot = 'platform/dashboard/src/schema-form/__snapshots__/all-manifests.test.tsx.snap';

function render(text: string, id: string): string {
  return text.replace(/@platform\/template-typescript|bot_starter_id|starter-id/g, (match) => {
    if (match === '@platform/template-typescript') return `@platform/bot-${id}`;
    if (match === 'bot_starter_id') return schemaNameFor(id);
    return id;
  });
}

/** Insert at the end of services, leaving other YAML and comments byte-for-byte intact. */
export function addService(source: string, block: string, id: string): string {
  const doc = parseDocument(source, { schema: 'failsafe' });
  const [error] = doc.errors;
  if (error) throw error;
  const services = doc.get('services', true);
  if (!isMap(services) || !services.range || services.flow)
    throw new Error('expected a block mapping under services in Compose');
  if (services.has(id)) throw new Error(`Compose service "${id}" already exists`);
  const end = services.range[1];
  return (
    source.slice(0, end).trimEnd() +
    '\n\n' +
    render(block.trimEnd(), id).replace(/^/gm, '  ') +
    '\n' +
    source.slice(end)
  );
}

function copyTemplate(source: string, destination: string, id: string): void {
  for (const entry of readdirSync(source, { withFileTypes: true })) {
    if (entry.name.startsWith('.') || ['node_modules', 'dist', 'coverage'].includes(entry.name))
      continue;
    const src = join(source, entry.name);
    const dest = join(destination, entry.name);
    if (entry.isDirectory()) {
      mkdirSync(dest);
      copyTemplate(src, dest, id);
    } else if (entry.isFile()) {
      writeFileSync(dest, render(readFileSync(src, 'utf8'), id), { flag: 'wx' });
    }
  }
}

export function generateBot(root: string, id: string): void {
  if (!isValidBotId(id))
    throw new Error('expected a 2–32 character lowercase bot id with digits or interior hyphens');
  const address = `http://${id}:8080`;
  if (id === 'localhost' || !URL.canParse(address) || new URL(address).hostname !== id)
    throw new Error(
      `"${id}" cannot be addressed by its Compose service name; choose a bot hostname`,
    );
  const path = (file: string): string => join(root, file);
  const read = (file: string): string => readFileSync(path(file), 'utf8');
  const bot = `bots/${id}`;
  const example = `deploy/env.example/${id}.env`;
  // Serialize the changes to common files, including pnpm's lockfile and Vitest's snapshots.
  const lock = path('bots/.new-bot-lock');
  if (existsSync(lock))
    throw new Error(
      `Another generator holds ${lock}. If it was interrupted, inspect its changes before removing the lock.`,
    );
  mkdirSync(lock);
  const undo: (() => void)[] = [];
  try {
    for (const file of [bot, example, `deploy/env/${id}.env`]) {
      if (lstatSync(path(file), { throwIfNoEntry: false }))
        throw new Error(`${file} already exists`);
    }
    const changes = new Map<string, string>();
    for (const suffix of ['', '.dev']) {
      const file = `deploy/compose${suffix}.yaml`;
      changes.set(file, addService(read(file), read(`templates/compose.bot${suffix}.yaml`), id));
    }
    const config = JSON.parse(read('tsconfig.json')) as { references: { path: string }[] };
    if (config.references.some((ref) => ref.path === bot))
      throw new Error(`${bot} is already referenced`);
    config.references.push({ path: bot });
    // Use the project's formatter for the root TypeScript project list.
    changes.set('tsconfig.json', JSON.stringify(config));
    for (const file of [...changes.keys(), 'pnpm-lock.yaml', formSnapshot]) {
      const original = read(file);
      undo.push(() => {
        writeFileSync(path(file), original);
      });
    }
    mkdirSync(path(bot));
    undo.push(() => {
      rmSync(path(bot), { recursive: true, force: true });
    });
    copyTemplate(path('templates/bot-typescript'), path(bot), id);
    writeFileSync(path(example), read('templates/bot.env.example'), { flag: 'wx' });
    undo.push(() => {
      rmSync(path(example), { force: true });
    });
    for (const [file, contents] of changes) writeFileSync(path(file), contents);

    const run = (...args: string[]): void => {
      execFileSync('pnpm', args, { cwd: root, stdio: 'inherit' });
    };
    // bots/* already covers the package. Link its existing workspace dependencies and record its importer.
    run('install', '--offline', '--no-frozen-lockfile');
    run('exec', 'prettier', '--write', 'tsconfig.json', bot);
    run('exec', 'vitest', 'run', formTest, '-t', `(^| > )${id} in `, '-u');
  } catch (error) {
    for (const restore of undo.reverse()) restore();
    throw error;
  } finally {
    rmSync(lock, { recursive: true });
  }
}
