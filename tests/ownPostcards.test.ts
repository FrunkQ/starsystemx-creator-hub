// D-128: the owner's own postcards are let through, anyone else's wait, and a ban always stands.
import { describe, it, expect, vi } from 'vitest';
import { ensurePostcards } from '../src/lib/server/pictures';

type Row = Record<string, any>;
function fakeDb(tables: Record<string, Row[]>) {
  return { from(t: string) {
    let rows = (tables[t] ??= []); let patch: Row | null = null;
    const done = () => { if (patch) rows.forEach((r) => Object.assign(r, patch)); return { data: rows, error: null }; };
    const q: any = { select: () => q, limit: () => q, order: () => q,
      eq: (k: string, v: unknown) => { rows = rows.filter((r) => r[k] === v); return q; },
      in: (k: string, v: unknown[]) => { rows = rows.filter((r) => v.includes(r[k])); return q; },
      update: (p: Row) => { patch = p; return q; },
      upsert: async (all: Row[]) => { for (const r of all) if (!tables[t].some((x) => x.sha256 === r.sha256)) tables[t].push({ ...r }); return { error: null }; },
      insert: async (r: Row) => { tables[t].push(r); return { error: null }; },
      maybeSingle: async () => ({ data: rows[0] ?? null, error: null }),
      then: (ok: (v: unknown) => unknown) => Promise.resolve(done()).then(ok) };
    return q;
  } } as any;
}
vi.mock('$lib/v4/postcards', async (orig) => ({ ...(await orig<object>()),
  postcardPictures: () => [{ name: 'View', caption: null, bytes: new Uint8Array(3000).fill(7), info: { mime: 'image/webp', width: 640, height: 640 } }] }));

const world = (role: string, waiting: Row[] = []) => ({
  creators: [{ id: 'm', role, trusted: false, account_tier: 'free' }],
  v4_listings: [{ id: 'L', kind: 'pack', creator_id: 'm', newest_item_id: 'I', cover_sha256: null }],
  v4_items: [{ id: 'I', sha256: 'f'.repeat(64), provides: { postcard_sets: 1 } }],
  v4_listing_pictures: waiting.map((w, i) => ({ id: 'p' + i, listing_id: 'L', item_id: 'I', sha256: w.sha256, position: 1000 + i, source: 'app' })),
  assets: waiting
}) as Record<string, Row[]>;
const env = { HUB_BUNDLES: { get: async () => ({ text: async () => '{}' }) }, HUB_ASSETS: { head: async () => null, put: async () => null } } as any;

describe('inherited postcards and review', () => {
  it('approves the owner\'s on arrival, marked for the review page', async () => {
    const t = world('admin'); expect(await ensurePostcards(env, fakeDb(t), 'L')).toBe(true);
    expect(t.assets).toMatchObject([{ review_state: 'approved', approved_on_trust: true }]);
  });
  it('keeps another maker\'s waiting, a moderator\'s among them', async () => {
    for (const role of ['user', 'moderator']) {
      const t = world(role); await ensurePostcards(env, fakeDb(t), 'L');
      expect(t.assets).toMatchObject([{ review_state: 'novel' }]);
    }
  });
  it('lets the owner\'s waiting ones through, but never a banned or flagged one', async () => {
    const rows = () => [{ sha256: 'a', review_state: 'novel', flagged: false }, { sha256: 'b', review_state: 'banned', flagged: false }, { sha256: 'c', review_state: 'novel', flagged: true }];
    const t = world('admin', rows()); expect(await ensurePostcards(env, fakeDb(t), 'L')).toBe(true);
    expect(t.assets.map((a) => a.review_state)).toEqual(['approved', 'banned', 'novel']);
    const u = world('user', rows()); expect(await ensurePostcards(env, fakeDb(u), 'L')).toBe(false);
    expect(u.assets.map((a) => a.review_state)).toEqual(['novel', 'banned', 'novel']);
  });
});
