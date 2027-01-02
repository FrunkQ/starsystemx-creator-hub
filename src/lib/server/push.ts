// THE PUSH FROM THE APP: STAGE, THEN RELEASE (SSE4 push to the store design sections 10 and 12, PH2 to
// PH5; D-110). Shapes agreed with the app thread: project file sse4/push/store-push-api.md.
//
// STAGE (`stagePush`): up to eight files checked together in need order, as the single authority. Each
// is read as the web upload reads it (readV4: packs never rewritten, campaigns through the goes list),
// pack ids and versions checked against the reservations (0046), campaign packs linked to what is
// served or to packs in the same push, licences and the built-on list checked, the contents index
// worked out, listing pictures checked from their own bytes. The bytes are stored by hash and one
// `v4_pushes` row holds the rows they would become. Nothing is public and nothing is reserved.
//
// RELEASE (`releasePush`): the database function v4_release_push (0048) makes every file public in
// one transaction, or none. The 0046 trigger still runs on every insert, so a race lost between
// stage and release aborts the whole push rather than half of it. One push counts once against the
// daily allowance.
import type { Db, V4ItemRow } from './database.types';
import type { HubEnv } from './db';
import type { Viewer } from './auth';
import { readV4, type PackSummary, type CampaignSummary } from '$lib/v4/read';
import { contentsOf, type ContentRow } from '$lib/v4/contents';
import { licenceIdOf, licenceProblem, checkBuiltOn, flatBuiltOn, DEFAULT_LICENCE, LICENCE_IDS, type LicenceTerms, type ServedSource } from '$lib/v4/licence';
import { pictureProblems, MAX_PICTURES } from '$lib/v4/picture';
import { aboutOf } from '$lib/v4/packLabel';
import { cleanHolds } from '$lib/v4/holds';
import { cleanSketch } from '$lib/v4/sketch';
import { cleanLook, cleanScreen } from '$lib/v4/screens';
import { cleanSetting } from '$lib/fanWork';
import { sha256Hex } from '$lib/bundle/hash';
import * as audit from './audit';
import * as ledger from './ledger';
import { storePicture, isTrusted, stateOf, ensureCard, ensurePostcards, type PictureState } from './pictures';
import {
  v4Key, packSlug, packRefusal, cleanFingerprint, linkCampaignPacks, packRow, campaignRow, isServed, ID_TAKEN, NO_TABLE,
  TITLE_MAX, SUMMARY_MAX, type Base
} from './v4';

export const MAX_PUSH_FILES = 8;
export const MAX_PUSH_BYTES = 64 * 1024 * 1024;
export const PUSH_DAYS = 7;

/** `holds`: what the file holds as SSE4 counted it, `{thing: count}` (holds.ts, D-113). */
export interface PushFileIn { name: string; bytes: Uint8Array; fingerprint: string | null; holds?: unknown; sketch?: unknown }
/** The most of a "what changed" line that is kept, in characters. */
const CHANGED_MAX = 300;

export interface PushListingIn { title?: unknown; summary?: unknown; licence?: unknown; fanSetting?: unknown; whatChanged?: unknown; screen?: unknown }
export interface PushPictureIn { bytes: Uint8Array; mime: unknown; for?: unknown; caption?: unknown; cover?: unknown; file?: unknown; auto?: unknown; look?: unknown; screen?: unknown }

/** What the app shows for each file: the page as it will appear. */
export interface PushItem {
  name: string; kind: 'pack' | 'campaign' | null; slug: string | null; listing: string | null; title: string | null;
  packId?: string; version?: string; revision?: number; licence?: string | null; problems: string[]; warnings: string[];
}
export interface PushState { id: string; expiresAt: string; state: string }
/** Each picture of a push, as the app shows it: shown at once, or waiting for a moderator (D-111). */
export interface PushPictureOut { sha256: string; file: number; for: string | null; cover: boolean; auto: boolean; state: PictureState }
export type StageResult =
  | { ok: true; push: PushState; items: PushItem[]; pictures: PushPictureOut[]; problems: [] }
  | { ok: false; status: number; code: string; message: string; push: null; items: PushItem[]; problems: string[] };

/** One staged file, as kept in v4_pushes.files and read by v4_release_push. */
interface StagedFile {
  name: string;
  listing: { id: string; kind: 'pack' | 'campaign'; key: string; slug: string; title: string; summary: string | null; licence_id: string | null; fan_setting: string | null; built_on: unknown[] };
  row: V4ItemRow & { pack_fingerprint?: string | null; licence_id: string | null; built_on: unknown[] };
  contents: ContentRow[];
  preview: PushItem;
}

const clean = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');

/** Base64 to bytes; null when it is not base64. */
export function fromBase64(s: unknown): Uint8Array | null {
  if (typeof s !== 'string') return null;
  try {
    const bin = atob(s.replace(/\s+/g, ''));
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

/** A page address no listing or item uses yet, from a title. */
async function freeListingSlug(sb: Db, title: string): Promise<string> {
  const base = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'campaign';
  for (let i = 0; i < 20; i++) {
    const slug = i === 0 ? base : `${base}-${i + 1}`;
    const [{ data: l }, { data: it }] = await Promise.all([
      sb.from('v4_listings').select('id').eq('slug', slug).maybeSingle(),
      sb.from('v4_items').select('id').in('slug', [slug, `${slug}-r1`]).limit(1)
    ]);
    if (!l && !(it ?? []).length) return slug;
  }
  return `${base}-${crypto.randomUUID().slice(0, 8)}`;
}

/** Packs that need packs in the same push come after them; campaigns last. Stable otherwise. */
function needOrder<T extends { item: PackSummary | CampaignSummary | null }>(list: T[]): T[] {
  const packs = list.filter((x) => x.item?.kind === 'pack');
  const rest = list.filter((x) => x.item?.kind !== 'pack');
  const out: T[] = [];
  const placed = new Set<string>();
  let guard = packs.length + 1;
  while (packs.length && guard-- > 0) {
    for (let i = 0; i < packs.length; i++) {
      const p = packs[i].item as PackSummary;
      if (p.requires.every((r) => placed.has(r.id) || !packs.some((q) => (q.item as PackSummary).packId === r.id))) {
        out.push(packs[i]); placed.add(p.packId); packs.splice(i, 1); i--;
      }
    }
  }
  return [...out, ...packs, ...rest];
}

export async function stagePush(
  env: HubEnv, sb: Db, viewer: Viewer,
  input: { files: PushFileIn[]; listing: PushListingIn; pictures: PushPictureIn[]; maxBytes: number; attestationVersion: number; siteUrl: string }
): Promise<StageResult> {
  const fail = (status: number, code: string, message: string, items: PushItem[] = [], problems: string[] = []): StageResult =>
    ({ ok: false, status, code, message, push: null, items, problems: problems.length ? problems : [message] });

  if (!input.files.length) return fail(400, 'no-file', 'A push needs at least one file.');
  if (input.files.length > MAX_PUSH_FILES) return fail(400, 'too-many', `A push holds up to ${MAX_PUSH_FILES} files; this one has ${input.files.length}.`);
  const total = input.files.reduce((n, f) => n + f.bytes.length, 0);
  if (total > MAX_PUSH_BYTES) return fail(400, 'too-big', `The files come to ${Math.ceil(total / 1e6)} MB; one push holds up to ${MAX_PUSH_BYTES / (1024 * 1024)} MB.`);
  if (input.pictures.length > MAX_PICTURES) return fail(400, 'too-many-pictures', `A listing has one cover and up to ${MAX_PICTURES - 1} more pictures; this push sends ${input.pictures.length}.`);

  // Before 0048 there is nowhere to stage: say so before any work.
  const probe = await sb.from('v4_pushes').select('id').limit(1);
  if (probe.error && (NO_TABLE.has(probe.error.code ?? '') || probe.error.code === 'PGRST204')) {
    return fail(503, 'not-ready', 'Publishing from the app needs a database change the owner has not run yet. Save the file in the app and upload it on the Explorers upload page instead.');
  }

  // READ every file first, in the order sent: the first is the one the listing fields are for.
  const read = input.files.map((f, index) => {
    const r = readV4(f.bytes, input.maxBytes);
    return { f, index, r, item: r.ok ? r.item : null };
  });
  const items: PushItem[] = read.map(({ f, r, item }) => ({
    name: clean(f.name, 120) || 'file', kind: item?.kind ?? null, slug: null, listing: null, title: item?.title ?? null,
    ...(item?.kind === 'pack' ? { packId: item.packId, version: item.version, licence: item.licence } : {}),
    problems: r.ok ? [] : [r.message], warnings: []
  }));

  const listingIn = {
    title: clean(input.listing.title, TITLE_MAX), summary: clean(input.listing.summary, SUMMARY_MAX),
    licence: clean(input.listing.licence, 60), fan: cleanSetting(input.listing.fanSetting), whatChanged: clean(input.listing.whatChanged, CHANGED_MAX),
    // The screen the store's card is drawn on (D-113): night, amber, mono or green; left out keeps the card's.
    screen: cleanScreen(input.listing.screen)
  };
  let campaignLicence: LicenceTerms | null = null;
  if (listingIn.licence) {
    campaignLicence = licenceIdOf(listingIn.licence);
    if (!campaignLicence || !(LICENCE_IDS as readonly string[]).includes(listingIn.licence)) {
      items[0].problems.push(`"${listingIn.licence}" is not a licence on the list (${LICENCE_IDS.join(', ')})`);
    }
  }

  // Two files for one pack version in the same push cannot both be published.
  const seenVersions = new Set<string>();
  for (const x of read) {
    if (x.item?.kind !== 'pack') continue;
    const k = `${x.item.packId}@${x.item.version}`;
    if (seenVersions.has(k)) items[x.index].problems.push(`${x.item.packId} ${x.item.version} is in this push twice`);
    seenVersions.add(k);
  }

  const staged: StagedFile[] = new Array(read.length);
  const stagedPacks = new Map<string, string>();
  const now = new Date().toISOString();
  const allContents: ContentRow[][] = new Array(read.length).fill([]);

  for (const x of needOrder(read)) {
    const out = items[x.index];
    if (!x.r.ok || !x.item || out.problems.length) continue;
    const first = x.index === 0;
    let bytes = x.r.bytes;
    const item = x.item;
    const rowId = crypto.randomUUID();
    const base: Base = {
      id: rowId, creator_id: viewer.id, title: (first && listingIn.title) || item.title,
      summary: (first && listingIn.summary) || item.summary, sha256: '', byte_size: 0, fan_setting: null, state: 'public',
      attestation_text_version: input.attestationVersion, attested_at: now, created_at: now, updated_at: now
    };
    let fingerprint: string | null = null;
    // What changed (D-130): the sheet's words for the file pushed first, else the pack's own (`about.changes`).
    let changed = first ? listingIn.whatChanged : null;
    const holds = cleanHolds(x.f.holds);
    const sketch = item.kind === 'campaign' ? cleanSketch(x.f.sketch) : null;
    let licenceId: LicenceTerms | null;
    let listing: StagedFile['listing'];
    let contents: ContentRow[] = [];

    if (item.kind === 'pack') {
      const refusal = await packRefusal(sb, viewer, item.packId, item.version);
      if (refusal) { out.problems.push(refusal.message); continue; }
      if (x.f.fingerprint) {
        fingerprint = cleanFingerprint(x.f.fingerprint, item.packId, item.version);
        if (!fingerprint) { out.problems.push(`its fingerprint is not this pack's ("${item.packId}@${item.version}#" and 64 hex digits)`); continue; }
      }
      licenceId = item.licenceId;
      if (!licenceId) out.warnings.push(`its licence "${item.licence}" is not understood (${licenceProblem(item.licence)}), so it is treated as all rights reserved`);
      if (first && campaignLicence && campaignLicence !== licenceId) {
        out.problems.push(`the pack itself says its licence is "${item.licence}"; a published file is never rewritten, so change the licence in the app and push again`);
        continue;
      }
      const doc = JSON.parse(new TextDecoder().decode(bytes)) as Record<string, unknown>;
      contents = contentsOf(doc);
      const about = aboutOf(doc);
      base.fan_setting = (first && listingIn.fan) || cleanSetting(about.fan_setting);
      changed = changed || clean(about.changes, CHANGED_MAX) || null;
      for (const r of item.requires) {
        if (r.id.startsWith('sse.') || read.some((y) => y.item?.kind === 'pack' && y.item.packId === r.id)) continue;
        const { data } = await sb.from('v4_items').select('id').eq('kind', 'pack').eq('pack_id', r.id).limit(1);
        if (!(data ?? []).length) out.warnings.push(`it needs ${r.id} ${r.range}, which is not on Explorers`);
      }
      const { data: existing } = await sb.from('v4_listings').select('id, slug, creator_id').eq('kind', 'pack').eq('key', item.packId).maybeSingle();
      if (existing && existing.creator_id !== viewer.id) { out.problems.push(ID_TAKEN(item.packId)); continue; }
      out.slug = packSlug(item.packId, item.version);
      out.listing = existing?.slug ?? item.packId;
      listing = { id: existing?.id ?? crypto.randomUUID(), kind: 'pack', key: item.packId, slug: out.listing, title: base.title, summary: base.summary, licence_id: licenceId, fan_setting: base.fan_setting, built_on: item.builtOn };
      stagedPacks.set(out.slug, JSON.stringify(doc));
    } else {
      // A campaign: its licence is the listing's when given (written into the file), else its own, else the default.
      licenceId = (first ? campaignLicence : null) ?? item.licenceId ?? DEFAULT_LICENCE;
      if (item.licence && !item.licenceId && !(first && campaignLicence)) out.warnings.push(`its licence "${item.licence}" is not understood (${licenceProblem(item.licence)}), so it is treated as all rights reserved`);
      if (first && campaignLicence) {
        const doc = JSON.parse(new TextDecoder().decode(bytes)) as Record<string, unknown>;
        doc.licence = campaignLicence;
        bytes = new TextEncoder().encode(JSON.stringify(doc));
      }
      const linked = await linkCampaignPacks(sb, env.HUB_BUNDLES, bytes, item, input.siteUrl, stagedPacks);
      if (!linked.ok) { out.problems.push(linked.message); continue; }
      bytes = linked.bytes;
      base.fan_setting = first ? listingIn.fan : null;
      if (item.stripped.length) out.warnings.push(`left out, as it never leaves the GM: ${item.stripped.join(', ')}`);
      // One listing per campaign id per maker (another maker's copy of the same campaign is their own page).
      const key = item.campaignId ? `campaign:${viewer.id}:${item.campaignId}` : `item:${rowId}`;
      const { data: existing } = await sb.from('v4_listings').select('id, slug, creator_id').eq('kind', 'campaign').eq('key', key).maybeSingle();
      let revision = 1;
      if (existing) {
        const { data: revs } = await sb.from('v4_items').select('revision').eq('listing_id', existing.id).order('revision', { ascending: false }).limit(1);
        revision = ((revs ?? [])[0]?.revision ?? 0) + 1;
      }
      const lslug = existing?.slug ?? await freeListingSlug(sb, base.title);
      out.listing = lslug; out.revision = revision; out.slug = `${lslug}-r${revision}`;
      listing = { id: existing?.id ?? crypto.randomUUID(), kind: 'campaign', key, slug: lslug, title: base.title, summary: base.summary, licence_id: licenceId, fan_setting: base.fan_setting, built_on: item.builtOn };
    }
    out.licence = licenceId;

    // THE BUILT-ON CHECK against what this store serves.
    const served = new Map<string, ServedSource | null>();
    for (const e of flatBuiltOn(item.builtOn)) {
      const { data } = await sb.from('v4_items').select('title, licence, state, kind, licence_id').eq('slug', packSlug(e.pack, e.version)).maybeSingle();
      const row = data as { title: string; licence: string | null; state: string; kind: string; licence_id?: string | null } | null;
      served.set(`${e.pack}@${e.version}`, row && row.kind === 'pack' && isServed(row.state)
        ? { title: row.title, licence: row.licence ?? '', licence_id: row.licence_id ?? null, priced: false } : null);
    }
    const builtProblems = checkBuiltOn(item.builtOn, served, { licence: licenceId ?? 'all-rights-reserved', priced: false });
    if (builtProblems.length) { out.problems.push(...builtProblems); continue; }

    const sha256 = await sha256Hex(bytes);
    base.sha256 = sha256;
    base.byte_size = bytes.length;
    const row = item.kind === 'pack' ? packRow(item, base, out.slug!) : campaignRow(item, base, out.slug!);
    staged[x.index] = {
      name: out.name, listing, contents,
      row: { ...row, ...(fingerprint ? { pack_fingerprint: fingerprint } : {}), ...(viewer.agent ? { pushed_by: viewer.agent.id } : {}), ...(changed ? { what_changed: changed } : {}), ...(holds ? { holds } : {}), ...(sketch ? { sketch } : {}), licence_id: licenceId, built_on: item.builtOn },
      preview: out
    };
    allContents[x.index] = contents;
    // Stored now, by hash, so release is one database call; an unreleased object is reachable by nobody.
    if (!(await env.HUB_BUNDLES.head(v4Key(sha256)))) {
      await env.HUB_BUNDLES.put(v4Key(sha256), bytes as unknown as ArrayBuffer, { httpMetadata: { contentType: 'application/json' }, sha256 });
    }
  }

  // LISTING PICTURES, checked from their own bytes, and against the review ledger (D-111).
  const pictureProblemsAll: string[] = [];
  const pictures: Record<string, unknown>[] = [];
  const toStore: { sha256: string; bytes: Uint8Array; mime: string }[] = [];
  let coverSet = false;
  for (let i = 0; i < input.pictures.length; i++) {
    const p = input.pictures[i];
    const { info, problems } = pictureProblems(p.bytes, p.mime);
    if (problems.length || !info) { pictureProblemsAll.push(`Picture ${i + 1}: ${problems.join('; ')}.`); continue; }
    const forId = clean(p.for, 200) || null;
    let file = typeof p.file === 'number' && Number.isInteger(p.file) ? p.file : -1;
    if (file < 0 && forId) file = allContents.findIndex((c) => c.some((r) => r.thing_id === forId));
    if (file < 0) file = 0;
    if (file >= read.length) { pictureProblemsAll.push(`Picture ${i + 1}: it is for file ${file + 1}, and this push has ${read.length}.`); continue; }
    if (forId && !allContents[file].some((r) => r.thing_id === forId)) { pictureProblemsAll.push(`Picture ${i + 1}: it is for "${forId}", which that file does not hold.`); continue; }
    const sha256 = await sha256Hex(p.bytes);
    const cover = !coverSet && p.cover === true && !forId;
    if (cover) coverSet = true;
    pictures.push({ file, sha256, mime: info.mime, width: info.width, height: info.height, bytes: p.bytes.length, thing_id: forId, caption: clean(p.caption, 200) || null, cover, auto: p.auto === true, position: i,
      look: cleanLook(p.look), screen: cleanScreen(p.screen) === 'night' ? null : cleanScreen(p.screen) });
    toStore.push({ sha256, bytes: p.bytes, mime: info.mime });
  }
  const known = await ledger.lookup(sb, toStore.map((t) => t.sha256)).catch(() => new Map<string, ledger.ReviewState>());
  toStore.forEach((t, i) => { if (known.get(t.sha256) === 'banned') pictureProblemsAll.push(`Picture ${i + 1}: a moderator has refused those exact bytes before.`); });
  // No picture marked as the cover: the listing keeps its current cover, or the store's card.

  const problems = [...items.flatMap((it) => it.problems.map((m) => `${it.name}: ${m}`)), ...pictureProblemsAll];
  if (problems.length) {
    return fail(400, 'problems', 'Nothing was published. ' + (problems.length === 1 ? 'One thing needs fixing first.' : `${problems.length} things need fixing first.`), items, problems);
  }

  // Stored now, by hash, in the assets bucket; served only once the ledger approves them (registered at release).
  for (const t of toStore) await storePicture(env, t.sha256, t.bytes, t.mime);
  const trusted = await isTrusted(sb, viewer.id);
  const pictureOut: PushPictureOut[] = pictures.map((p) => ({
    sha256: p.sha256 as string, file: p.file as number, for: p.thing_id as string | null, cover: p.cover as boolean, auto: p.auto as boolean,
    state: stateOf(known, p.sha256 as string, trusted)
  }));
  const id = crypto.randomUUID();
  const expiresAt = new Date(Date.now() + PUSH_DAYS * 864e5).toISOString();
  const { error } = await sb.from('v4_pushes').insert({
    id, creator_id: viewer.id, state: 'staged', files: staged, pictures, problems: [],
    listing: { ...listingIn, fan: listingIn.fan }, created_at: now, expires_at: expiresAt,
    // An agent's push (D-115) names the agent; a maker's own push leaves the column out (absent before 0052).
    ...(viewer.agent ? { pushed_by: viewer.agent.id } : {})
  });
  if (error) throw new Error('could not stage the push: ' + error.message);
  return { ok: true, push: { id, expiresAt, state: 'staged' }, items, pictures: pictureOut, problems: [] };
}

export type ReleaseResult =
  | { ok: true; push: PushState; items: { slug: string; listing: string; revision: number | null; url: string }[] }
  | { ok: false; status: number; code: string; message: string };

/** Make every file of a staged push public, or none (0048's v4_release_push). */
export async function releasePush(env: HubEnv, sb: Db, viewer: Viewer, pushId: string, siteUrl: string): Promise<ReleaseResult> {
  if (!/^[0-9a-f-]{36}$/i.test(pushId)) return { ok: false, status: 404, code: 'not-found', message: 'There is no such push.' };
  // An agent releases only what it staged itself (D-115), never a push its sponsor left waiting.
  if (viewer.agent) {
    const { data: mine } = await sb.from('v4_pushes').select('pushed_by').eq('id', pushId).maybeSingle();
    if (!mine || mine.pushed_by !== viewer.agent.id) return { ok: false, status: 409, code: 'not-staged', message: 'An agent may release only a push it staged itself.' };
  }
  const { data, error } = await sb.rpc('v4_release_push', { p_push: pushId, p_creator: viewer.id });
  if (error) {
    const code = error.code ?? '';
    if (code === 'SX010') return { ok: false, status: 409, code: 'not-staged', message: 'That push is not waiting to be released: it was released already, or it is not yours.' };
    if (code === 'SX011') return { ok: false, status: 410, code: 'lapsed', message: `That push waited more than ${PUSH_DAYS} days and lapsed. Nothing was published. Publish again from the app.` };
    if (code === 'SX012' || code === 'SX001') return { ok: false, status: 409, code: 'pack-id-taken', message: 'Nothing was published: one of its pack ids now belongs to another explorer. Give that pack its own id and publish again.' };
    if (code === 'SX002' || code === '23505') return { ok: false, status: 409, code: 'version-exists', message: 'Nothing was published: one of its versions was published in the meantime. A published version never changes: raise the version and publish again.' };
    if (NO_TABLE.has(code) || code === 'PGRST202') return { ok: false, status: 503, code: 'not-ready', message: 'Publishing from the app needs a database change the owner has not run yet. Nothing was published.' };
    throw new Error('release failed: ' + error.message);
  }
  const out = (data ?? []) as { item_id: string; slug: string; listing_id: string; revision: number | null }[];
  const { data: listings } = await sb.from('v4_listings').select('id, slug').in('id', out.map((o) => o.listing_id));
  const slugOf = new Map((listings ?? []).map((l) => [l.id, l.slug]));
  const { data: push } = await sb.from('v4_pushes').select('expires_at, files, pictures, listing').eq('id', pushId).maybeSingle();
  // The pictures enter the review ledger now that they are public (trusted makers' are approved on
  // arrival, D-78), and every listing touched gets its card drawn again from its newest version.
  const pics = ((push?.pictures ?? []) as { sha256: string; mime: string; bytes: number }[]);
  if (pics.length) {
    await ledger.registerNovel(sb, pics.map((p) => ({ sha256: p.sha256, kind: 'image' as const, byte_size: p.bytes, mime: p.mime })), false, await isTrusted(sb, viewer.id));
  }
  // Look and screen (D-113) are set after the release, so v4_release_push needs no change for them.
  for (const p of (push?.pictures ?? []) as { sha256: string; file: number; look?: string | null; screen?: string | null }[]) {
    const lid = out[p.file]?.listing_id;
    if (lid && (p.look || p.screen)) {
      await sb.from('v4_listing_pictures').update({ look: p.look ?? null, screen: p.screen ?? null } as never).eq('listing_id', lid).eq('sha256', p.sha256);
    }
  }
  const label = new URL(siteUrl).host;
  // The listing's chosen screen goes to the first file's listing, the one the listing fields describe.
  const cardScreen = cleanScreen((push?.listing as { screen?: unknown } | null)?.screen);
  for (const lid of [...new Set(out.map((o) => o.listing_id))]) {
    await ensureCard(env, sb, lid, label, lid === out[0]?.listing_id && cardScreen ? cardScreen : undefined);
    await ensurePostcards(env, sb, lid);
  }
  const bytes = ((push?.files ?? []) as StagedFile[]).reduce((n, f) => n + (f.row?.byte_size ?? 0), 0);
  // One push counts once against the daily allowance (gates.ts reads upload_events).
  await sb.from('upload_events').insert({
    id: crypto.randomUUID(), creator_id: viewer.id, system_id: null, novel_hashes: 0, total_hashes: 0,
    bytes, is_update: false, flagged: false, outcome: 'ok', reason: 'v4-push'
  } as never);
  await audit.record(sb, viewer.agent?.id ?? viewer.id, 'v4.push', 'v4_push:' + pushId, undefined,
    { items: out.map((o) => o.slug), ...(viewer.agent ? { agent: viewer.agent.handle, for: viewer.handle } : {}) });
  return {
    ok: true, push: { id: pushId, expiresAt: push?.expires_at ?? '', state: 'released' },
    items: out.map((o) => ({ slug: o.slug, listing: slugOf.get(o.listing_id) ?? '', revision: o.revision ?? null, url: `${siteUrl}/l/${slugOf.get(o.listing_id) ?? ''}` }))
  };
}

/** A staged or released push, read back by its maker: the same preview stage answered. */
export async function readPush(sb: Db, viewer: Viewer, pushId: string):
  Promise<{ ok: true; push: PushState; items: PushItem[] } | { ok: false; status: number; message: string }> {
  if (!/^[0-9a-f-]{36}$/i.test(pushId)) return { ok: false, status: 404, message: 'There is no such push.' };
  const { data, error } = await sb.from('v4_pushes').select('id, creator_id, state, files, expires_at').eq('id', pushId).maybeSingle();
  if (error || !data || data.creator_id !== viewer.id) return { ok: false, status: 404, message: 'There is no such push.' };
  const lapsed = data.state === 'staged' && Date.parse(data.expires_at) < Date.now();
  return { ok: true, push: { id: data.id, expiresAt: data.expires_at, state: lapsed ? 'lapsed' : data.state }, items: ((data.files ?? []) as StagedFile[]).map((f) => f.preview) };
}

