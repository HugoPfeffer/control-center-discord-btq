import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { oggPage, opusHead, oggOpus } from './ogg-test-helpers.js';
import {
  isImageType,
  MEDIA_FILE,
  mediaExtension,
  readOggOpus,
  referencedMediaIds,
  sniffMedia,
} from './media.js';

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

const fixture = (name: string): Buffer =>
  readFileSync(new URL(`./fixtures/${name}`, import.meta.url));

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
    // RIFF with neither WEBP nor WAVE at bytes 8 to 11 is another RIFF format.
    expect(sniffMedia(Buffer.from('RIFF\x04\x00\x00\x00AVI LIST', 'latin1'))).toBeNull();
    expect(sniffMedia(WEBP.subarray(0, 11))).toBeNull();
  });
});

describe('sniffMedia for audio (D-57)', () => {
  it('reads mp3 from an ID3 tag or a frame sync, ogg from OggS and wav from RIFF WAVE', () => {
    expect(sniffMedia(fixture('sine-1s.mp3'))).toBe('audio/mpeg');
    expect(sniffMedia(Buffer.from([0xff, 0xfb, 0x90, 0x64]))).toBe('audio/mpeg');
    expect(sniffMedia(fixture('sine-1s-opus.ogg'))).toBe('audio/ogg');
    expect(sniffMedia(fixture('sine-1s-vorbis.ogg'))).toBe('audio/ogg');
    expect(sniffMedia(fixture('sine-1s.wav'))).toBe('audio/wav');
    expect(sniffMedia(fixture('sine-302s.mp3'))).toBe('audio/mpeg');
  });

  it('does not take a JPEG for an mp3 frame, and a frame sync needs two bytes', () => {
    expect(sniffMedia(Buffer.from([0xff, 0xd8, 0xff, 0xe0]))).toBe('image/jpeg');
    expect(sniffMedia(Buffer.from([0xff]))).toBeNull();
    expect(sniffMedia(Buffer.from([0xff, 0x00]))).toBeNull();
  });

  it('tells audio and image apart', () => {
    expect(isImageType('image/png')).toBe(true);
    expect(isImageType('audio/ogg')).toBe(false);
  });
});

describe('readOggOpus', () => {
  it('reads the duration of the fixture as about one second', () => {
    const info = readOggOpus(fixture('sine-1s-opus.ogg'));
    expect(info?.durationSeconds).toBeCloseTo(1, 1);
  });

  it('takes the pre-skip off the last granule position, over 48 000', () => {
    expect(readOggOpus(oggOpus(BigInt(48_000 + 312)))?.durationSeconds).toBe(1);
    expect(readOggOpus(oggOpus(BigInt(301 * 48_000 + 312)))?.durationSeconds).toBe(301);
  });

  it('ignores pages whose granule position is not set yet', () => {
    const stream = Buffer.concat([
      oggPage(0x02, 0n, [opusHead()]),
      oggPage(0x00, 0xffff_ffff_ffff_ffffn, [Buffer.alloc(10)]),
      oggPage(0x04, BigInt(2 * 48_000 + 312), [Buffer.alloc(10)]),
    ]);
    expect(readOggOpus(stream)?.durationSeconds).toBe(2);
  });

  it('rejects Ogg that is not Opus, including the Vorbis fixture', () => {
    expect(readOggOpus(fixture('sine-1s-vorbis.ogg'))).toBeNull();
    expect(readOggOpus(fixture('sine-1s.mp3'))).toBeNull();
  });

  it('rejects a truncated stream, a broken capture pattern and garbage', () => {
    const good = fixture('sine-1s-opus.ogg');
    expect(readOggOpus(good.subarray(0, good.length - 10))).toBeNull();
    const broken = Buffer.from(good);
    broken.write('OggX', 0, 'ascii');
    expect(readOggOpus(broken)).toBeNull();
    expect(readOggOpus(Buffer.alloc(0))).toBeNull();
    expect(readOggOpus(Buffer.from('OggS not a stream at all'))).toBeNull();
  });

  it('rejects a stream whose first page is not the beginning of stream with OpusHead', () => {
    const notBos = Buffer.concat([
      oggPage(0x00, 0n, [opusHead()]),
      oggPage(0x04, 48_000n, [Buffer.alloc(4)]),
    ]);
    expect(readOggOpus(notBos)).toBeNull();
    const notOpus = Buffer.concat([
      oggPage(0x02, 0n, [Buffer.from('OpusHeaX' + '\0'.repeat(11), 'latin1')]),
      oggPage(0x04, 48_000n, [Buffer.alloc(4)]),
    ]);
    expect(readOggOpus(notOpus)).toBeNull();
  });

  it('rejects a stream with no granule position at all', () => {
    const none = Buffer.concat([
      oggPage(0x02, 0n, [opusHead()]),
      oggPage(0x00, 0xffff_ffff_ffff_ffffn, [Buffer.alloc(4)]),
    ]);
    expect(readOggOpus(none)).toBeNull();
  });
});

describe('mediaExtension', () => {
  it('names png, jpg, gif, webp and the stored ogg, and nothing else', () => {
    expect(mediaExtension('image/png')).toBe('png');
    expect(mediaExtension('image/jpeg')).toBe('jpg');
    expect(mediaExtension('image/gif')).toBe('gif');
    expect(mediaExtension('image/webp')).toBe('webp');
    expect(mediaExtension('audio/ogg')).toBe('ogg');
    expect(mediaExtension('audio/mpeg')).toBeNull();
    expect(mediaExtension('image/svg+xml')).toBeNull();
    expect(mediaExtension('toString')).toBeNull();
  });

  it('matches a file name of 64 lowercase hex and one of the four extensions', () => {
    expect(MEDIA_FILE.exec(`${ID_B}.webp`)?.slice(1)).toEqual([ID_B, 'webp']);
    expect(MEDIA_FILE.exec(`${ID_B}.ogg`)?.slice(1)).toEqual([ID_B, 'ogg']);
    expect(MEDIA_FILE.test(`${ID_B}.mp3`)).toBe(false);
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

  it('finds an ogg clip the same way as an image', () => {
    const ids = referencedMediaIds({
      clip: `https://cc.example.com/media/${ID_A}.ogg`,
      nested: [`/media/${ID_B}.ogg?x`],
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
