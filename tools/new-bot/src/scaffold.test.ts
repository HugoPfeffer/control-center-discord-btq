import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parse } from 'yaml';
import { addService, generateBot } from './scaffold.js';

vi.mock('node:child_process', () => ({ execFileSync: vi.fn() }));

const repo = join(import.meta.dirname, '../../..');
const snapshot = 'platform/dashboard/src/schema-form/__snapshots__/all-manifests.test.tsx.snap';
let root: string;
const read = (file: string): string => readFileSync(join(root, file), 'utf8');

describe('new-bot', () => {
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'platform-new-bot-'));
    mkdirSync(join(root, 'bots'));
    mkdirSync(join(root, 'deploy/env.example'), { recursive: true });
    for (const file of [
      'templates',
      'deploy/compose.yaml',
      'deploy/compose.dev.yaml',
      'tsconfig.json',
      'pnpm-lock.yaml',
      snapshot,
    ]) {
      cpSync(join(repo, file), join(root, file), {
        recursive: true,
        filter: (name) => !name.endsWith('/node_modules') && !name.endsWith('/dist'),
      });
    }
  });
  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
    vi.resetAllMocks();
  });

  it('renders identity and schema names, including a YAML-looking id', () => {
    generateBot(root, 'null');
    expect(JSON.parse(read('bots/null/bot.manifest.json'))).toMatchObject({ id: 'null' });
    expect(JSON.parse(read('bots/null/package.json'))).toMatchObject({
      name: '@platform/bot-null',
    });
    expect(parse(read('deploy/compose.yaml'))).toMatchObject({
      services: {
        null: { labels: { 'platform.bot.id': 'null' }, environment: { BOT_ID: 'null' } },
      },
    });
    expect(read('bots/null/CLAUDE.md')).toBe('@AGENTS.md\n');
    expect(read('bots/null/Dockerfile')).toContain('LABEL platform.bot.id="null"');
    expect(read('bots/null/migrations/README.md')).toContain('bot_null');
    expect(read('deploy/env.example/null.env')).toContain('DISCORD_TOKEN=\n');
    const config = JSON.parse(read('tsconfig.json')) as { references: { path: string }[] };
    expect(config.references).toContainEqual({ path: 'bots/null' });
    expect(() => {
      generateBot(root, 'null');
    }).toThrow('already exists');
  });

  it('preserves an existing service or environment when the bot folder is absent', () => {
    expect(() => {
      generateBot(root, 'postgres');
    }).toThrow('Compose service');
    mkdirSync(join(root, 'deploy/env'));
    writeFileSync(join(root, 'deploy/env/my-bot.env'), 'existing\n');
    expect(() => {
      generateBot(root, 'my-bot');
    }).toThrow('already exists');
    expect(read('deploy/env/my-bot.env')).toBe('existing\n');
    expect(existsSync(join(root, 'bots/my-bot'))).toBe(false);
  });

  it('rejects a path or an id that resolves to an IP address instead of the bot container', () => {
    for (const id of ['../escape', '123', '0xff', 'localhost']) {
      expect(() => {
        generateBot(root, id);
      }).toThrow();
    }
    expect(execFileSync).not.toHaveBeenCalled();
  });

  it('restores the workspace after a failed command and permits retry', () => {
    const shared = [
      'deploy/compose.yaml',
      'deploy/compose.dev.yaml',
      'tsconfig.json',
      'pnpm-lock.yaml',
      snapshot,
    ];
    const before = shared.map(read);
    vi.mocked(execFileSync).mockImplementationOnce(() => {
      writeFileSync(join(root, 'pnpm-lock.yaml'), 'partly updated');
      throw new Error('install failed');
    });
    expect(() => {
      generateBot(root, 'my-bot');
    }).toThrow('install failed');
    expect(shared.map(read)).toEqual(before);
    expect(existsSync(join(root, 'bots/my-bot'))).toBe(false);
    expect(existsSync(join(root, 'deploy/env.example/my-bot.env'))).toBe(false);
    generateBot(root, 'my-bot');
    expect(read('bots/my-bot/migrations/README.md')).toContain('bot_my_bot');
  });

  it('leaves later top-level YAML sections intact and detects a duplicate in either Compose file', () => {
    const original = 'services:\n  hello:\n    image: hello\n\n# keep\nvolumes:\n  data:\n';
    const updated = addService(
      original,
      "'starter-id':\n  image: platform/starter-id:dev\n",
      'my-bot',
    );
    expect(updated).toContain('\n# keep\nvolumes:\n  data:\n');
    expect(() => addService(updated, '', 'my-bot')).toThrow('already exists');
    expect(parse(updated)).toMatchObject({
      services: { 'my-bot': { image: 'platform/my-bot:dev' } },
    });
  });
});
