import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { loadFonts } from './fonts.js';

let dir = '';
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'render-fonts-'));
});
afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('loadFonts', () => {
  it('returns the same frozen array on every call, with the given faces', () => {
    const file = path.join(dir, 'a.ttf');
    fs.writeFileSync(file, Buffer.from([1, 2, 3]));
    const specs = [{ name: 'Test Sans', weight: 700 as const, url: pathToFileURL(file) }];
    const first = loadFonts(specs);
    expect(loadFonts(specs)).toBe(first);
    expect(Object.isFrozen(first)).toBe(true);
    expect(first.map((f) => `${f.name} ${String(f.weight)} ${f.style ?? ''}`)).toEqual([
      'Test Sans 700 normal',
    ]);
  });

  it('reads each file once, so a later change on disk is not seen', () => {
    const file = path.join(dir, 'b.ttf');
    fs.writeFileSync(file, Buffer.from([1, 2, 3]));
    const specs = [{ name: 'Once', weight: 400 as const, url: pathToFileURL(file) }];
    const first = loadFonts(specs);
    const data = first[0]?.data;
    fs.writeFileSync(file, Buffer.from([9, 9, 9]));
    const again = loadFonts(specs);
    expect(again).toBe(first);
    expect(again[0]?.data).toBe(data);
    expect([...(again[0]?.data as Buffer)]).toEqual([1, 2, 3]);
  });

  it('throws when a font file is missing, at the call', () => {
    const specs = [
      { name: 'Gone', weight: 400 as const, url: pathToFileURL(path.join(dir, 'gone.ttf')) },
    ];
    expect(() => loadFonts(specs)).toThrow(/ENOENT/);
  });
});
