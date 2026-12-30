// D-126: a listing inherits its pack's postcards, never the game master's.
import { describe, it, expect } from 'vitest';
import { postcardPictures, isPostcard, MAX_POSTCARDS, MIN_STAMP_BYTES, POSTCARDS_FROM } from '../src/lib/v4/postcards';
import { PACK_ICONS, typesOf } from '../src/lib/v4/packIcons';
import { ITEM_BADGES } from '../src/lib/itemBadges';

/** A WebP's own header and then nothing in particular: what the check reads. */
function stamp(bytes = 9000, width = 640): string {
  const b = Buffer.alloc(bytes, 7);
  b.write('RIFF', 0, 'latin1'); b.write('WEBPVP8X', 8, 'latin1');
  b.writeUIntLE(width - 1, 24, 3); b.writeUIntLE(639, 27, 3);
  return 'data:image/webp;base64,' + b.toString('base64');
}
const pack = (cards: unknown[], set: object = {}) => ({ provides: { other: { postcard_sets: [{ id: 'a.set', ...set, cards }] } } });
const names = (m: unknown) => postcardPictures(m).map((p) => p.name);

describe('postcards on a listing (D-126)', () => {
  it('reads each postcard with its name, words and size', () => {
    const [p] = postcardPictures(pack([{ name: 'Adrian', caption: 'A green  world.', stamp: stamp() }]));
    expect(p).toMatchObject({ name: 'Adrian', caption: 'A green world.', info: { mime: 'image/webp', width: 640, height: 640 } });
    expect(p.bytes).toHaveLength(9000);
  });
  it('never reads one kept for the game master, however it is marked', () => {
    const open = { name: 'Dam', stamp: stamp() };
    expect(names(pack([open, { name: 'Secret', gm_only: true, stamp: stamp() }, { name: 'Hills', bookmark: { gm_only: true }, stamp: stamp() }]))).toEqual(['Dam']);
    expect(names(pack([open], { gm_only: true }))).toEqual([]);
  });
  it('leaves out what is not a picture, is too wide, or is an all but black square', () => {
    expect(names(pack([{ name: 'none' }, { name: 'svg', stamp: 'data:image/svg+xml;base64,PHN2Zz4=' }, { name: 'link', stamp: 'https://example.com/a.webp' },
      { name: 'wide', stamp: stamp(9000, 4000) }, { name: 'dark', stamp: stamp(MIN_STAMP_BYTES - 1) }, { name: 'false', stamp: 'data:image/webp;base64,' + Buffer.alloc(9000, 65).toString('base64') }]))).toEqual([]);
    expect(names(null)).toEqual([]);
  });
  it('stops at the most a listing inherits', () => {
    expect(names(pack(Array.from({ length: MAX_POSTCARDS + 5 }, (_, i) => ({ name: String(i), stamp: stamp() }))))).toHaveLength(MAX_POSTCARDS);
  });
  it("tells a pack's postcard from a maker's picture by its place", () => {
    expect(isPostcard({ position: POSTCARDS_FROM, source: 'app' })).toBe(true);
    expect(isPostcard({ position: 3, source: 'app' })).toBe(false);
  });
  it('every kind of pack has an icon', () => {
    const kinds = ITEM_BADGES.filter((b) => b.group === 'what' && !['system', 'clip'].includes(b.id)).map((b) => b.id);
    expect(Object.keys(PACK_ICONS).sort()).toEqual([...kinds].sort());
    expect(typesOf(['v4', 'physics', 'setting']).map((t) => t.id)).toEqual(['setting', 'physics']);
  });
});
