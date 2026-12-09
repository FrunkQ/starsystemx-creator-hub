// D-106 and D-107: a published pack id is reserved for ever (0046), and the store reads the
// campaign files SSE4 downloads now (gzip, packed events, sse.campaign-save/2).
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { readV4, packedCount, gunzipCapped } from '../src/lib/v4/read';
import { packRefusal, linkCampaignPacks, goneVersion, cleanFingerprint } from '../src/lib/server/v4';

type Row = Record<string, unknown>;
/** A tiny stand-in for the Supabase client: tables as arrays, `eq` filters, `maybeSingle`. */
function fakeDb(tables: Record<string, Row[] | 'missing'>) {
  return {
    from(table: string) {
      const filters: [string, unknown][] = [];
      const rows = () => {
        const t = tables[table];
        if (t === 'missing') return 'missing' as const;
        return (t ?? []).filter((r) => filters.every(([k, v]) => r[k] === v));
      };
      const q = {
        select: () => q,
        eq: (k: string, v: unknown) => { filters.push([k, v]); return q; },
        maybeSingle: async () => {
          const r = rows();
          if (r === 'missing') return { data: null, error: { code: 'PGRST205', message: `Could not find the table 'public.${table}'` } };
          return { data: r[0] ?? null, error: null };
        },
        then: (ok: (v: unknown) => unknown) => {
          const r = rows();
          return Promise.resolve(r === 'missing' ? { data: null, error: { code: 'PGRST205', message: 'no table' } } : { data: r, error: null }).then(ok);
        }
      };
      return q;
    }
  } as never;
}

const ada = { id: 'ada', handle: 'ada', role: 'user' as const, state: 'active' as const };
const eve = { id: 'eve', handle: 'eve', role: 'user' as const, state: 'active' as const };
const alex = { id: 'alex', handle: 'alex', role: 'admin' as const, state: 'active' as const };

describe('a pack id is reserved for ever (D-106)', () => {
  it('refuses a stranger after the maker deleted their account, though no item row is left', async () => {
    // Ada published acme.ports 1.0.0, then deleted her account: the item row cascaded away, the
    // claim stayed with no owner. This is the takeover the launch review found.
    const sb = fakeDb({
      v4_items: [],
      v4_pack_ids: [{ pack_id: 'acme.ports', creator_id: null }],
      v4_pack_versions: [{ pack_id: 'acme.ports', pack_version: '1.0.0', slug: 'acme.ports-1.0.0' }]
    });
    expect(await packRefusal(sb, eve, 'acme.ports', '1.0.0')).toMatchObject({ code: 'pack-id-taken', status: 409 });
    expect(await packRefusal(sb, eve, 'acme.ports', '2.0.0')).toMatchObject({ code: 'pack-id-taken' });
    // Not even the same person on a new account: the id has no owner to match.
    expect(await packRefusal(sb, ada, 'acme.ports', '2.0.0')).toMatchObject({ code: 'pack-id-taken' });
  });

  it('lets the owner publish a new version and refuses a version number used before', async () => {
    const sb = fakeDb({
      v4_items: [],
      v4_pack_ids: [{ pack_id: 'acme.ports', creator_id: 'ada' }],
      v4_pack_versions: [{ pack_id: 'acme.ports', pack_version: '1.0.0', slug: 'acme.ports-1.0.0' }]
    });
    expect(await packRefusal(sb, ada, 'acme.ports', '1.1.0')).toBeNull();
    expect(await packRefusal(sb, ada, 'acme.ports', '1.0.0')).toMatchObject({ code: 'version-exists' });
    expect(await packRefusal(sb, eve, 'eve.ports', '1.0.0')).toBeNull();
  });

  it('falls back to the live-row check before migration 0046 has run', async () => {
    const sb = fakeDb({
      v4_items: [{ kind: 'pack', pack_id: 'acme.ports', pack_version: '1.0.0', creator_id: 'ada' }],
      v4_pack_ids: 'missing', v4_pack_versions: 'missing'
    });
    expect(await packRefusal(sb, eve, 'acme.ports', '2.0.0')).toMatchObject({ code: 'pack-id-taken' });
    expect(await packRefusal(sb, ada, 'acme.ports', '1.0.0')).toMatchObject({ code: 'version-exists' });
    expect(await packRefusal(sb, ada, 'acme.ports', '1.1.0')).toBeNull();
  });

  it('keeps sse. for the official packs', async () => {
    const sb = fakeDb({ v4_items: [], v4_pack_ids: [], v4_pack_versions: [] });
    expect(await packRefusal(sb, eve, 'sse.base-physics', '9.0.0')).toMatchObject({ code: 'pack-id-reserved' });
    expect(await packRefusal(sb, alex, 'sse.sol-today', '0.2.0')).toBeNull();
    expect(await packRefusal(sb, alex, 'local.my-ships', '1.0.0')).toMatchObject({ code: 'pack-id-reserved' });
    expect(await packRefusal(sb, alex, 'campaign.kestrel-drives', '1.0.0')).toMatchObject({ code: 'pack-id-reserved' });
  });

  it('says a gone version is gone, and only when its row is really gone', async () => {
    const ver = { pack_id: 'acme.ports', pack_version: '1.0.0', slug: 'acme.ports-1.0.0' };
    expect(await goneVersion(fakeDb({ v4_items: [], v4_pack_versions: [ver] }), 'acme.ports-1.0.0')).toMatchObject({ pack_id: 'acme.ports' });
    expect(await goneVersion(fakeDb({ v4_items: [{ id: 'i', slug: 'acme.ports-1.0.0' }], v4_pack_versions: [ver] }), 'acme.ports-1.0.0')).toBeNull();
    expect(await goneVersion(fakeDb({ v4_items: [], v4_pack_versions: 'missing' }), 'acme.ports-1.0.0')).toBeNull();
  });
});

describe('the reservation migration (0046)', () => {
  const sql = readFileSync('db/migrations/0046_v4_pack_reservations.sql', 'utf8').replace(/--.*$/gm, '');
  it('only adds: no drop, delete, update or truncate, and nothing cascades from a deleted account', () => {
    expect(sql).not.toMatch(/\b(drop|delete\s+from|truncate)\b/i);
    expect(sql).not.toMatch(/^\s*update\b/im);
    expect(sql).not.toMatch(/on delete cascade/i);
    expect(sql).toMatch(/creator_id\s+uuid references creators \(id\) on delete set null/);
    for (const t of ['v4_pack_ids', 'v4_pack_versions']) expect(sql).toMatch(new RegExp(`alter table ${t}\\s+enable row level security`));
    expect(sql).not.toMatch(/create policy/i);
  });
  it('enforces the rule in a trigger on every pack insert, with the error codes the hub reads', () => {
    expect(sql).toMatch(/before insert on v4_items/);
    expect(sql).toMatch(/before update on v4_items/);
    for (const c of ['SX001', 'SX002', 'SX003']) expect(sql).toContain(`'${c}'`);
    expect(sql).toMatch(/owner is null or owner <> new\.creator_id/);
  });
});

const MAX = 50 * 1024 * 1024;
const packedV1 = new Uint8Array(readFileSync('tests/fixtures/v4/campaign-packed-v1.json.gz'));
const plainOf = (gz: Uint8Array) => JSON.parse(new TextDecoder().decode(gunzipCapped(gz, MAX) as Uint8Array));

describe('the campaign file SSE4 downloads now (D-107)', () => {
  it('reads a gzipped save with packed events, as SSE4 writes it (fixture made by SSE4\'s own packExport)', () => {
    const r = readV4(packedV1, MAX);
    expect(r.ok).toBe(true);
    if (!r.ok || r.item.kind !== 'campaign') return;
    expect(r.item).toMatchObject({ root: 'u:kestrel', stateHash: 'abc123', events: 3 });
    expect(r.item.stack).toEqual([
      { id: 'acme.ports', version: '1.2.0', whole: false },
      { id: 'test.dressing-toy', version: '0.1.0', whole: true }
    ]);
    const stored = JSON.parse(new TextDecoder().decode(r.bytes));
    expect(stored.export.record).toBeUndefined();
    expect(stored.export.record_head).toBeUndefined();
    expect(stored.export.events.format).toBe('sse.events.packed/1');
    expect(stored.workspace.undo).toEqual([]);
  });

  it('counts packed frames itself and refuses damaged packing or a wrong count', () => {
    const doc = plainOf(packedV1);
    expect(packedCount(doc.export.events)).toBe(3);
    const lie = { ...doc, export: { ...doc.export, events: { ...doc.export.events, count: 4 } } };
    expect(readV4(gzipSync(JSON.stringify(lie)), MAX)).toMatchObject({ ok: false, code: 'bad-campaign' });
    const cut = { ...doc, export: { ...doc.export, events: { ...doc.export.events, base64: doc.export.events.base64.slice(0, 40) } } };
    expect(readV4(gzipSync(JSON.stringify(cut)), MAX)).toMatchObject({ ok: false, code: 'bad-campaign' });
  });

  it('refuses the browser-only copy, a damaged gzip, and a gzip that unpacks past the limit', () => {
    const doc = plainOf(packedV1);
    const kept = { ...doc, export: { ...doc.export, events: { format: 'sse.events.kept/1', count: 3, sha256: 'a'.repeat(64), bytes: 9 } } };
    const r = readV4(new TextEncoder().encode(JSON.stringify(kept)), MAX);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.message).toMatch(/Download/);
    expect(readV4(packedV1.slice(0, 30), MAX)).toMatchObject({ ok: false, code: 'not-json' });
    const bomb = gzipSync(Buffer.alloc(5_000_000, 32));
    expect(bomb.length).toBeLessThan(10_000);
    expect(readV4(new Uint8Array(bomb), 1_000_000)).toMatchObject({ ok: false, code: 'too-big' });
  });

  it('reads /2 and strips seat keys and uncredited logos; says so for a newer tag', () => {
    const doc = plainOf(packedV1);
    const v2 = {
      ...doc, schema: 'sse.campaign-save/2', app: { build: 'abc1234', epoch: 3 },
      seats: { keys: ['SECRET-SEAT-KEY'] },
      assets: { format: 'sse.assets/1', items: [
        { id: 'p1', kind: 'photo', base64: 'AA==' },
        { id: 'l1', kind: 'logo', base64: 'AA==' },
        { id: 'l2', kind: 'logo', base64: 'AA==', credit: 'Ada' }
      ] }
    };
    const r = readV4(gzipSync(JSON.stringify(v2)), MAX);
    expect(r.ok).toBe(true);
    if (!r.ok || r.item.kind !== 'campaign') return;
    expect(r.item.app).toEqual({ build: 'abc1234', epoch: '3' });
    const stored = new TextDecoder().decode(r.bytes);
    expect(stored).not.toContain('SECRET-SEAT-KEY');
    expect(JSON.parse(stored).assets.items.map((a: { id: string }) => a.id)).toEqual(['p1', 'l2']);
    expect(readV4(gzipSync(JSON.stringify({ ...doc, schema: 'sse.campaign-save/3' })), MAX)).toMatchObject({ ok: false, code: 'newer' });
  });

  it('keeps the GM record only when the GM chose to publish it (record_public: true)', () => {
    const doc = plainOf(packedV1);
    const kept = readV4(gzipSync(JSON.stringify({ ...doc, schema: 'sse.campaign-save/2', record_public: true })), MAX);
    expect(kept.ok).toBe(true);
    if (!kept.ok || kept.item.kind !== 'campaign') return;
    expect(kept.item.gmNotes).toBe(true);
    const out = JSON.parse(new TextDecoder().decode(kept.bytes));
    expect(out.export.record.format).toBe('sse.events.packed/1');
    expect(out.export.record_head).toBe('ff');
    expect(out.workspace.undo).toEqual([]);
    for (const not of ['true', 1, 'yes', {}]) {
      const r = readV4(gzipSync(JSON.stringify({ ...doc, record_public: not })), MAX);
      if (!r.ok || r.item.kind !== 'campaign') throw new Error('read');
      expect(r.item.gmNotes).toBe(false);
      expect(JSON.parse(new TextDecoder().decode(r.bytes)).export.record).toBeUndefined();
    }
  });

  it('refuses a stack entry that is neither a pack nor a stub, or has no readable id', () => {
    const doc = plainOf(packedV1);
    const bad = { ...doc, stack: { added: [{ format: 'what', id: 'a.b', version: '1.0.0' }, { format: 'sse.pack.kept/1', id: '<script>', version: '1' }], campaign: null } };
    const r = readV4(gzipSync(JSON.stringify(bad)), MAX);
    expect(r).toMatchObject({ ok: false, code: 'bad-campaign' });
    if (!r.ok) expect(r.problems).toHaveLength(2);
  });
});

describe('a campaign\'s named packs must be findable (D-107)', () => {
  const read = readV4(packedV1, MAX);
  if (!read.ok || read.item.kind !== 'campaign') throw new Error('fixture');
  const { bytes, item } = read;
  const noFiles = { get: async () => null };
  const dressingText = readFileSync('tests/fixtures/v4/dressing-toy.json', 'utf8');
  const files = (text: string) => ({ get: async (k: string) => (k === 'v4/' + 'd'.repeat(64) + '.json' ? { text: async () => text } : null) });
  const both = (text: string) => fakeDb({ v4_items: [
    { slug: 'acme.ports-1.2.0', kind: 'pack', state: 'public', sha256: 'a'.repeat(64) },
    { slug: 'test.dressing-toy-0.1.0', kind: 'pack', state: 'public', sha256: 'd'.repeat(64) }
  ] });

  it('refuses when a named pack is not on Explorers, saying which', async () => {
    const r = await linkCampaignPacks(fakeDb({ v4_items: [] }), noFiles, bytes, item, 'https://hub.test');
    expect(r).toMatchObject({ ok: false, code: 'packs-not-carried', problems: ['acme.ports 1.2.0'] });
    const held = await linkCampaignPacks(fakeDb({ v4_items: [{ slug: 'acme.ports-1.2.0', kind: 'pack', state: 'held' }] }), noFiles, bytes, item, 'https://hub.test');
    expect(held.ok).toBe(false);
  });

  it('rewrites the stub\'s link to this site, dropping the one the uploader\'s file held', async () => {
    const r = await linkCampaignPacks(fakeDb({ v4_items: [{ slug: 'acme.ports-1.2.0', kind: 'pack', state: 'withdrawn' }] }), noFiles, bytes, item, 'https://hub.test');
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const doc = JSON.parse(new TextDecoder().decode(r.bytes));
    expect(doc.stack.added[0]).toMatchObject({ format: 'sse.pack.kept/1', id: 'acme.ports', from: 'https://hub.test/api/v4/acme.ports-1.2.0' });
    expect(JSON.stringify(doc)).not.toContain('evil.example');
    expect(doc.stack.added[1].format).toBe('sse.pack/2');
  });

  it('turns a whole pack Explorers publishes with the same content into a pin SSE4 can check', async () => {
    const r = await linkCampaignPacks(both(dressingText), files(dressingText), bytes, item, 'https://hub.test');
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const doc = JSON.parse(new TextDecoder().decode(r.bytes));
    const pin = doc.stack.added[1];
    expect(pin).toMatchObject({ format: 'sse.pack.kept/1', id: 'test.dressing-toy', version: '0.1.0', from: 'https://hub.test/api/v4/test.dressing-toy-0.1.0' });
    // SSE4's kept-pack fingerprint: SHA-256 of the pack as JSON.stringify writes it (campaign-store.ts).
    const { createHash } = await import('node:crypto');
    expect(pin.sha256).toBe(createHash('sha256').update(JSON.stringify(JSON.parse(dressingText))).digest('hex'));
  });

  it('refuses a whole pack that differs from the one published under its name', async () => {
    const other = JSON.stringify({ ...JSON.parse(dressingText), licence: 'changed' });
    const r = await linkCampaignPacks(both(other), files(other), bytes, item, 'https://hub.test');
    expect(r).toMatchObject({ ok: false, code: 'pack-differs', problems: ['test.dressing-toy 0.1.0'] });
  });
});

describe('the fingerprint SSE4 reports (pack contract section 5, 0047)', () => {
  const hex = 'AB'.repeat(32);
  it('keeps it only when it names this pack\'s own id and version, lower-cased', () => {
    expect(cleanFingerprint(`acme.ports@1.2.0#${hex}`, 'acme.ports', '1.2.0')).toBe(`acme.ports@1.2.0#${'ab'.repeat(32)}`);
    expect(cleanFingerprint(`acme.ports@1.2.1#${hex}`, 'acme.ports', '1.2.0')).toBeNull();
    expect(cleanFingerprint(`evil.ports@1.2.0#${hex}`, 'acme.ports', '1.2.0')).toBeNull();
    expect(cleanFingerprint('acme.ports@1.2.0#abc', 'acme.ports', '1.2.0')).toBeNull();
    expect(cleanFingerprint(`acme.ports@1.2.0#${hex}<script>`, 'acme.ports', '1.2.0')).toBeNull();
  });
  it('is added by a migration that only adds one nullable column', () => {
    const sql = readFileSync('db/migrations/0047_v4_pack_fingerprint.sql', 'utf8').replace(/--.*$/gm, '');
    expect(sql).not.toMatch(/\b(drop|delete\s+from|truncate|update)\b/i);
    expect(sql).toMatch(/alter table v4_items add column if not exists pack_fingerprint text;/);
    expect(sql).not.toMatch(/not null|default/i);
  });
});
