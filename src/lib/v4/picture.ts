// LISTING PICTURES (SSE4 push to the store design 9 and 12.6, PH3; D-110). PURE.
//
// The app decodes and encodes every picture again before it goes, so only pixels survive. The store
// still checks type, size and dimensions itself, reading them from the file's own header (never from
// what the request says), and refuses a file whose bytes are not the type it claims.

export const PICTURE_TYPES = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' } as const;
export type PictureMime = keyof typeof PICTURE_TYPES;
/** One cover and up to twelve more (design section 9). */
export const MAX_PICTURES = 13;
/** About 250 KB each in the design; the hard limit leaves room for a large cover. */
export const MAX_PICTURE_BYTES = 512 * 1024;
export const MAX_PICTURE_WIDTH = 1200;
export const MAX_PICTURE_HEIGHT = 1600;

export interface PictureInfo { mime: PictureMime; width: number; height: number }

const u16be = (b: Uint8Array, i: number) => (b[i] << 8) | b[i + 1];
const u16le = (b: Uint8Array, i: number) => b[i] | (b[i + 1] << 8);
const u24le = (b: Uint8Array, i: number) => b[i] | (b[i + 1] << 8) | (b[i + 2] << 16);
const u32be = (b: Uint8Array, i: number) => ((b[i] << 24) >>> 0) + (b[i + 1] << 16) + (b[i + 2] << 8) + b[i + 3];
const ascii = (b: Uint8Array, i: number, n: number) => String.fromCharCode(...b.subarray(i, i + n));

/** The type and size a picture's bytes say they are, or null when they are none of the three. */
export function pictureInfo(b: Uint8Array): PictureInfo | null {
  // PNG: signature, then IHDR with width and height.
  if (b.length > 24 && b[0] === 0x89 && ascii(b, 1, 3) === 'PNG' && ascii(b, 12, 4) === 'IHDR') {
    return { mime: 'image/png', width: u32be(b, 16), height: u32be(b, 20) };
  }
  // JPEG: walk the segments to the first start-of-frame.
  if (b.length > 4 && b[0] === 0xff && b[1] === 0xd8) {
    let i = 2;
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) return null;
      const marker = b[i + 1];
      if (marker === 0xff) { i++; continue; }
      const len = u16be(b, i + 2);
      if ((marker >= 0xc0 && marker <= 0xcf) && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        return { mime: 'image/jpeg', width: u16be(b, i + 7), height: u16be(b, i + 5) };
      }
      if (len < 2) return null;
      i += 2 + len;
    }
    return null;
  }
  // WebP: RIFF....WEBP then VP8, VP8L or VP8X.
  if (b.length > 30 && ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 4) === 'WEBP') {
    const chunk = ascii(b, 12, 4);
    if (chunk === 'VP8 ' && b[23] === 0x9d && b[24] === 0x01 && b[25] === 0x2a) {
      return { mime: 'image/webp', width: u16le(b, 26) & 0x3fff, height: u16le(b, 28) & 0x3fff };
    }
    if (chunk === 'VP8L' && b[20] === 0x2f) {
      const bits = b[21] | (b[22] << 8) | (b[23] << 16) | (b[24] << 24);
      return { mime: 'image/webp', width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
    }
    if (chunk === 'VP8X') return { mime: 'image/webp', width: u24le(b, 24) + 1, height: u24le(b, 27) + 1 };
  }
  return null;
}

/** Problems with one listing picture, in words; empty when it may be shown. */
export function pictureProblems(b: Uint8Array, claimed: unknown): { info: PictureInfo | null; problems: string[] } {
  const info = pictureInfo(b);
  if (!info) return { info, problems: ['it is not a JPEG, PNG or WebP picture'] };
  const problems: string[] = [];
  if (typeof claimed === 'string' && claimed && claimed !== info.mime) problems.push(`it says ${claimed} but is ${info.mime}`);
  if (b.length > MAX_PICTURE_BYTES) problems.push(`it is ${Math.ceil(b.length / 1024)} KB; the limit is ${MAX_PICTURE_BYTES / 1024} KB`);
  if (!info.width || !info.height) problems.push('it has no size');
  if (info.width > MAX_PICTURE_WIDTH || info.height > MAX_PICTURE_HEIGHT) problems.push(`it is ${info.width} by ${info.height}; listing pictures are at most ${MAX_PICTURE_WIDTH} wide and ${MAX_PICTURE_HEIGHT} tall`);
  return { info, problems };
}
