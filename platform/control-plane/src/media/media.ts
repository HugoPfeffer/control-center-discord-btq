/**
 * Uploaded embed images (D-48): the accepted types, reading the type from the
 * bytes, the public file name, and finding the images a configuration references.
 */

/** 5 MiB. A larger upload answers 413. */
export const MEDIA_MAX_BYTES = 5_242_880;

/** The four types an upload may be, read from its bytes. */
export type MediaType = 'image/png' | 'image/jpeg' | 'image/gif' | 'image/webp';

/** Request Content-Types the upload accepts. The type itself is read from the bytes. */
export const MEDIA_UPLOAD_CONTENT_TYPES: readonly string[] = [
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
  'application/octet-stream',
];

const EXTENSIONS: Readonly<Record<MediaType, string>> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
};

/** `<sha256>.<ext>`, the last path segment of a public image URL. */
export const MEDIA_FILE = /^([0-9a-f]{64})\.(png|jpg|gif|webp)$/;
/** `/media/<sha256>.<ext>` anywhere in a string, whatever the host before it. */
const MEDIA_PATH = /\/media\/([0-9a-f]{64})\.(?:png|jpg|gif|webp)/g;

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const JPEG = Buffer.from([0xff, 0xd8, 0xff]);
const GIF87A = Buffer.from('GIF87a', 'ascii');
const GIF89A = Buffer.from('GIF89a', 'ascii');
const RIFF = Buffer.from('RIFF', 'ascii');
const WEBP = Buffer.from('WEBP', 'ascii');

/** Whether `bytes` holds `signature` at `offset`. */
function has(bytes: Uint8Array, signature: Uint8Array, offset = 0): boolean {
  if (bytes.length < offset + signature.length) return false;
  return signature.every((b, i) => bytes[offset + i] === b);
}

/** The type the bytes' signature names, or null when it is none of the four. */
export function sniffMedia(bytes: Uint8Array): MediaType | null {
  if (has(bytes, PNG)) return 'image/png';
  if (has(bytes, JPEG)) return 'image/jpeg';
  if (has(bytes, GIF87A) || has(bytes, GIF89A)) return 'image/gif';
  if (has(bytes, RIFF) && has(bytes, WEBP, 8)) return 'image/webp';
  return null;
}

/** The file extension of a type: png, jpg, gif or webp. Null for any other type. */
export function mediaExtension(contentType: string): string | null {
  return Object.hasOwn(EXTENSIONS, contentType) ? EXTENSIONS[contentType as MediaType] : null;
}

/**
 * The ids of every image a JSON document references: each `/media/<sha256>.<ext>`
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
