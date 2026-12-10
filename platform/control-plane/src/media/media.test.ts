import { describe, expect, it } from 'vitest';
import { MEDIA_FILE, mediaExtension, referencedMediaIds, sniffMedia } from './media.js';

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16]);
const GIF87 = Buffer.from('GIF87a\x01\x00\x01\x00', 'latin1');
const GIF89 = Buffer.from('GIF89a\x01\x00\x01\x00', 'latin1');
const WEBP = Buffer.concat([
  Buffer.from('RIFF'),
  Buffer.from([4, 0, 0, 0]),
  Buffer.from('WEBPVP8 '),
]);
const ID_A = 'a'.repeat(64);
const ID_B = '0123456789abcdef'.repeat(4);

describe('sniffMedia', () => {
  it('reads the four accepted types from their signatures', () => {
    expect(sniffMedia(PNG)).toBe('image/png');
    expect(sniffMedia(JPEG)).toBe('image/jpeg');
    expect(sniffMedia(GIF87)).toBe('image/gif');
    expect(sniffMedia(GIF89)).toBe('image/gif');
    expect(sniffMedia(WEBP)).toBe('image/webp');
  });

  it('refuses anything else, including SVG, truncated signatures and an empty body', () => {
    expect(sniffMedia(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'))).toBeNull();
    expect(sniffMedia(Buffer.alloc(0))).toBeNull();
    expect(sniffMedia(PNG.subarray(0, 7))).toBeNull();
    expect(sniffMedia(JPEG.subarray(0, 2))).toBeNull();
    expect(sniffMedia(Buffer.from('GIF88a'))).toBeNull();
    // RIFF without WEBP at bytes 8 to 11 is another RIFF format, such as WAVE.
    expect(sniffMedia(Buffer.from('RIFF\x04\x00\x00\x00WAVEfmt ', 'latin1'))).toBeNull();
    expect(sniffMedia(WEBP.subarray(0, 11))).toBeNull();
  });
});

describe('mediaExtension', () => {
  it('names png, jpg, gif and webp, and nothing else', () => {
    expect(mediaExtension('image/png')).toBe('png');
    expect(mediaExtension('image/jpeg')).toBe('jpg');
    expect(mediaExtension('image/gif')).toBe('gif');
    expect(mediaExtension('image/webp')).toBe('webp');
    expect(mediaExtension('image/svg+xml')).toBeNull();
    expect(mediaExtension('toString')).toBeNull();
  });

  it('matches a file name of 64 lowercase hex and one of the four extensions', () => {
    expect(MEDIA_FILE.exec(`${ID_B}.webp`)?.slice(1)).toEqual([ID_B, 'webp']);
    expect(MEDIA_FILE.test(`${ID_A}.jpeg`)).toBe(false);
    expect(MEDIA_FILE.test(`${ID_A.toUpperCase()}.png`)).toBe(false);
    expect(MEDIA_FILE.test(`${ID_A}a.png`)).toBe(false);
    expect(MEDIA_FILE.test(`${ID_A}.png.png`)).toBe(false);
  });
});

describe('referencedMediaIds', () => {
  it('finds media paths in every string at any depth, whatever the host', () => {
    const ids = referencedMediaIds({
      embed: {
        author: { iconUrl: `https://cc.example.com/media/${ID_A}.png` },
        imageUrl: `http://localhost:8080/media/${ID_B}.gif`,
        fields: [{ value: `see /media/${ID_A}.jpg and more` }],
      },
      count: 3,
      flag: true,
      nothing: null,
    });
    expect([...ids].sort()).toEqual([ID_B, ID_A].sort());
  });

  it('finds several paths in one string and paths in keys', () => {
    const ids = referencedMediaIds({
      [`/media/${ID_A}.webp`]: `x/media/${ID_B}.png y/media/${ID_A}.gif`,
    });
    expect([...ids].sort()).toEqual([ID_B, ID_A].sort());
  });

  it('ignores near misses', () => {
    const ids = referencedMediaIds([
      `/media/${ID_A}.svg`,
      `/media/${ID_A.toUpperCase()}.png`,
      `/media/${ID_A.slice(1)}.png`,
      `/medias/${ID_A}.png`,
      `/media/${ID_A}png`,
      'https://cdn.example.com/a.png',
    ]);
    expect(ids.size).toBe(0);
  });

  it('adds to a set it is given', () => {
    const into = new Set(['x']);
    referencedMediaIds(`/media/${ID_A}.png`, into);
    expect([...into]).toEqual(['x', ID_A]);
  });
});
