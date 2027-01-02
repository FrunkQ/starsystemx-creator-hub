// D-110: the push to the store (PH1 to PH5). Licence ids and the built-on check, the goes list on a
// campaign, the contents index, listing pictures from their own bytes, the app routes' origins, and
// stagePush checking a push as a whole. The release itself (all or nothing, revisions) is the database
// function in 0048, run against Postgres when the migration was written (see the PR).
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { gunzipSync, gzipSync } from 'node:zlib';
import { licenceIdOf, effectiveLicence, readBuiltOn, checkBuiltOn, flatBuiltOn, licenceProblem, licenceRules, licenceWords, allowsCopy } from '../src/lib/v4/licence';
import { applyGoes, answerFor, GOES, type GoesTable } from '../src/lib/v4/goes';
import { contentsOf } from '../src/lib/v4/contents';
import { cleanHolds, holdsLine } from '../src/lib/v4/holds';
import { cleanSketch, sketchNodes, sketchCounts } from '../src/lib/v4/sketch';
import { screenMatrix, screenStyle, cleanScreen, cleanLook } from '../src/lib/v4/screens';
import { renderCover, DEFAULT_COVER_OPTIONS, systemLayout, tinted, PALETTE } from '../src/lib/cover/generate';
import { whatItHolds, providesLine, containsOf, looksLikeV4 } from '../src/lib/v4/read';
import { v4Shown } from '../src/lib/server/v4upload';
import { pictureInfo, pictureProblems } from '../src/lib/v4/picture';
import { readV4 } from '../src/lib/v4/read';
import { isAppApi, isAppOrigin, appCors } from '../src/lib/server/cors';
import { stagePush, fromBase64 } from '../src/lib/server/push';

const enc = (o: unknown) => new TextEncoder().encode(JSON.stringify(o));
const campaignBase = () => JSON.parse(gunzipSync(readFileSync('tests/fixtures/v4/campaign-packed-v1.json.gz')).toString()) as Record<string, any>;

function yards(version = '0.1.0', extra: Record<string, unknown> = {}) {
  return {
    format: 'sse.pack/2', id: 'ada.yards', version, kind: ['universe'], licence: 'CC-BY-4.0',
    about: { title: 'Ada Yards', summary: 'Ships of the yards', figures: { 'designs/ada.rocinante': { mass_t: 450, crew: 4, bad: 'x' } } },
    provides: { other: { designs: { 'ada.rocinante': { name: 'Rocinante' }, 'ada.skiff': { title: 'Skiff' } }, palette: { 'ada.drive': { name: 'Ion drive' } } } },
    ...extra
  };
}

describe('licence ids (design 6.1)', () => {
  it('reads the ids and the usual spellings, and treats anything else as all rights reserved', () => {
    expect(licenceIdOf('CC-BY-4.0')).toBe('CC-BY-4.0');
    expect(licenceIdOf('CC BY-SA 4.0')).toBe('CC-BY-SA-4.0');
    expect(licenceIdOf('cc0')).toBe('CC0-1.0');
    expect(licenceIdOf('GPL-3.0')).toBeNull();
    expect(effectiveLicence('GPL-3.0')).toBe('all-rights-reserved');
    expect(effectiveLicence('cc-by-nc-4.0')).toBe('CC-BY-NC-4.0');
    // Read, not offered (D-117): code licences beside data.
    expect(licenceIdOf('Apache-2.0')).toBe('Apache-2.0');
    expect(licenceIdOf('apache license 2.0')).toBe('Apache-2.0');
    expect(licenceIdOf('MIT')).toBe('MIT');
  });
});

describe('combined licences (SPDX expressions, D-117)', () => {
  it('reads the History of spaceflight pack licence as both licences, canonically', () => {
    expect(licenceIdOf('CC-BY-4.0 AND Apache-2.0')).toBe('CC-BY-4.0 AND Apache-2.0');
    expect(licenceIdOf('  cc by 4.0  and  apache-2.0 ')).toBe('CC-BY-4.0 AND Apache-2.0');
    expect(licenceIdOf('(CC-BY-4.0 AND Apache-2.0)')).toBe('CC-BY-4.0 AND Apache-2.0');
    expect(licenceIdOf('CC-BY-4.0 AND CC-BY-4.0')).toBe('CC-BY-4.0');
    const w = licenceWords('CC-BY-4.0 AND Apache-2.0');
    expect(w.label).toBe('CC BY 4.0 and Apache 2.0');
    expect(w.may).toBe('use, copy and change, with credit');
    expect(w.parts.map((p) => p.id)).toEqual(['CC-BY-4.0', 'Apache-2.0']);
    expect(w.pieces.filter((p) => p.url).length).toBe(2);
    expect(allowsCopy('CC-BY-4.0 AND Apache-2.0')).toBe(true);
  });
  it('an unknown licence anywhere in an expression makes the whole thing unknown', () => {
    expect(licenceIdOf('CC-BY-4.0 AND GPL-3.0')).toBeNull();
    expect(effectiveLicence('CC-BY-4.0 AND GPL-3.0')).toBe('all-rights-reserved');
    expect(licenceProblem('CC-BY-4.0 AND GPL-3.0')).toMatch(/"GPL-3.0" is not a licence the store knows/);
    expect(licenceWords(null, 'CC-BY-4.0 AND GPL-3.0')).toMatchObject({ label: 'CC-BY-4.0 AND GPL-3.0', may: 'use it in their games; not copy or change it' });
  });
  it('refuses exceptions (WITH) and broken expressions clearly', () => {
    expect(licenceIdOf('Apache-2.0 WITH LLVM-exception')).toBeNull();
    expect(licenceProblem('Apache-2.0 WITH LLVM-exception')).toMatch(/exceptions .*not judged/);
    expect(licenceProblem('CC-BY-4.0 AND')).toMatch(/missing/);
    expect(licenceProblem('(CC-BY-4.0 AND MIT')).toMatch(/brackets/);
  });
  it('AND takes every part\'s terms: share-alike and non-commercial carry through', () => {
    const r = licenceRules('CC-BY-SA-4.0 AND Apache-2.0');
    expect(r).toMatchObject({ copy: true, share_alike: true, non_commercial: false, carry: ['CC-BY-SA-4.0'] });
    expect(licenceWords('CC-BY-SA-4.0 AND Apache-2.0').may).toBe('use, copy and change, with credit; copies carry CC BY-SA 4.0');
    expect(licenceRules('CC-BY-NC-4.0 AND MIT').non_commercial).toBe(true);
    expect(licenceRules('all-rights-reserved AND MIT').copy).toBe(false);
  });
  it('OR counts as its most open choice, and AND binds tighter than OR', () => {
    expect(licenceRules('CC-BY-NC-4.0 OR CC0-1.0')).toMatchObject({ copy: true, non_commercial: false, credit: false });
    expect(licenceIdOf('CC0-1.0 OR CC-BY-4.0 AND Apache-2.0')).toBe('CC0-1.0 OR CC-BY-4.0 AND Apache-2.0');
    expect(licenceIdOf('MIT AND (CC0-1.0 OR CC-BY-4.0)')).toBe('MIT AND (CC0-1.0 OR CC-BY-4.0)');
    expect(licenceWords('CC0-1.0 OR CC-BY-4.0').may).toMatch(/^pick one licence; with the most open, anything$/);
  });
  it('the built-on check reads expressions: a copy of share-alike mixed work must carry the share-alike part', () => {
    const l = readBuiltOn([{ pack: 'mix.p', version: '1.0.0' }]).list;
    const served = new Map([['mix.p@1.0.0', { title: 'Mix', licence: 'CC-BY-SA-4.0 AND Apache-2.0', licence_id: null, priced: false }]]);
    expect(checkBuiltOn(l, served, { licence: 'CC-BY-4.0', priced: false }).join(' ')).toMatch(/must carry CC BY-SA 4.0/);
    expect(checkBuiltOn(l, served, { licence: 'CC-BY-SA-4.0', priced: false })).toEqual([]);
    const open = new Map([['mix.p@1.0.0', { title: 'Mix', licence: 'CC-BY-4.0 AND Apache-2.0', licence_id: null, priced: false }]]);
    expect(checkBuiltOn(l, open, { licence: 'CC-BY-4.0', priced: false })).toEqual([]);
  });
});

describe('the built-on check (design 6.2)', () => {
  const list = readBuiltOn([
    { pack: 'bob.ships', version: '1.0.0', maker: 'Bob', licence: 'CC-BY-SA-4.0', built_on: [{ pack: 'cy.closed', version: '2.0.0' }] }
  ]);
  it('reads nested entries once each', () => {
    expect(list.problems).toEqual([]);
    expect(flatBuiltOn(list.list).map((e) => e.pack)).toEqual(['bob.ships', 'cy.closed']);
    expect(readBuiltOn([{ maker: 'x' }]).problems.length).toBe(1);
    expect(readBuiltOn('nope').problems.length).toBe(1);
  });
  it('refuses a copy of all-rights-reserved work and keeps share-alike share-alike', () => {
    const served = new Map([
      ['bob.ships@1.0.0', { title: 'Bob Ships', licence: 'CC-BY-SA-4.0', licence_id: 'CC-BY-SA-4.0', priced: false }],
      ['cy.closed@2.0.0', { title: 'Closed', licence: 'All rights reserved', licence_id: null, priced: false }]
    ]);
    const p = checkBuiltOn(list.list, served, { licence: 'CC-BY-4.0', priced: false });
    expect(p.join(' ')).toMatch(/share-alike/);
    expect(p.join(' ')).toMatch(/all rights reserved/);
    served.delete('cy.closed@2.0.0');
    expect(checkBuiltOn(list.list, served, { licence: 'CC-BY-SA-4.0', priced: false })).toEqual([]);
  });
  it('never lets non-commercial or paid work be sold or copied', () => {
    const l = readBuiltOn([{ pack: 'nc.p', version: '1.0.0' }, { pack: 'paid.p', version: '1.0.0' }]).list;
    const served = new Map([
      ['nc.p@1.0.0', { title: 'NC', licence: 'CC-BY-NC-4.0', licence_id: 'CC-BY-NC-4.0', priced: false }],
      ['paid.p@1.0.0', { title: 'Paid', licence: 'CC-BY-4.0', licence_id: 'CC-BY-4.0', priced: true }]
    ]);
    const p = checkBuiltOn(l, served, { licence: 'CC-BY-NC-4.0', priced: true });
    expect(p.length).toBe(2);
  });
});

describe('the goes list on a campaign (design 7, PH4)', () => {
  it('lets a marked-string campaign through with no mark left in any stays place', () => {
    const d = campaignBase();
    d.schema = 'sse.campaign-save/2';
    d.campaign = { id: 'cabcdefghij', universe: 'u:x', seed: 's' };
    d.seats = { roles: [{ name: 'MARK-seat', key: 'MARK-key' }] };
    d.workspace.undo = [{ note: 'MARK-undo' }];
    d.workspace.redo = [{ note: 'MARK-redo' }];
    d.workspace.unread = { v3: [{ id: 'MARK-unread' }] };
    d.workspace.something_new = 'MARK-unknown-workspace';
    d.agent_keys = { openai: 'MARK-secret' };
    d.export.record = { notes: 'MARK-gm-note' };
    d.export.record_head = 'MARK-head';
    const r = readV4(enc(d), 50e6);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const text = new TextDecoder().decode(r.bytes);
    expect(text).not.toMatch(/MARK/);
    expect(JSON.parse(text).workspace.undo).toEqual([]);
    if (r.item.kind === 'campaign') {
      expect(r.item.campaignId).toBe('cabcdefghij');
      expect(r.item.stripped).toEqual(expect.arrayContaining(['seats', 'agent_keys', 'workspace.unread', 'workspace.something_new', 'export.record']));
    }
  });
  it('keeps the GM notes only when the GM chose to publish them, and the asks the app sent', () => {
    const d = campaignBase();
    d.record_public = true;
    d.export.record = { notes: 'kept' };
    d.workspace.bookmarks = [{ id: 'b1' }];
    const { doc } = applyGoes(d, { gmNotes: true });
    expect((doc.export as any).record).toEqual({ notes: 'kept' });
    expect((doc.workspace as any).bookmarks).toEqual([{ id: 'b1' }]);
    expect(applyGoes(d, { gmNotes: false }).doc.export).not.toHaveProperty('record');
  });
  it('answers by the longest named path, and unnamed stays', () => {
    expect(answerFor(GOES, 'export.events')).toBe('goes');
    expect(answerFor(GOES, 'export.record')).toBe('asks');
    expect(answerFor(GOES, 'workspace.whatever')).toBe('stays');
    expect(answerFor(GOES, 'mystery')).toBe('stays');
  });
  it('treats a named path with named children as a container (SSE4 container rule)', () => {
    const t: GoesTable = { campaign: { box: 'goes', 'box.a': 'goes', whole: 'goes' } };
    expect(answerFor(t, 'box.a')).toBe('goes');
    expect(answerFor(t, 'box.later_secret')).toBe('stays');
    expect(answerFor(t, 'whole.anything')).toBe('goes');
    expect(answerFor(t, 'whole.deep.er')).toBe('goes');
    expect(answerFor(GOES, 'export.future_secret')).toBe('stays');
    expect(answerFor(GOES, 'workspace.unread')).toBe('stays');
    expect(answerFor(GOES, 'workspace.made')).toBe('goes');
  });
  it('reads the licence rules from the same table', () => {
    expect(GOES.licences?.length).toBeGreaterThan(0);
    expect(licenceIdOf('CC-BY-4.0')).toBe('CC-BY-4.0');
  });
});

describe('the contents index (PH3)', () => {
  it('lists every thing under a by-id key with its name, and figures for designs and parts', () => {
    const rows = contentsOf(yards());
    expect(rows).toEqual(expect.arrayContaining([
      { key: 'designs', thing_id: 'ada.rocinante', name: 'Rocinante', figures: { mass_t: 450, crew: 4 } },
      { key: 'designs', thing_id: 'ada.skiff', name: 'Skiff', figures: null },
      { key: 'palette', thing_id: 'ada.drive', name: 'Ion drive', figures: null }
    ]));
  });

  it('says nothing of what a pack keeps for the game master (D-122)', () => {
    const built = (...parts: string[]) => ({ build: { parts: parts.map((part) => ({ part })) } });
    const doc = yards('0.2.0', { provides: { other: {
      designs: [
        { id: 'ada.hidden', name: 'The thing in the hills', made: built('ada.shell', 'ada.drive') },
        { id: 'ada.base', name: 'Base', made: built('ada.drive') },
        { id: 'ada.both', name: 'Both', made: built('ada.drive') },
        { id: 'ada.loose', name: 'Loose', made: built('ada.drive') }
      ],
      palette: { parts: [{ id: 'ada.shell', name: 'Grown hull' }, { id: 'ada.drive', name: 'Ion drive' }, { id: 'ada.spare', name: 'Spare' }] },
      groups: [{ id: 'ada.colony', name: 'Colony', things: [
        { design: 'ada.hidden', name: 'the thing', gm_only: true }, { design: 'ada.base' }, { design: 'ada.both', gm_only: true }, { design: 'ada.both' }
      ] }],
      postcard_sets: [{ id: 'ada.cards', name: 'Cards', cards: [{ id: 'a' }, { id: 'b', bookmark: { gm_only: true } }] }]
    } } });
    const before = JSON.stringify(doc);
    const names = contentsOf(doc).map((r) => r.name);
    // The group itself is named (groups are listed by id since the key table of 30 Dec 2026, D-123); what it hides is not.
    expect(names.sort()).toEqual(['Base', 'Both', 'Cards', 'Colony', 'Ion drive', 'Loose', 'Spare']);
    const read = readV4(enc(doc), 1e6);
    expect(read.ok && read.item.kind === 'pack' && read.item.provides.designs).toBe(3);
    expect(JSON.stringify(doc)).toBe(before);
  });
});

// A 2 x 3 PNG and a minimal JPEG header, built by hand.
const png = (w: number, h: number) => {
  const b = new Uint8Array(33);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  new DataView(b.buffer).setUint32(16, w); new DataView(b.buffer).setUint32(20, h);
  return b;
};
const jpeg = (w: number, h: number) => new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xc0, 0, 11, 8, h >> 8, h & 255, w >> 8, w & 255, 3, 0, 0, 0, 0]);

describe('listing pictures, read from their own bytes (PH3)', () => {
  it('reads PNG and JPEG sizes and refuses a lie about the type or a picture too big', () => {
    expect(pictureInfo(png(2, 3))).toEqual({ mime: 'image/png', width: 2, height: 3 });
    expect(pictureInfo(jpeg(640, 480))).toEqual({ mime: 'image/jpeg', width: 640, height: 480 });
    expect(pictureInfo(new TextEncoder().encode('<svg onload=alert(1)>'))).toBeNull();
    expect(pictureProblems(png(2, 3), 'image/jpeg').problems.join()).toMatch(/says image\/jpeg/);
    expect(pictureProblems(png(4000, 300), 'image/png').problems.join()).toMatch(/at most 1200 wide/);
    expect(pictureProblems(png(800, 600), 'image/png').problems).toEqual([]);
  });
});

describe('the app routes (PH2)', () => {
  it('are the push, its release, listing actions and pairing; reads stay public', () => {
    expect(isAppApi('/api/v4/push')).toBe(true);
    expect(isAppApi('/api/v4/push/abc/release')).toBe(true);
    expect(isAppApi('/api/v4/listing/ada.yards/removal')).toBe(true);
    expect(isAppApi('/api/device/start')).toBe(true);
    expect(isAppApi('/api/v4/listing/ada.yards')).toBe(false);
    expect(isAppApi('/api/v4/ada.yards-1.0.0')).toBe(false);
  });
  it('answer only SSE4 own addresses and the configured extras, never *, never with credentials', () => {
    expect(isAppOrigin('https://v4.starsystemx.com')).toBe(true);
    expect(isAppOrigin('https://beta.starsystemx.com')).toBe(true);
    expect(isAppOrigin('https://evil.example')).toBe(false);
    expect(isAppOrigin('https://test.starsystemx.com', ['https://test.starsystemx.com/'])).toBe(true);
    expect(isAppOrigin(null)).toBe(false);
    const h = appCors('https://v4.starsystemx.com');
    expect(h['access-control-allow-origin']).toBe('https://v4.starsystemx.com');
    expect(h).not.toHaveProperty('access-control-allow-credentials');
  });
});

// ---- stagePush with a stand-in database and bucket ----

type Row = Record<string, any>;
function fakeEnv(tables: Record<string, Row[] | 'missing'>) {
  const inserted: Record<string, Row[]> = {};
  const sb = {
    from(table: string) {
      const filters: ((r: Row) => boolean)[] = [];
      let lim = Infinity;
      const res = () => {
        const t = tables[table];
        if (t === 'missing') return { data: null, error: { code: 'PGRST205', message: 'no table' } };
        return { data: (t ?? []).filter((r) => filters.every((f) => f(r))).slice(0, lim), error: null };
      };
      const q: any = {
        select: () => q, order: () => q,
        eq: (k: string, v: unknown) => { filters.push((r) => r[k] === v); return q; },
        in: (k: string, v: unknown[]) => { filters.push((r) => v.includes(r[k])); return q; },
        limit: (n: number) => { lim = n; return q; },
        maybeSingle: async () => { const r = res(); return r.error ? r : { data: (r.data as Row[])[0] ?? null, error: null }; },
        insert: async (row: Row) => { (inserted[table] ??= []).push(row); return { error: null }; },
        then: (ok: (v: unknown) => unknown, bad?: (e: unknown) => unknown) => Promise.resolve(res()).then(ok, bad)
      };
      return q;
    }
  } as never;
  const objects = new Map<string, Uint8Array>();
  const bucket = {
    head: async (k: string) => (objects.has(k) ? {} : null),
    put: async (k: string, v: Uint8Array) => { objects.set(k, v); },
    get: async (k: string) => (objects.has(k) ? { text: async () => new TextDecoder().decode(objects.get(k)) } : null)
  };
  const env = { HUB_BUNDLES: bucket, HUB_ASSETS: bucket } as never;
  return { sb, env, inserted, objects };
}

const ada = { id: 'ada', handle: 'ada', role: 'user' as const, state: 'active' as const };
const base = (files: { name: string; bytes: Uint8Array; fingerprint?: string | null }[], extra: Record<string, unknown> = {}) => ({
  files: files.map((f) => ({ fingerprint: null, ...f })), listing: {}, pictures: [], maxBytes: 50e6, attestationVersion: 1, siteUrl: 'https://explorers.test', ...extra
});
const empty = () => fakeEnv({ v4_pushes: [], v4_items: [], v4_listings: [], v4_pack_ids: [], v4_pack_versions: [] });

describe('stagePush checks the push as a whole (PH2)', () => {
  it('two files where the second is bad: nothing is staged and the first is not stored as a push', async () => {
    const { sb, env, inserted } = empty();
    const r = await stagePush(env, sb, ada, base([
      { name: 'yards.json', bytes: enc(yards()) },
      { name: 'broken.json', bytes: new TextEncoder().encode('{nope') }
    ]));
    expect(r.ok).toBe(false);
    expect(r.items[1].problems.join()).toMatch(/not readable JSON/);
    expect(inserted.v4_pushes).toBeUndefined();
  });

  it('stages a pack and a campaign that names it, linking the campaign to the pack in the same push', async () => {
    const { sb, env, inserted } = empty();
    const c = campaignBase();
    c.schema = 'sse.campaign-save/2';
    c.campaign = { id: 'cabcdefghij' };
    c.stack.added = [{ format: 'sse.pack.kept/1', id: 'ada.yards', version: '0.1.0', sha256: 'x', from: 'https://anywhere.example/evil' }];
    c.seats = { roles: [] };
    const png1 = png(800, 600);
    const r = await stagePush(env, sb, ada, base([
      { name: 'campaign.json', bytes: enc(c) },
      { name: 'yards.json', bytes: enc(yards()), fingerprint: 'ada.yards@0.1.0#' + 'A'.repeat(64) }
    ], {
      listing: { title: 'The Long Haul', licence: 'CC-BY-SA-4.0' },
      pictures: [{ bytes: png1, mime: 'image/png', cover: true }, { bytes: png(400, 300), mime: 'image/png', for: 'ada.rocinante' }]
    }));
    expect(r.problems).toEqual([]);
    expect(r.ok).toBe(true);
    const push = inserted.v4_pushes[0];
    expect(push.state).toBe('staged');
    const [camp, pack] = push.files;
    expect(camp.listing).toMatchObject({ kind: 'campaign', key: 'campaign:ada:cabcdefghij', title: 'The Long Haul', licence_id: 'CC-BY-SA-4.0' });
    expect(camp.preview).toMatchObject({ slug: 'the-long-haul-r1', revision: 1 });
    expect(pack.listing).toMatchObject({ kind: 'pack', key: 'ada.yards', slug: 'ada.yards' });
    expect(pack.row).toMatchObject({ slug: 'ada.yards-0.1.0', pack_fingerprint: 'ada.yards@0.1.0#' + 'a'.repeat(64), licence_id: 'CC-BY-4.0' });
    expect(pack.contents.length).toBe(3);
    // The stub now points here, never at the address the uploader's file held; seats never leave.
    const stored = JSON.parse(await (await (env as any).HUB_BUNDLES.get('v4/' + camp.row.sha256 + '.json')).text());
    expect(stored.stack.added[0].from).toBe('https://explorers.test/api/v4/ada.yards-0.1.0');
    expect(stored).not.toHaveProperty('seats');
    expect(stored.licence).toBe('CC-BY-SA-4.0');
    // The ship picture belongs to the pack's file, the cover to the campaign (the first file).
    expect(push.pictures).toEqual([
      expect.objectContaining({ file: 0, cover: true, width: 800 }),
      expect.objectContaining({ file: 1, thing_id: 'ada.rocinante', cover: false })
    ]);
    // Stored in the assets bucket the review page reads; neither is shown until a moderator looks (D-111).
    expect(r.ok && r.pictures.map((p) => p.state)).toEqual(['waiting', 'waiting']);
  });

  it('keeps what changed: the sheet\'s words for the first file, else the pack\'s own, and nothing when neither said (D-130)', async () => {
    const said = { ...yards(), about: { ...(yards() as Row).about, changes: 'Landing legs on every lander.' } };
    const row = async (doc: unknown, listing = {}) => {
      const e = empty();
      const r = await stagePush(e.env, e.sb, ada, base([{ name: 'y.json', bytes: enc(doc as never) }], { listing }));
      expect(r.problems).toEqual([]);
      return e.inserted.v4_pushes[0].files[0].row;
    };
    expect((await row(said)).what_changed).toBe('Landing legs on every lander.');
    expect((await row(said, { whatChanged: 'Legs, and a new hatch.' })).what_changed).toBe('Legs, and a new hatch.');
    expect(await row(yards())).not.toHaveProperty('what_changed');
  });

  it('a second push of the same campaign id is the next revision on the same listing', async () => {
    const { sb, env, inserted } = fakeEnv({
      v4_pushes: [], v4_pack_ids: [], v4_pack_versions: [],
      v4_listings: [{ id: 'L1', kind: 'campaign', key: 'campaign:ada:cabcdefghij', slug: 'long-haul', creator_id: 'ada' }],
      v4_items: [{ id: 'I1', listing_id: 'L1', revision: 1, slug: 'long-haul-r1' }]
    });
    const c = campaignBase();
    c.schema = 'sse.campaign-save/2';
    c.campaign = { id: 'cabcdefghij' };
    c.stack.added = c.stack.added.filter((e: Row) => e.format !== 'sse.pack.kept/1');
    const r = await stagePush(env, sb, ada, base([{ name: 'c.json', bytes: enc(c) }]));
    expect(r.ok).toBe(true);
    expect(inserted.v4_pushes[0].files[0].preview).toMatchObject({ listing: 'long-haul', revision: 2, slug: 'long-haul-r2' });
    expect(inserted.v4_pushes[0].files[0].listing.id).toBe('L1');
  });

  it('refuses a pack id that is someone else\'s listing, a fingerprint for another pack, and a licence off the list', async () => {
    const { sb, env } = fakeEnv({ v4_pushes: [], v4_items: [], v4_pack_ids: [{ pack_id: 'ada.yards', creator_id: 'eve' }], v4_pack_versions: [], v4_listings: [] });
    const r = await stagePush(env, sb, ada, base([{ name: 'y.json', bytes: enc(yards()) }]));
    expect(r.ok).toBe(false);
    expect(r.problems.join()).toMatch(/belongs to another explorer/);
    const e2 = empty();
    const r2 = await stagePush(e2.env, e2.sb, ada, base([{ name: 'y.json', bytes: enc(yards()), fingerprint: 'eve.other@1.0.0#' + 'a'.repeat(64) }]));
    expect(r2.problems.join()).toMatch(/fingerprint/);
    const e3 = empty();
    const r3 = await stagePush(e3.env, e3.sb, ada, base([{ name: 'y.json', bytes: enc(yards()) }], { listing: { licence: 'WTFPL' } }));
    expect(r3.problems.join()).toMatch(/not a licence on the list/);
  });

  it('refuses a picture whose bytes a moderator refused before, and shows a trusted maker\'s at once', async () => {
    const bannedPng = png(300, 200);
    const { createHash } = await import('node:crypto');
    const sha = createHash('sha256').update(bannedPng).digest('hex');
    const e = fakeEnv({ v4_pushes: [], v4_items: [], v4_listings: [], v4_pack_ids: [], v4_pack_versions: [], assets: [{ sha256: sha, review_state: 'banned' }] });
    const r = await stagePush(e.env, e.sb, ada, base([{ name: 'y.json', bytes: enc(yards()) }], { pictures: [{ bytes: bannedPng, mime: 'image/png' }] }));
    expect(r.ok).toBe(false);
    expect(r.problems.join()).toMatch(/refused those exact bytes/);
    const t = fakeEnv({ v4_pushes: [], v4_items: [], v4_listings: [], v4_pack_ids: [], v4_pack_versions: [], creators: [{ id: 'ada', trusted: true }] });
    const r2 = await stagePush(t.env, t.sb, ada, base([{ name: 'y.json', bytes: enc(yards()) }], { pictures: [{ bytes: png(300, 200), mime: 'image/png', auto: true, cover: true }] }));
    expect(r2.ok && r2.pictures).toEqual([expect.objectContaining({ state: 'shown', auto: true, cover: true })]);
  });

  it('says plainly when the database change has not run, before doing any work', async () => {
    const { sb, env, objects } = fakeEnv({ v4_pushes: 'missing' });
    const r = await stagePush(env, sb, ada, base([{ name: 'y.json', bytes: enc(yards()) }]));
    expect(r).toMatchObject({ ok: false, status: 503, code: 'not-ready' });
    expect(objects.size).toBe(0);
  });

  it('refuses more than eight files, and base64 that is not', async () => {
    const { sb, env } = empty();
    const nine = Array.from({ length: 9 }, (_, i) => ({ name: `${i}`, bytes: enc(yards(`0.${i}.0`)) }));
    expect(await stagePush(env, sb, ada, base(nine))).toMatchObject({ ok: false, code: 'too-many' });
    expect(fromBase64('!!!')).toBeNull();
    expect(fromBase64(btoa('hi'))).toEqual(new TextEncoder().encode('hi'));
  });
});

describe('the store card (D-111)', () => {
  it('picks a motif from what the listing holds and draws the same bytes for the same facts', async () => {
    const { motifOf, renderV4Card } = await import('../src/lib/cover/v4card');
    expect(motifOf('campaign', [], [])).toBe('campaign');
    expect(motifOf('pack', ['universe'], ['designs', 'palette'])).toBe('ships');
    expect(motifOf('pack', ['physics'], ['flows'])).toBe('physics');
    expect(motifOf('pack', ['game-system'], [])).toBe('rules');
    expect(motifOf('pack', ['presentation'], [])).toBe('looks');
    expect(motifOf('pack', ['universe'], ['places'])).toBe('stars');
    const facts = { title: 'Ada Yards', creator: 'Ada', line: '2 ships', label: 'explorers.test', motif: 'ships' as const, ships: [{ name: 'Rocinante', size: 450 }, { name: 'Skiff', size: null }], fan: false };
    const a = renderV4Card(facts), b = renderV4Card(facts);
    expect(Buffer.from(a).equals(Buffer.from(b))).toBe(true);
    expect(pictureInfo(a)).toEqual({ mime: 'image/png', width: 1200, height: 630 });
  });
});

describe('what a listing holds (D-113)', () => {
  it('keeps only known things with whole counts, and names them in plain words', () => {
    const h = cleanHolds({ planets: 8, moons: 214, stars: 1, wormholes: 3, people: 801.5, craft: -1, ships: '9', flight_logs: 1285 });
    expect(h).toEqual({ planets: 8, moons: 214, stars: 1, flight_logs: 1285 });
    expect(holdsLine(h)).toBe('1 star, 8 planets, 214 moons, 1,285 flight logs');
    expect(cleanHolds({ nothing: 1 })).toBeNull();
    expect(cleanHolds([1, 2])).toBeNull();
  });
  it("never shows a pack's plumbing: Sol today's old card line", () => {
    const old = { calendars: 1, crews: 1, credit: 6, memorials: 1, in_memory: 1, files: 8, contents: 1285 };
    const line = providesLine(old);
    expect(line).not.toMatch(/credit|memorial|in memory|file|contents/);
    expect(line).toBe('1 calendar, 1 crew');
    expect(whatItHolds({ kind: 'pack', provides: old, holds: { people: 801, stations: 16, craft: 13 } })).toBe('16 stations, 13 craft, 801 people');
    expect(whatItHolds({ kind: 'campaign', provides: { gm_notes: 1 } })).toBe('');
  });
  it("does not count a bundle's files map or contents map as things", () => {
    const c = containsOf({ other: { files: { a: 'a.json', b: 'b.json' }, contents: { 'a.json': {}, 'b.json': {} }, calendar: { id: 'g' } } });
    expect(c).toEqual({ calendars: 1 });
  });
});

describe('one picture system (D-113)', () => {
  const sol = {
    star: { name: 'Sun', kind: 'G2V' },
    bodies: [
      { name: 'Earth', kind: 'planet', a_au: 1, radius_km: 6371 },
      { name: 'Moon', kind: 'moon', a_au: 0.00257, parent: 'Earth' },
      { name: 'Jupiter', kind: 'planet', a_au: 5.2, radius_km: 69911 },
      { name: 'Main belt', kind: 'belt', a_au: 2.7 },
      { name: 'ISS', kind: 'station', a_au: 1, parent: 'Earth' },
      { name: 'Oddity', kind: 'wormhole', a_au: 40 },
      ...Array.from({ length: 300 }, (_, i) => ({ name: 'rock ' + i, kind: 'comet', a_au: 50 + i }))
    ]
  };
  it('cleans a sketch: 200 bodies at most, unknown kinds drawn as planets, moons on their planet', () => {
    const sk = cleanSketch(sol)!;
    expect(sk.bodies.length).toBe(200);
    expect(sk.bodies.find((b) => b.name === 'Oddity')!.kind).toBe('planet');
    const nodes = sketchNodes(sk);
    const earth = nodes.find((n) => n.name === 'Earth')!;
    expect(nodes.find((n) => n.name === 'Moon')!.parent_id).toBe(earth.node_id);
    expect(nodes.find((n) => n.name === 'ISS')!.role_hint).toBeNull();
    expect(systemLayout(nodes).centre).toBe('star');
    expect(sketchCounts(sk).constructs).toBe(1);
    expect(cleanSketch({ bodies: [] })).toBeNull();
    expect(cleanSketch('junk')).toBeNull();
  });
  it('draws a campaign diagram from its sketch, the same bytes for the same sketch, per screen', () => {
    const sk = cleanSketch(sol)!;
    const facts = { title: 'Kestrel Reach', creator: 'Frunk', label: 'explorers.starsystemx.com', url: 'https://explorers.starsystemx.com/l/k', kind: 'system' as const, systems: 1, ...sketchCounts(sk), nodes: sketchNodes(sk) };
    const a = renderCover(facts, { ...DEFAULT_COVER_OPTIONS, palette: 'green' });
    const b = renderCover(facts, { ...DEFAULT_COVER_OPTIONS, palette: 'green' });
    const c = renderCover(facts, { ...DEFAULT_COVER_OPTIONS, palette: 'amber' });
    expect(Buffer.from(a).equals(Buffer.from(b))).toBe(true);
    expect(Buffer.from(a).equals(Buffer.from(c))).toBe(false);
  });
  it("puts a photo on the green phosphor by luminance: white is the card's tint, black stays near black", () => {
    const m = screenMatrix('green').split(' ').map(Number);
    const apply = (c: number[]) => [0, 1, 2].map((row) => Math.round(255 * (m[row * 5] * c[0] / 255 + m[row * 5 + 1] * c[1] / 255 + m[row * 5 + 2] * c[2] / 255 + m[row * 5 + 4])));
    expect(apply([255, 255, 255])).toEqual(tinted([255, 255, 255], PALETTE.green));
    expect(Math.max(...apply([0, 0, 0]))).toBeLessThanOrEqual(12);
    expect(apply([0, 200, 0])[1]).toBeGreaterThan(apply([200, 0, 0])[1]);
    expect(screenStyle('green')).toBe('filter: url(#screen-green)');
    expect(screenStyle('night')).toBe('');
    expect(screenStyle('pink')).toBe('');
    expect(cleanScreen('amber')).toBe('amber');
    expect(cleanScreen('pink')).toBeNull();
    expect(cleanLook('vector')).toBe('vector');
    expect(cleanLook('diagram')).toBeNull();
  });
  it('counts what a campaign holds for its players too', () => {
    expect(holdsLine(cleanHolds({ planets: 3, chapters: 4, bookmarks: 1, postcards: 12 }))).toBe('3 planets, 4 chapters, 1 bookmark, 12 postcards');
  });
});

describe('one uploader (D-114)', () => {
  const te = (o: unknown) => new TextEncoder().encode(JSON.stringify(o));
  it('sends SSE4 files on by their own markers and leaves everything else to the V3 reader', () => {
    expect(looksLikeV4(te({ format: 'sse.pack/2', id: 'a.b', version: '1.0.0' }))).toBe(true);
    expect(looksLikeV4(te({ schema: 'sse.campaign-save/2', title: 'x' }))).toBe(true);
    expect(looksLikeV4(gzipSync(te({ anything: 1 })))).toBe(true);
    expect(looksLikeV4(te({ bundleFormat: 1, nodes: [] }))).toBe(false);
    expect(looksLikeV4(te({ title: 'mentions "format": "sse.pack/2" only in a string' }))).toBe(false);
    expect(looksLikeV4(new Uint8Array([0x50, 0x4b, 3, 4]))).toBe(false);
  });
  it('hides SSE4 from everyone but admins until the switch is on', () => {
    expect(v4Shown({ v4_shown: false }, null)).toBe(false);
    expect(v4Shown({ v4_shown: false }, { role: 'creator' })).toBe(false);
    expect(v4Shown({ v4_shown: false }, { role: 'admin' })).toBe(true);
    expect(v4Shown({ v4_shown: true }, null)).toBe(true);
  });
});
