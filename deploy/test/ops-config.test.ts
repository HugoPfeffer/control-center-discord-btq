// Static checks on the ops files: image pins that must agree, and the Terraform guard that stops a
// startup.sh edit from replacing the VM. They read files only, so they run without Docker, Terraform or network.
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const read = (path: string): string => readFileSync(resolve(root, path), 'utf8');

describe('image pins', () => {
  it('pins Postgres to an exact minor in compose and in both CI services', () => {
    const compose = read('deploy/compose.yaml');
    const composeTag = /^\s{4}image: postgres:(\S+)$/m.exec(compose)?.[1];
    expect(composeTag).toMatch(/^16\.\d+$/);

    const ci = read('.github/workflows/ci.yml');
    const ciTags = [...ci.matchAll(/image: postgres:(\S+)$/gm)].map((m) => m[1]);
    expect(ciTags).toHaveLength(2);
    for (const tag of ciTags) expect(tag).toBe(composeTag);
  });

  it('uses the same exact Caddy tag in compose and in release validation', () => {
    const compose = read('deploy/compose.yaml');
    const caddyTag = /image: caddy:(\S+)/.exec(compose)?.[1];
    expect(caddyTag).toMatch(/^2\.\d+\.\d+$/);
    expect(read('deploy/test/release.sh')).toContain(`caddy:${caddyTag ?? ''}`);
  });
});

describe('infrastructure guards', () => {
  it('keeps metadata_startup_script out of the plan so a startup.sh edit cannot replace the VM', () => {
    const vm = read('infra/main/vm.tf');
    const ignore = /ignore_changes\s*=\s*\[([\s\S]*?)\n\s*\]/.exec(vm)?.[1] ?? '';
    expect(ignore).toContain('metadata_startup_script');
  });
});
