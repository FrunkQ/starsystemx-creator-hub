// D-127: a picture waiting for review is shown to its maker through the private door, and to nobody else.
import { describe, it, expect } from 'vitest';
import { vi } from 'vitest';

const HASH = 'a'.repeat(64);
const tables: Record<string, Record<string, unknown>[]> = {
  assets: [{ sha256: HASH, review_state: 'novel' }],
  v4_listing_pictures: [{ listing_id: 'L1', sha256: HASH }],
  v4_listings: [{ id: 'L1', creator_id: 'maker' }, { id: 'L2', creator_id: 'other' }],
  systems: []
};
vi.mock('$lib/server/db', () => ({
  db: () => ({
    from(t: string) {
      let rows = tables[t] ?? [];
      const q: any = {
        select: () => q, limit: () => q,
        eq: (k: string, v: unknown) => { rows = rows.filter((r) => r[k] === v); return q; },
        in: (k: string, v: unknown[]) => { rows = rows.filter((r) => v.includes(r[k])); return q; },
        maybeSingle: async () => ({ data: rows[0] ?? null, error: null }),
        then: (ok: (v: unknown) => unknown) => Promise.resolve({ data: rows, error: null }).then(ok)
      };
      return q;
    }
  })
}));
vi.mock('$lib/server/r2', () => ({ getAsset: async () => ({ body: 'picture', size: 7, httpMetadata: { contentType: 'image/webp' } }) }));

import { GET as privateDoor } from '../src/routes/private/asset/[hash]/+server';
import { GET as publicDoor } from '../src/routes/asset/[hash]/+server';
import { pagePictureUrl } from '../src/lib/server/listing';

const ask = async (door: unknown, viewer: unknown) => {
  try { return (await (door as any)({ params: { hash: HASH }, platform: { env: {} }, locals: { viewer }, setHeaders: () => {} })).status; }
  catch (e) { return (e as { status: number }).status; }
};
const as = (id: string, role = 'user') => ({ id, role, state: 'active', handle: id });

describe('a waiting picture on an SSE4 listing', () => {
  it('is addressed at the private door, and an approved one at the public door', () => {
    expect(pagePictureUrl('https://x', { sha256: HASH, state: 'waiting' })).toBe('/private/asset/' + HASH);
    expect(pagePictureUrl('https://x', { sha256: HASH, state: 'shown' })).toBe('https://x/asset/' + HASH);
  });
  it('opens for its maker and for staff', async () => {
    expect(await ask(privateDoor, as('maker'))).toBe(200);
    expect(await ask(privateDoor, as('mod', 'moderator'))).toBe(200);
  });
  it('stays shut to another maker, to a visitor and at the public door', async () => {
    expect(await ask(privateDoor, as('other'))).toBe(404);
    expect(await ask(privateDoor, null)).toBe(404);
    expect(await ask(publicDoor, as('maker'))).toBe(404);
  });
});
