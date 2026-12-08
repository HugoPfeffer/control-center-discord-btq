import { describe, expect, it } from 'vitest';
import { Demuxer, type LogLine } from './client.js';

function frame(stream: 1 | 2, text: string): Buffer {
  const payload = Buffer.from(text, 'utf8');
  const header = Buffer.alloc(8);
  header[0] = stream;
  header.writeUInt32BE(payload.length, 4);
  return Buffer.concat([header, payload]);
}

describe('Demuxer', () => {
  it('splits frames into lines per stream, across chunk boundaries', () => {
    const lines: LogLine[] = [];
    const d = new Demuxer((l) => lines.push(l));
    const all = Buffer.concat([frame(1, 'one\ntw'), frame(2, 'err\n'), frame(1, 'o\nthree')]);
    d.push(all.subarray(0, 5));
    d.push(all.subarray(5, 20));
    d.push(all.subarray(20));
    d.flush();
    expect(lines).toEqual([
      { stream: 'stdout', line: 'one' },
      { stream: 'stderr', line: 'err' },
      { stream: 'stdout', line: 'two' },
      { stream: 'stdout', line: 'three' },
    ]);
  });
});
