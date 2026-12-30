// THE PICTURES A PACK'S POSTCARDS CARRY (D-126). PURE.
//
// Alex, 30 Dec 2026: "store can take multiple images - just inherits a set of resized postcards - and the
// default opener and anything a user adds - any one can be picked as the front page".
//
// A postcard (SSE4 `sse.postcard/1`) holds the view to draw again AND a small picture of it, `stamp`, a data
// URL SSE4 made at 640 by 640. So the store draws nothing: it reads the stamps out of the pack it already holds.
// A postcard marked for the game master alone is never read (hidden.ts, D-122).
import { toldProvides } from './hidden';
import { pictureProblems, type PictureInfo } from './picture';

export interface PostcardPicture { name: string; caption: string | null; bytes: Uint8Array; info: PictureInfo }

/** The most a listing inherits, in the pack's own order. The maker's own 13 are counted apart. */
export const MAX_POSTCARDS = 24;
/** Under this a 640-pixel stamp is an all but black square: a world too far off to see. */
export const MIN_STAMP_BYTES = 2500;
/** From this size a stamp has enough in it to be a front by itself; under it, it is mostly dark sky. */
export const CLEAR_STAMP_BYTES = 8000;
/** Inherited pictures keep their place in the pack from here on, after everything the maker added, which is how they are told apart. */
export const POSTCARDS_FROM = 1000;
export const isPostcard = (p: { position: number; source?: string }) => p.position >= POSTCARDS_FROM && p.source !== 'card';

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const clean = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');

function bytesOf(stamp: unknown): { bytes: Uint8Array; mime: string } | null {
  const m = typeof stamp === 'string' ? /^data:(image\/(?:webp|jpeg|png));base64,([A-Za-z0-9+/]+=*)$/.exec(stamp) : null;
  if (!m) return null;
  try { return { mime: m[1], bytes: Uint8Array.from(atob(m[2]), (c) => c.charCodeAt(0)) }; } catch { return null; }
}

/** Every postcard picture a pack tells players of, checked like any upload. */
export function postcardPictures(manifest: unknown): PostcardPicture[] {
  if (!isObj(manifest) || !isObj(manifest.provides)) return [];
  const other = toldProvides(manifest.provides).other;
  const sets = isObj(other) ? other.postcard_sets : null;
  const out: PostcardPicture[] = [];
  for (const set of Array.isArray(sets) ? sets : isObj(sets) ? Object.values(sets) : []) {
    for (const card of isObj(set) && Array.isArray(set.cards) ? set.cards : []) {
      if (out.length >= MAX_POSTCARDS) return out;
      const got = isObj(card) ? bytesOf(card.stamp) : null;
      if (!isObj(card) || !got || got.bytes.length < MIN_STAMP_BYTES) continue;
      const { info, problems } = pictureProblems(got.bytes, got.mime);
      if (info && !problems.length) out.push({ name: clean(card.name, 120), caption: clean(card.caption, 400) || null, bytes: got.bytes, info });
    }
  }
  return out;
}
