// D-125: a listing's card is a front cover with one line on it.
import { describe, it, expect } from 'vitest';
import { existsSync, statSync } from 'node:fs';
import { COVERS, firstLine, frontOf, officialCover, wholeSentences } from '../src/lib/v4/covers';

describe('front covers (D-125)', () => {
  it('every official cover names a picture that ships and is light', () => {
    for (const [id, c] of Object.entries(COVERS)) {
      expect(c.line.length, id).toBeLessThanOrEqual(110);
      expect(existsSync('static' + c.image), c.image).toBe(true);
      expect(statSync('static' + c.image).size, c.image).toBeLessThan(150 * 1024);
    }
  });
  it("puts the maker's picture first, then the official cover, then a postcard, then a drawing", () => {
    const pack = { kind: 'pack', title: 'Longburn fleet', pack_id: 'sse.longburn-fleet' };
    expect(frontOf(pack, '/asset/x').image).toBe('/asset/x');
    expect(frontOf(pack, null).image).toBe('/covers/longburn-fleet.jpg');
    const other = frontOf({ kind: 'pack', title: 'Ada', pack_id: 'ada.ships', provides: { designs: 2 } }, null);
    expect(other).toMatchObject({ image: null, title: 'Ada' });
    expect(other.types.map((t) => t.id)).toEqual(['constructs']);
    expect(frontOf(pack, null, '/asset/p').image).toBe('/covers/longburn-fleet.jpg');
    expect(frontOf({ kind: 'pack', title: 'Ada', pack_id: 'ada.ships' }, null, '/asset/p').image).toBe('/asset/p');
  });
  it('a pack id that is not a cover is not one by accident', () => {
    expect(officialCover('constructor')).toBeNull();
  });
  it('keeps "unofficial" on the card when the title drops it, and counts only packs to fetch', () => {
    const f = frontOf({ kind: 'pack', title: 'Rocks (unofficial fan pack)', pack_id: 'fan.rocks', creator: 'Ada', requires: [{ id: 'sse.base-sol' }, { id: 'sse.starship-parts' }] }, null);
    expect(f.title).toBe('Rocks');
    expect(f.foot).toBe('Unofficial fan pack by Ada, needs 1 other pack');
    expect(frontOf({ kind: 'pack', title: 'A', pack_id: 'ada.a', creator: 'Ada' }, null).foot).toBe('By Ada');
  });
  it('takes the first sentence, never half a word', () => {
    expect(firstLine('One ship. Two ships.')).toBe('One ship.');
    const long = firstLine('word '.repeat(60));
    expect(long.length).toBeLessThanOrEqual(111);
    expect(long).toMatch(/word…$/);
    expect(firstLine(null)).toBe('');
  });
  it('ends a description that was cut at 400 characters at its last whole sentence', () => {
    const cut = ('It flies. '.repeat(39) + 'Load it by itself to look').slice(0, 400);
    expect(cut).toHaveLength(400);
    expect(wholeSentences(cut)).toMatch(/It flies\.$/);
    expect(wholeSentences('Short and unfinished')).toBe('Short and unfinished');
  });
});
