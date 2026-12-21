/**
 * Uploaded media (D-48, D-57): the accepted types, reading the type from the
 * bytes, the public file name, finding the files a configuration references, and
 * reading the Ogg Opus stream an audio upload is converted to.
 */

/** 5 MiB, the limit for an image. A larger image answers 413. */
export const MEDIA_MAX_BYTES = 5_242_880;
/** 10 MiB, the body limit of the upload route; audio is checked against it. */
export const MEDIA_MAX_BYTES_AUDIO = 10_485_760;
/** The longest clip the control plane stores (D-57, R4). */
export const MEDIA_MAX_SECONDS = 300;

export type ImageType = 'image/png' | 'image/jpeg' | 'image/gif' | 'image/webp';
/** Audio an upload may be. Each is converted to Ogg Opus before it is stored. */
export type AudioInputType = 'audio/mpeg' | 'audio/ogg' | 'audio/wav';
/** Every type the bytes of an upload can be read as. */
export type SniffedType = ImageType | AudioInputType;
/** Every type a stored file carries. Audio is always stored as Ogg Opus (D-57). */
export type MediaType = ImageType | 'audio/ogg';

/** Request Content-Types the upload accepts. The type itself is read from the bytes. */
export const MEDIA_UPLOAD_CONTENT_TYPES: readonly string[] = [
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
  'audio/mpeg',
  'audio/mp3',
  'audio/ogg',
  'audio/wav',
  'audio/x-wav',
  'audio/wave',
  // Browsers label a .mpeg file this way.
  'video/mpeg',
  'application/octet-stream',
];

const EXTENSIONS: Readonly<Record<MediaType, string>> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'audio/ogg': 'ogg',
};

/** `<sha256>.<ext>`, the last path segment of a public media URL. */
export const MEDIA_FILE = /^([0-9a-f]{64})\.(png|jpg|gif|webp|ogg)$/;
/** `/media/<sha256>.<ext>` anywhere in a string, whatever the host before it. */
const MEDIA_PATH = /\/media\/([0-9a-f]{64})\.(?:png|jpg|gif|webp|ogg)/g;

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const JPEG = Buffer.from([0xff, 0xd8, 0xff]);
const GIF87A = Buffer.from('GIF87a', 'ascii');
const GIF89A = Buffer.from('GIF89a', 'ascii');
const RIFF = Buffer.from('RIFF', 'ascii');
const WEBP = Buffer.from('WEBP', 'ascii');
const WAVE = Buffer.from('WAVE', 'ascii');
const OGG_CAPTURE = Buffer.from('OggS', 'ascii');
const ID3 = Buffer.from('ID3', 'ascii');

/** Whether `bytes` holds `signature` at `offset`. */
function has(bytes: Uint8Array, signature: Uint8Array, offset = 0): boolean {
  if (bytes.length < offset + signature.length) return false;
  return signature.every((b, i) => bytes[offset + i] === b);
}

/**
 * An MPEG audio frame starts with eleven set sync bits. JPEG (`ff d8`) cannot match
 * this, since `0xd8 & 0xe0` is `0xc0`, so the JPEG check may come first.
 */
function isMpegFrameSync(bytes: Uint8Array): boolean {
  return bytes.length >= 2 && bytes[0] === 0xff && ((bytes[1] ?? 0) & 0xe0) === 0xe0;
}

/** The type the bytes' signature names, or null when it is none of the accepted types. */
export function sniffMedia(bytes: Uint8Array): SniffedType | null {
  if (has(bytes, PNG)) return 'image/png';
  if (has(bytes, JPEG)) return 'image/jpeg';
  if (has(bytes, GIF87A) || has(bytes, GIF89A)) return 'image/gif';
  // RIFF is shared by WebP and WAVE; the form type at offset 8 tells them apart.
  if (has(bytes, RIFF) && has(bytes, WEBP, 8)) return 'image/webp';
  if (has(bytes, RIFF) && has(bytes, WAVE, 8)) return 'audio/wav';
  if (has(bytes, OGG_CAPTURE)) return 'audio/ogg';
  if (has(bytes, ID3) || isMpegFrameSync(bytes)) return 'audio/mpeg';
  return null;
}

/** Whether a sniffed type is an image, which is stored as it is. Other types are audio. */
export function isImageType(type: SniffedType): type is ImageType {
  return type.startsWith('image/');
}

/** The file extension of a stored type: png, jpg, gif, webp or ogg. Null for any other type. */
export function mediaExtension(contentType: string): string | null {
  return Object.hasOwn(EXTENSIONS, contentType) ? EXTENSIONS[contentType as MediaType] : null;
}

/**
 * The ids of every file a JSON document references: each `/media/<sha256>.<ext>`
 * found in any string, keys included, at any depth.
 */
export function referencedMediaIds(document: unknown, into = new Set<string>()): Set<string> {
  const visit = (value: unknown): void => {
    if (typeof value === 'string') {
      for (const match of value.matchAll(MEDIA_PATH)) if (match[1]) into.add(match[1]);
    } else if (Array.isArray(value)) {
      for (const item of value) visit(item);
    } else if (value !== null && typeof value === 'object') {
      for (const [key, item] of Object.entries(value)) {
        visit(key);
        visit(item);
      }
    }
  };
  visit(document);
  return into;
}

// ---- Ogg Opus (RFC 7845) ---------------------------------------------------

const OGG_HEADER_BYTES = 27;
const OGG_BOS = 0x02;
const OPUS_HEAD = Buffer.from('OpusHead', 'ascii');
/** Opus granule positions count 48 kHz samples whatever the input rate was. */
const OPUS_RATE = 48_000;
/** An Ogg page with no packet ending on it has this granule position. */
const NO_GRANULE = 0xffff_ffff_ffff_ffffn;

export interface OggOpusInfo {
  durationSeconds: number;
}

/**
 * Reads an Ogg Opus stream: the first page begins with an OpusHead packet, and the
 * duration is the last granule position less the pre-skip, over 48 000. Returns null
 * for anything that is not one, including a truncated page. The page checksums are
 * not verified: the bytes come from our own transcoder, and this only has to tell
 * a valid stream from a broken one.
 */
export function readOggOpus(bytes: Buffer): OggOpusInfo | null {
  let preSkip: number | null = null;
  let lastGranule: bigint | null = null;
  let offset = 0;
  while (offset < bytes.length) {
    if (bytes.length - offset < OGG_HEADER_BYTES || !has(bytes, OGG_CAPTURE, offset)) return null;
    if (bytes[offset + 4] !== 0) return null; // stream structure version
    const headerType = bytes[offset + 5] ?? 0;
    const granule = bytes.readBigUInt64LE(offset + 6);
    const segmentCount = bytes[offset + 26] ?? 0;
    const tableStart = offset + OGG_HEADER_BYTES;
    const dataStart = tableStart + segmentCount;
    if (dataStart > bytes.length) return null;
    let dataLength = 0;
    for (let i = 0; i < segmentCount; i++) dataLength += bytes[tableStart + i] ?? 0;
    const pageEnd = dataStart + dataLength;
    if (pageEnd > bytes.length) return null;

    if (preSkip === null) {
      if ((headerType & OGG_BOS) === 0) return null;
      const headLength = bytes[tableStart] ?? 0;
      const head = bytes.subarray(dataStart, dataStart + headLength);
      // OpusHead: magic, version (high nibble 0), channels, pre-skip (uint16 LE at 10).
      if (head.length < 19 || !head.subarray(0, 8).equals(OPUS_HEAD)) return null;
      if (((head[8] ?? 0) & 0xf0) !== 0) return null;
      preSkip = head.readUInt16LE(10);
    }
    if (granule !== NO_GRANULE) lastGranule = granule;
    offset = pageEnd;
  }
  if (preSkip === null || lastGranule === null) return null;
  const samples = Number(lastGranule) - preSkip;
  if (samples < 0) return null;
  return { durationSeconds: samples / OPUS_RATE };
}
