// READING A STAR SYSTEM EXPLORER 4 FILE (D-98; SSE4 build plan X2, tags design 5.7 TG15).
//
// Two kinds of file, both one JSON document:
//   - a CAMPAIGN SAVE, `schema: "sse.campaign-save/1"` (SSE4 packages/ui-contract/src/campaign.ts)
//   - a PACK MANIFEST, `format: "sse.pack/1"` (SSE4 crates/sse-pack/src/lib.rs)
//
// PURE: bytes in, a verdict out. The checks are the ones SSE4 itself makes on open, mirrored (as the
// V3 contract is, docs/contract-with-sse.md), so that a file this site lists is a file SSE4 opens.
// The final word is still SSE4's: it validates the whole stack before accepting a pack.
//
// ============================================================================================
// A PACK IS NEVER REWRITTEN. SSE4 hashes the manifest itself (canonical CBOR, SHA-256), and the site
// serves exactly the bytes it was given, so the hash SSE4 works out after a download is the hash the
// author's copy has.
//
// A CAMPAIGN LOSES ITS GM RECORD BEFORE IT IS STORED. The kernel's export carries the GM-only record
// (notes, kept values, actors) as `record` and `record_head`; SSE4's own `publicExport` strips both
// before anything leaves the GM's machine, and so does this. The undo and redo stacks go too: they
// are one GM's editing history, not the campaign. The universe's state hash does not depend on any
// of the three, so the published campaign still opens at the hash it was saved with.
// ============================================================================================

import { holdsLine, THINGS } from './holds';
import { SUMMARY_MAX } from './covers';
import { Gunzip } from 'fflate';
import { aboutOf } from './packLabel';
import { toldProvides } from './hidden';
import contentsTable from './pack-contents.json';
import { applyGoes, packStays } from './goes';
import { licenceIdOf, readBuiltOn, type BuiltOn, type LicenceTerms } from './licence';

/** The campaign save tags this site reads. /2 (7 Dec 2026): free packs whole, assets, seats, app stamp. */
export const CAMPAIGN_SCHEMAS = ['sse.campaign-save/1', 'sse.campaign-save/2'] as const;
export const CAMPAIGN_SCHEMA = CAMPAIGN_SCHEMAS[0];
/** Events as SSE4 packs them in a file (ui-contract chronicle-pack.ts): base64 frames of id, length, body. */
export const PACKED_EVENTS = 'sse.events.packed/1';
/** Events kept only in the browser that made the save: never in a file, so never publishable. */
export const KEPT_EVENTS = 'sse.events.kept/1';
/** A pack named, not carried: id, version, SSE4's fingerprint, and where to fetch it (campaign-store.ts). */
export const KEPT_PACK_FORMAT = 'sse.pack.kept/1';
/** The pack contract version (SSE4 handover/design/SSE4-pack-contract.md, merged 9 Dec 2026). SSE4 refuses /1. */
export const PACK_FORMAT = 'sse.pack/2';
export const OLD_PACK_FORMATS = ['sse.pack/1'];
/** The top-level manifest fields the contract allows (SSE4 pack-check.ts MANIFEST_FIELDS); anything else is refused. */
export const MANIFEST_FIELDS = ['format', 'id', 'version', 'kind', 'requires', 'suggests', 'about', 'kernel_range', 'fictional', 'replaces',
  'provides', 'seed_namespace', 'licence', 'sources', 'fudges', 'reproduction'];

/** The manifest's own kinds (sse-pack `PackKind`, kebab case). */
export const PACK_KINDS = ['base-physics', 'physics', 'universe', 'game-system', 'presentation', 'suite'] as const;
export type PackKind = (typeof PACK_KINDS)[number] | 'tag-set';

/** The shelves a pack is listed on, in the order the page shows them. */
export const SHELVES: { id: string; title: string; blurb: string; kinds: PackKind[] }[] = [
  { id: 'universe', title: 'Universe packs', blurb: 'A setting\'s ships, bases, factions and the rules that place them on worlds that fit.', kinds: ['universe'] },
  { id: 'game-system', title: 'Game systems', blurb: 'Rules, dice and character sheets for running a game.', kinds: ['game-system'] },
  { id: 'physics', title: 'Physics', blurb: 'Editable, cited physics: new processes, or a different universe\'s laws.', kinds: ['base-physics', 'physics'] },
  { id: 'tag-set', title: 'Tag sets', blurb: 'Vocabulary: labels and the rules that read them off a world.', kinds: ['tag-set'] },
  { id: 'looks', title: 'Looks and tours', blurb: 'Player view themes, lenses and guided tours.', kinds: ['presentation', 'suite'] }
];

export interface PackSummary {
  kind: 'pack';
  title: string;
  summary: string | null;
  packId: string;
  version: string;
  kinds: PackKind[];
  fictional: boolean;
  licence: string;
  kernelRange: string;
  requires: { id: string; range: string }[];
  /** Counts for the listing, only the non-zero ones. */
  provides: Record<string, number>;
  /** Its licence terms (one known licence or an AND / OR expression of them), or null when not understood (then all rights reserved). */
  licenceId: LicenceTerms | null;
  /** What it was copied from (`about.built_on`), as written. */
  builtOn: BuiltOn[];
}

export interface CampaignSummary {
  kind: 'campaign';
  title: string;
  summary: string | null;
  root: string;
  stateHash: string;
  events: number;
  /** The packs it was made under, bottom to top; `whole` when the file carries the pack itself. */
  stack: { id: string; version: string; whole: boolean }[];
  /** The build and generator epoch that wrote it, when the file says (`made_by`, or the older `app`). */
  app: { build: string; epoch: string } | null;
  /** The save's own campaign id (`campaign.id`, /2): pushing the same id again is the next revision. */
  campaignId: string | null;
  /** The campaign's licence as written (top-level `licence`), and its id on the shared list. */
  licence: string | null;
  licenceId: LicenceTerms | null;
  /** What it was copied from (top-level `built_on`), as written. */
  builtOn: BuiltOn[];
  /** Sections the goes list took out (stays or unknown), for the preview. */
  stripped: string[];
  /** The GM chose to publish their notes with it (`record_public: true`, Alex 8 Dec): the record is kept. */
  gmNotes: boolean;
}

export type V4Read =
  | { ok: true; item: PackSummary | CampaignSummary; bytes: Uint8Array }
  | { ok: false; code: string; message: string; problems?: string[] };

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const str = (v: unknown, max = 200) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

/**
 * sse-pack's `valid_id` under `sse.pack/2`: two or more dot-separated parts of lower case, digits and
 * `-`. No underscore since the contract (9 Dec 2026); ids published before stay reserved and served.
 */
export function validPackId(id: string): boolean {
  const parts = id.split('.');
  return parts.length >= 2 && parts.every((p) => p.length > 0 && /^[a-z0-9-]+$/.test(p));
}

/** Semver 2.0, as the `semver` crate reads a version. */
export const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(-[0-9A-Za-z.-]+)?(\+[0-9A-Za-z.-]+)?$/;

/** Read a file offered as a V4 item. `maxBytes` is the upload gate's limit. */
/**
 * Whether a file is an SSE4 one, by SSE4's own markers alone (D-114): gzipped (only SSE4 sends
 * that), or JSON whose `format` is an SSE4 pack's or whose `schema` is a campaign save's. Anything
 * else is left to the V3 ingest, which says what it is. Reads only the first 4 KB of text, where
 * SSE4 writes those keys first; a gzipped file is not unpacked here.
 */
export function looksLikeV4(bytes: Uint8Array): boolean {
  if (isGzip(bytes)) return true;
  const head = new TextDecoder().decode(bytes.subarray(0, 4096));
  if (!/^\s*\{/.test(head)) return false;
  return /"format"\s*:\s*"sse\.pack(\.kept)?\/\d+"/.test(head) || /"schema"\s*:\s*"sse\.campaign-save\/\d+"/.test(head);
}

export function readV4(bytes: Uint8Array, maxBytes: number): V4Read {
  if (bytes.length === 0) return { ok: false, code: 'empty', message: 'That file is empty.' };
  if (bytes.length > maxBytes) {
    return { ok: false, code: 'too-big', message: `That file is ${Math.ceil(bytes.length / 1e6)} MB; the limit is ${Math.floor(maxBytes / 1e6)} MB.` };
  }
  // SSE4 downloads campaigns gzipped (6 Dec 2026, `.json.gz`). Unpacked here with a ceiling, so a
  // small file cannot unpack into something that fills the Worker's memory.
  if (isGzip(bytes)) {
    const unpacked = gunzipCapped(bytes, maxBytes);
    if (unpacked === 'damaged') return { ok: false, code: 'not-json', message: 'That file is gzipped but damaged: it does not unpack.' };
    if (unpacked === 'too-big') return { ok: false, code: 'too-big', message: `Unpacked, that file is over ${Math.floor(maxBytes / 1e6)} MB, the limit.` };
    bytes = unpacked;
  }
  let doc: unknown;
  try {
    doc = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch {
    return { ok: false, code: 'not-json', message: 'That is not a Star System Explorer 4 file: it is not readable JSON. V3 saves go through the ordinary upload.' };
  }
  if (!isObj(doc)) return { ok: false, code: 'not-v4', message: 'That is not a Star System Explorer 4 campaign or pack.' };
  if (doc.format === PACK_FORMAT) return readPack(doc, bytes);
  if (OLD_PACK_FORMATS.includes(doc.format as string)) {
    return { ok: false, code: 'old-pack', message: `That pack is in the older format (${String(doc.format)}), which SSE4 no longer opens. Open it in SSE4 or run it through scripts/pack.mjs to save it as ${PACK_FORMAT}, then upload that.` };
  }
  if ((CAMPAIGN_SCHEMAS as readonly unknown[]).includes(doc.schema)) return readCampaign(doc);
  if (typeof doc.schema === 'string' && doc.schema.startsWith('sse.campaign-save/')) {
    return { ok: false, code: 'newer', message: `That campaign was saved by a newer Star System Explorer 4 (${str(doc.schema, 40)}) than Explorers can read yet. Nothing was published.` };
  }
  if ('sseClip' in doc) return { ok: false, code: 'clip', message: 'That is a copied clip, not a file to publish. Save the campaign in SSE4 and upload the save.' };
  if ('bundleFormat' in doc || 'systems' in doc || 'nodes' in doc) {
    return { ok: false, code: 'v3', message: 'That looks like a V3 save. Use the ordinary upload for V3 maps.' };
  }
  return { ok: false, code: 'not-v4', message: 'That is not a Star System Explorer 4 campaign or pack.' };
}

function count(v: unknown): number {
  if (Array.isArray(v)) return v.length;
  if (isObj(v)) return Object.keys(v).length;
  return 0;
}

function readPack(d: Record<string, unknown>, bytes: Uint8Array): V4Read {
  const problems: string[] = [];
  const id = str(d.id);
  const version = str(d.version, 60);
  if (!validPackId(id)) problems.push(`its id ${JSON.stringify(id)} is not a pack id (two or more parts like "maker.name", lower case)`);
  if (!SEMVER.test(version)) problems.push(`its version ${JSON.stringify(version)} is not a version number like 1.0.0`);
  const kindsRaw = Array.isArray(d.kind) ? d.kind : [];
  const kinds = kindsRaw.filter((k): k is (typeof PACK_KINDS)[number] => (PACK_KINDS as readonly unknown[]).includes(k));
  if (kindsRaw.length === 0) problems.push('it says no kind (universe, game-system, physics...)');
  else if (kinds.length !== kindsRaw.length) problems.push(`it has a kind SSE4 does not know: ${kindsRaw.filter((k) => !kinds.includes(k as never)).join(', ')}`);
  // `kernel_range` is an optional label under /2, never checked (pack contract section 1).
  const kernelRange = str(d.kernel_range, 60);
  const unknown = Object.keys(d).filter((k) => !MANIFEST_FIELDS.includes(k));
  if (unknown.length) problems.push(`it has ${unknown.length === 1 ? 'a field' : 'fields'} the pack contract does not know: ${unknown.slice(0, 5).join(', ')}`);
  const licence = str(d.licence, 120);
  if (!licence) problems.push('it names no licence, so nobody can tell whether they may use it');
  const requires: { id: string; range: string }[] = [];
  if (d.requires !== undefined && !Array.isArray(d.requires)) problems.push('its requirements are not a list');
  for (const r of Array.isArray(d.requires) ? d.requires : []) {
    if (!isObj(r) || !validPackId(str(r.id)) || !str(r.range, 60)) { problems.push('a requirement is not an id and a version range'); break; }
    requires.push({ id: str(r.id), range: str(r.range, 60) });
  }
  if (d.provides !== undefined && !isObj(d.provides)) problems.push('what it provides is not readable');
  if (!problems.length) {
    const outside = outsideNamespace(d);
    if (outside.length) problems.push(`it names entries outside its own namespace (${id.split('.')[0]}.): ${outside.slice(0, 5).join(', ')}${outside.length > 5 ? ` and ${outside.length - 5} more` : ''}`);
  }
  const stays = packStays(d);
  if (stays.length) problems.push(`it carries ${stays.join(', ')}, which never leaves the app`);
  const aboutRaw = isObj(d.about) ? d.about : {};
  const builtOn = readBuiltOn(aboutRaw.built_on);
  problems.push(...builtOn.problems);
  if (problems.length) return { ok: false, code: 'bad-pack', message: 'That pack cannot be listed: ' + problems.join('; ') + '.', problems };

  const p = isObj(d.provides) ? d.provides : {};
  const other = isObj(p.other) ? p.other : {};
  const provides = containsOf(toldProvides(p));

  // A pack that carries tags and nothing that computes is a tag set, whatever kind it names.
  const onlyTags = !!provides.tag_groups && Object.keys(provides).every((k) => k === 'tag_groups' || k === 'rules' || k === 'vocabulary');
  const allKinds: PackKind[] = onlyTags && !kinds.includes('base-physics') ? [...kinds, 'tag-set'] : kinds;
  const dressing = isObj(other.dressing) ? other.dressing : {};

  // SP3: the one `about` block, read as SSE4 reads it (top level, then `other.about` with its older
  // `label` and `text`), so Sol today's title shows untyped (finding F3).
  const about = aboutOf(d);
  // Real data is a contains filter, not a shelf (Alex, 27 Nov 11:57 UTC): read from `downloaded_data`.
  if (about.downloaded_data.length) provides.real_data = about.downloaded_data.length;
  return {
    ok: true,
    bytes,
    item: {
      kind: 'pack',
      title: str(about.title ?? d.title, 120) || id,
      summary: str(about.summary ?? d.summary ?? dressing.about, SUMMARY_MAX) || null,
      packId: id, version, kinds: allKinds, fictional: d.fictional === true, licence, kernelRange, requires, provides,
      licenceId: licenceIdOf(licence), builtOn: builtOn.list
    }
  };
}

export const isGzip = (b: Uint8Array) => b.length > 2 && b[0] === 0x1f && b[1] === 0x8b;

/** Gunzip, stopping as soon as the output passes `max` bytes. */
export function gunzipCapped(b: Uint8Array, max: number): Uint8Array | 'too-big' | 'damaged' {
  const parts: Uint8Array[] = [];
  let total = 0;
  let over = false;
  try {
    const g = new Gunzip((chunk) => {
      total += chunk.length;
      if (total > max) { over = true; throw new Error('too big'); }
      parts.push(chunk);
    });
    g.push(b, true);
  } catch {
    return over ? 'too-big' : 'damaged';
  }
  if (over) return 'too-big';
  const out = new Uint8Array(total);
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

const ID_BYTES = 32;

/** How many frames a packed event list really holds, or null when its packing is damaged. */
export function packedCount(p: Record<string, unknown>): number | null {
  if (typeof p.base64 !== 'string' || !/^[A-Za-z0-9+/]*={0,2}$/.test(p.base64)) return null;
  let raw: string;
  try { raw = atob(p.base64); } catch { return null; }
  let n = 0;
  for (let at = 0; at < raw.length; n++) {
    if (at + ID_BYTES + 4 > raw.length) return null;
    const len = ((raw.charCodeAt(at + 32) << 24) >>> 0) + (raw.charCodeAt(at + 33) << 16) + (raw.charCodeAt(at + 34) << 8) + raw.charCodeAt(at + 35);
    at += ID_BYTES + 4 + len;
    if (at > raw.length) return null;
  }
  return n;
}

/** The number of events in an export's list: plain, or packed and checked. A reason in words if neither. */
function eventCount(events: unknown): number | string {
  if (Array.isArray(events)) return events.length;
  if (isObj(events) && events.format === PACKED_EVENTS) {
    const n = packedCount(events);
    if (n === null) return 'its packed events are damaged';
    if (n !== events.count) return `its packed events hold ${n}, not the ${String(events.count)} they say`;
    return n;
  }
  if (isObj(events) && events.format === KEPT_EVENTS) {
    return 'it is the copy SSE4 keeps inside one browser, which holds no events: use "Download" in SSE4 and upload that file';
  }
  return 'it holds no chronicle export';
}

function readCampaign(d: Record<string, unknown>): V4Read {
  const problems: string[] = [];
  const ex = d.export;
  const root = str(d.root, 120);
  let events = 0;
  if (!isObj(ex)) problems.push('it holds no chronicle export');
  else {
    const n = eventCount(ex.events);
    if (typeof n === 'string') problems.push(n);
    else events = n;
    if (ex.root !== d.root) problems.push('its chronicle belongs to another universe than it says');
  }
  if (!/^u:/.test(root)) problems.push('it names no universe');
  if (typeof d.state_hash !== 'string' || !d.state_hash) problems.push('its state hash is missing');
  if (!isObj(d.workspace)) problems.push('its workspace is missing');
  if (d.stack !== undefined && (!isObj(d.stack) || !Array.isArray(d.stack.added))) problems.push('its pack stack is not readable');
  if (d.assets !== undefined && (!isObj(d.assets) || !Array.isArray(d.assets.items))) problems.push('its pictures are not readable');

  const stackDoc = isObj(d.stack) ? d.stack : { added: [], campaign: null };
  const stack: CampaignSummary['stack'] = [];
  for (const m of [...((stackDoc.added as unknown[]) ?? []), stackDoc.campaign]) {
    if (m === null || m === undefined) continue;
    const id = isObj(m) ? str(m.id) : '';
    const version = isObj(m) ? str(m.version, 60) : '';
    if (!isObj(m) || !validPackId(id) || !SEMVER.test(version)) { problems.push('a pack in its stack has no readable id and version'); continue; }
    if (m.format === KEPT_PACK_FORMAT) {
      if (m === stackDoc.campaign) { problems.push('its own physics pack is not in the file'); continue; }
      stack.push({ id, version, whole: false });
    } else if (m.format === PACK_FORMAT) stack.push({ id, version, whole: true });
    else problems.push(`the pack ${id} in its stack is neither carried nor named`);
  }
  const builtOn = readBuiltOn(d.built_on);
  problems.push(...builtOn.problems);
  const campaignId = isObj(d.campaign) ? str(d.campaign.id, 80) : '';
  if (isObj(d.campaign) && !/^[A-Za-z0-9_-]{4,80}$/.test(campaignId)) problems.push('its campaign id is not readable');
  if (problems.length) return { ok: false, code: 'bad-campaign', message: 'That campaign save cannot be listed: ' + problems.join('; ') + '.', problems };

  // WHAT NEVER LEAVES THE GM is the goes list's (goes.ts, push-goes.json): the undo history, the seat
  // plan (it holds seat keys), things made in other campaigns, and anything the list does not name.
  // The campaign record (GM notes, kept values, actors) goes too, unless the GM chose to publish it:
  // `record_public: true` (GM notes by choice, Alex 8 Dec 2026). Only the literal `true` counts. A
  // logo with no credit is taken out of the pictures. The state hash depends on none of these.
  const gmNotes = d.record_public === true;
  const { doc: cleaned, stripped } = applyGoes(d, { gmNotes });
  if (isObj(cleaned.assets) && Array.isArray(cleaned.assets.items)) {
    const items = (cleaned.assets.items as unknown[]).filter((a) => !(isObj(a) && a.kind === 'logo' && !a.credit));
    cleaned.assets = { ...cleaned.assets, items };
  }

  const stamp = isObj(d.made_by) ? d.made_by : isObj(d.app) ? d.app : null;
  const app = stamp && (typeof stamp.build === 'string' || typeof stamp.epoch === 'string' || typeof stamp.epoch === 'number')
    ? { build: str(stamp.build, 80), epoch: str(String(stamp.epoch ?? ''), 40) } : null;
  const licence = str(d.licence, 120) || null;

  return {
    ok: true,
    bytes: new TextEncoder().encode(JSON.stringify(cleaned)),
    item: {
      kind: 'campaign',
      title: str(d.title, 120) || 'Untitled campaign',
      summary: null,
      root, stateHash: d.state_hash as string, events, stack, app, gmNotes,
      campaignId: campaignId || null, licence, licenceId: licenceIdOf(licence), builtOn: builtOn.list, stripped
    }
  };
}

/** The shelf a pack sits on: the first shelf one of its kinds belongs to. */
export function shelfOf(kinds: readonly string[]): string {
  for (const s of SHELVES) if (s.kinds.some((k) => kinds.includes(k))) return s.id;
  return 'physics';
}

// ============================================================================================
// WHAT A PACK CONTAINS (example-packs note, question 6, accepted 23 Nov). The small things -
// calendars, unit schemes, ship styles, role programs, overlays, sensor recipes - get no shelf of
// their own; they ride inside other packs, and every shelf filters on them instead. So the list is
// read from the manifest itself, every key of `provides` and `provides.other`, and a key the site
// has never heard of still shows (under its own name): a new kind of content is findable the day a
// pack carries it, with no change here.
//
// Stored as `{slug: count}` in `v4_items.provides`. Slugs are lower case and underscores, so the
// database can filter on them directly (`provides->slug`).
// ============================================================================================

/** Slug -> [one, many]. Order here is the order a listing shows them. */
export const CONTAINS: Record<string, [string, string]> = {
  templates: ['template', 'templates'],
  dressing_rules: ['dressing rule', 'dressing rules'],
  ship_styles: ['ship style', 'ship styles'],
  ship_designs: ['ship design', 'ship designs'],
  programs: ['role program', 'role programs'],
  calendars: ['calendar', 'calendars'],
  unit_schemes: ['unit scheme', 'unit schemes'],
  name_schemes: ['name scheme', 'name schemes'],
  overlays: ['overlay', 'overlays'],
  sensors: ['sensor recipe', 'sensor recipes'],
  view_styles: ['view style', 'view styles'],
  lenses: ['lens', 'lenses'],
  themes: ['theme', 'themes'],
  tours: ['tour', 'tours'],
  tag_groups: ['tag group', 'tag groups'],
  vocabulary: ['vocabulary', 'vocabularies'],
  class_atlas: ['class atlas', 'class atlases'],
  rules: ['rule', 'rules'],
  sifters: ['sifter', 'sifters'],
  triggers: ['trigger', 'triggers'],
  intents: ['intent', 'intents'],
  code_sheets: ['code sheet', 'code sheets'],
  record: ['campaign record', 'campaign records'],
  flows: ['flow', 'flows'],
  quantity_kinds: ['quantity kind', 'quantity kinds'],
  boxes: ['box', 'boxes'],
  observe: ['observation recipe', 'observation recipes'],
  gas_mixes: ['gas mix', 'gas mixes'],
  habitat_rules: ['habitat rule', 'habitat rules'],
  surface: ['surface model', 'surface models'],
  climate: ['climate model', 'climate models'],
  cosmology: ['cosmology', 'cosmologies'],
  light: ['light model', 'light models'],
  nav: ['navigation model', 'navigation models'],
  placement: ['placement model', 'placement models'],
  patch_model: ['patch model', 'patch models'],
  time: ['time model', 'time models'],
  sol: ['Solar System model', 'Solar System models'],
  weather: ['weather model', 'weather models'],
  life: ['life model', 'life models'],
  reference: ['reference paper', 'reference papers'],
  // Sol today's (27 Nov 2026): it was listed as "6 credit, 1 crews".
  crews: ['crew', 'crews'],
  credit: ['credit', 'credits'],
  memorials: ['memorial', 'memorials'],
  in_memory: ['in memory list', 'in memory lists'],
  files: ['file', 'files'],
  contents: ['contents list', 'contents lists'],
  // SP3: catalogues a pack's values come from (`about.downloaded_data`); never sold.
  real_data: ['real data source', 'real data sources'],
  // A campaign published with its GM's notes (`record_public`): said on the listing, so a player knows.
  gm_notes: ['set of GM notes', 'sets of GM notes']
};

/** A slug nobody has named yet, in words: "-s" added or taken off, so the count still reads right. */
function guessWords(slug: string): [string, string] {
  const w = slug.replace(/_/g, ' ');
  if (/ss$/.test(w)) return [w, w + 'es'];
  if (/s$/.test(w)) return [w.slice(0, -1), w];
  return [w, w + 's'];
}

/** A manifest key's slug: the known synonyms folded together, weather_* and life_* as one each. */
export function containsSlug(key: string): string | null {
  const k = key.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
  if (!k || k === 'about') return null;
  if (k.startsWith('weather')) return 'weather';
  if (k.startsWith('life_')) return 'life';
  const SAME: Record<string, string> = {
    dressing: 'dressing_rules', tags: 'tag_groups', calendar: 'calendars', units: 'unit_schemes',
    names: 'name_schemes', schemes: 'name_schemes', naming: 'name_schemes', ship_design: 'ship_designs',
    ship_style: 'ship_styles', views: 'view_styles', view_style: 'view_styles', classes: 'class_atlas',
    axes: 'class_atlas', skins: 'themes', overlay: 'overlays', sensor: 'sensors', tour: 'tours'
  };
  return SAME[k] ?? k;
}

/**
 * Things a pack carries one of however it is written: a class atlas is one atlas whether it lists
 * ten classes or a hundred, a calendar is one calendar, a sensor block is one set of recipes.
 */
const ONE_EACH = new Set(['class_atlas', 'calendars', 'sensors', 'vocabulary', 'record', 'surface', 'sol', 'time',
  'climate', 'cosmology', 'patch_model', 'nav', 'placement', 'light', 'weather', 'life']);

/** One manifest value's count: a list's length, the list inside a block of the same name, else 1. */
function amount(key: string, slug: string, v: unknown): number {
  if (v === undefined || v === null || v === false) return 0;
  if (ONE_EACH.has(slug)) return (Array.isArray(v) ? v.length : isObj(v) ? Object.keys(v).length : 1) > 0 ? 1 : 0;
  if (Array.isArray(v)) return v.length;
  if (isObj(v)) {
    for (const inner of [key, 'rules', 'groups', 'items', 'entries']) if (Array.isArray(v[inner])) return (v[inner] as unknown[]).length;
    return Object.keys(v).length;
  }
  return 1;
}

/** Everything a pack's `provides` holds, as `{slug: count}`, only the non-zero ones. */
export function containsOf(provides: Record<string, unknown>): Record<string, number> {
  const out: Record<string, number> = {};
  const add = (key: string, v: unknown) => {
    const slug = containsSlug(key);
    if (!slug || slug === 'contents' || slug === 'files') return;
    const n = amount(key, slug, v);
    if (n > 0) out[slug] = ONE_EACH.has(slug) ? 1 : (out[slug] ?? 0) + n;
  };
  for (const [k, v] of Object.entries(provides)) if (k !== 'other') add(k, v);
  if (isObj(provides.other)) for (const [k, v] of Object.entries(provides.other)) add(k, v);
  return out;
}

/** A slug in words, plural: "ship styles". Unknown slugs read as themselves. */
export const containsLabel = (slug: string) => (CONTAINS[slug] ?? THINGS[slug] ?? guessWords(slug))[1];

/**
 * Slugs that are a pack's plumbing, not what it holds (Alex 9 Dec 2026, D-113): how the pack is put
 * together (files, the bundle's contents map), who it credits (shown on its own), and the In memory
 * lists, which are respectful history and never content to advertise. Kept in `provides` for older
 * rows; never shown in a "holds" line or offered as a shelf filter.
 */
export const PLUMBING = new Set(['contents', 'files', 'credit', 'credits', 'notice', 'sources', 'memorials', 'in_memory', 'gm_notes', 'real_data']);

/** "3 templates, 1 dressing rule", in CONTAINS order, then anything else alphabetically; plumbing left out. */
export function providesLine(provides: Record<string, number>, max = Infinity): string {
  const order = Object.keys(CONTAINS);
  const rank = (k: string) => (order.includes(k) ? order.indexOf(k) : order.length);
  return Object.entries(provides ?? {})
    .filter(([k, n]) => !PLUMBING.has(k) && n > 0)
    .sort(([a], [b]) => rank(a) - rank(b) || a.localeCompare(b))
    .slice(0, max)
    .map(([k, n]) => `${n} ${(CONTAINS[k] ?? guessWords(k))[n === 1 ? 0 : 1]}`)
    .join(', ');
}

/**
 * The card's "what's inside" line (D-113): what SSE4 counted (`holds`) when it sent one, else, for a
 * pack, the store's own count of its manifest with the plumbing left out. A campaign with no `holds`
 * gets '' and its card says how many events it has instead.
 */
export function whatItHolds(it: { kind: string; holds?: Record<string, number> | null; provides?: Record<string, number> | null }, max = 6): string {
  const h = holdsLine(it.holds, max);
  if (h) return h;
  return it.kind === 'pack' ? providesLine(it.provides ?? {}, max) : '';
}

/** A `contains` filter value from a query string: a known-shaped slug or nothing. */
export const cleanContains = (raw: string | null) => (raw && /^[a-z0-9_]{1,40}$/.test(raw) ? raw : null);

// ============================================================================================
// ENTRY NAMESPACES (pack contract section 2): a copy of SSE4's `outsideNamespace` and `things`
// (packages/ui-contract/src/pack-layering.ts), reading the same key table. An official `sse.*` pack
// may name its entries bare; any other pack names each new thing under a by-id key with its maker
// segment (`acme.ion` in `acme.drives`). A thing named in `replaces` is someone else's, on purpose.
// ============================================================================================

const byIdKeys = new Set((contentsTable as { keys: { key: string; rule: string }[] }).keys.filter((k) => k.rule === 'by_id').map((k) => k.key));
const looksLikeId = (k: string) => k.includes('.') || k.includes('-');
const sortedKeys = (m: Record<string, unknown>) => Object.keys(m).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

/** The (path, id) of every thing a family value defines; the same shapes as SSE4 and the kernel. */
export function thingsOf(family: string, v: unknown): [string, string][] {
  const shaped = (path: string, x: unknown): [string, string][] | null => {
    if (Array.isArray(x) && x.length && x.every((e) => isObj(e) && typeof e.id === 'string')) return x.map((e) => [path, (e as { id: string }).id]);
    if (isObj(x)) {
      const ks = sortedKeys(x);
      if (ks.length && ks.every((k) => isObj(x[k]) && looksLikeId(k))) return ks.map((k) => [path, k]);
    }
    return null;
  };
  const top = shaped(family, v);
  if (top) return top;
  const out: [string, string][] = [];
  if (isObj(v)) for (const k of sortedKeys(v)) out.push(...(shaped(`${family}/${k}`, v[k]) ?? []));
  return out;
}

/** Entries a pack names outside its own namespace, as `family/id`; empty for an `sse.*` pack. */
export function outsideNamespace(d: Record<string, unknown>): string[] {
  const id = typeof d.id === 'string' ? d.id : '';
  if (id.startsWith('sse.')) return [];
  const prefix = `${id.split('.')[0]}.`;
  const replaced = new Set((Array.isArray(d.replaces) ? d.replaces : []).map((r) => (isObj(r) ? r.flow : null)));
  const provides = isObj(d.provides) ? d.provides : {};
  const other = isObj(provides.other) ? provides.other : {};
  const out: string[] = [];
  for (const key of sortedKeys(other)) {
    if (!byIdKeys.has(key)) continue;
    for (const [path, thing] of thingsOf(key, other[key])) {
      const at = `${path}/${thing}`;
      if (!thing.startsWith(prefix) && !replaced.has(at)) out.push(at);
    }
  }
  return out;
}
