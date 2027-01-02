// PUBLISHING AND SERVING SSE4 FILES (D-98). The reading is in $lib/v4/read.ts; this is the I/O.
//
// THE FILE IS STORED ONCE, BY ITS OWN HASH, in the bundles bucket at `v4/<sha256>.json`, and served
// exactly as stored. Two people publishing the same bytes share the object.
import type { Db, V4ItemRow } from './database.types';
import type { HubEnv } from './db';
import type { Viewer } from './auth';
import { readV4, KEPT_PACK_FORMAT, type PackSummary, type CampaignSummary } from '$lib/v4/read';
import { SUMMARY_MAX } from '$lib/v4/covers';
import { aboutOf, type PackDoc } from '$lib/v4/packLabel';
import { isAdmin } from './auth';
import { sha256Hex } from '$lib/bundle/hash';
import * as audit from './audit';
import { tolerantWrite } from './tolerant';

export const v4Key = (sha256: string) => `v4/${sha256}.json`;

/** Columns a shelf card needs. */
export const V4_CARD_COLUMNS = 'id, slug, kind, creator_id, title, summary, pack_id, pack_version, pack_kinds, fictional, licence, provides, requires, universe_root, event_count, fan_setting, download_count, created_at, sha256, byte_size';

export type V4Card = Pick<V4ItemRow, 'id' | 'slug' | 'kind' | 'creator_id' | 'title' | 'summary' | 'pack_id' | 'pack_version' |
  'pack_kinds' | 'fictional' | 'licence' | 'provides' | 'requires' | 'universe_root' | 'event_count' | 'fan_setting' | 'download_count' |
  'created_at' | 'sha256' | 'byte_size'>;

/** A pack's address: its id and version, as one URL-safe word ("acme.ports-1.2.0"). */
export const packSlug = (id: string, version: string) => `${id}-${version}`.replace(/[^a-z0-9._-]/gi, '-').toLowerCase();

export async function campaignSlug(sb: Db, title: string): Promise<string> {
  const base = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'campaign';
  for (let i = 0; i < 20; i++) {
    const slug = i === 0 ? base : base + '-' + (i + 1);
    const { data } = await sb.from('v4_items').select('id').eq('slug', slug).maybeSingle();
    if (!data) return slug;
  }
  return base + '-' + crypto.randomUUID().slice(0, 8);
}

export type PublishResult =
  | { ok: true; slug: string; kind: 'campaign' | 'pack'; sha256: string }
  | { ok: false; status: number; code: string; message: string; problems?: string[] };

export async function publishV4(
  env: HubEnv, sb: Db, viewer: Viewer, bytes: Uint8Array,
  opts: { maxBytes: number; fanSetting: string | null; attestationVersion: number; title?: string | null; summary?: string | null; siteUrl: string;
    /** SSE4's fingerprint of the pack, `id@version#hex`, when its publish flow reports one. */
    fingerprint?: string | null }
): Promise<PublishResult> {
  const read = readV4(bytes, opts.maxBytes);
  if (!read.ok) return { ok: false, status: 400, code: read.code, message: read.message, problems: read.problems };
  const item = read.item;

  let fingerprint: string | null = null;
  if (item.kind === 'pack') {
    const refusal = await packRefusal(sb, viewer, item.packId, item.version);
    if (refusal) return refusal;
    const raw = (opts.fingerprint ?? '').trim();
    if (raw) {
      fingerprint = cleanFingerprint(raw, item.packId, item.version);
      if (!fingerprint) return { ok: false, status: 400, code: 'bad-fingerprint', message: `That fingerprint is not this pack's: SSE4 writes it as "${item.packId}@${item.version}#" and 64 hex digits. Leave it empty if you do not have it.` };
    }
  }
  let fileBytes = read.bytes;
  if (item.kind === 'campaign') {
    const linked = await linkCampaignPacks(sb, env.HUB_BUNDLES, read.bytes, item, opts.siteUrl);
    if (!linked.ok) return linked;
    fileBytes = linked.bytes;
  }

  const sha256 = await sha256Hex(fileBytes);
  if (!(await env.HUB_BUNDLES.head(v4Key(sha256)))) {
    await env.HUB_BUNDLES.put(v4Key(sha256), fileBytes as unknown as ArrayBuffer, {
      httpMetadata: { contentType: 'application/json' }, sha256
    });
  }

  const now = new Date().toISOString();
  const title = (opts.title ?? '').trim().slice(0, 120) || item.title;
  const summary = (opts.summary ?? '').trim().slice(0, SUMMARY_MAX) || item.summary;
  const base = {
    id: crypto.randomUUID(), creator_id: viewer.id, title, summary, sha256, byte_size: fileBytes.length,
    fan_setting: opts.fanSetting, state: 'public' as const, attestation_text_version: opts.attestationVersion,
    attested_at: now, created_at: now, updated_at: now
  };
  const row = item.kind === 'pack'
    ? packRow(item, base, packSlug(item.packId, item.version))
    : campaignRow(item, base, await campaignSlug(sb, title));

  // What changed, as the pack itself says it (D-130).
  const changed = item.kind === 'pack' ? aboutOf(JSON.parse(new TextDecoder().decode(read.bytes)) as PackDoc).changes?.trim().slice(0, 300) : null;
  // Before 0047 there is no fingerprint column, and before 0058 none for what changed: the row goes in without them (tolerant.ts).
  const { error } = await tolerantWrite({ ...row, ...(fingerprint ? { pack_fingerprint: fingerprint } : {}), ...(changed ? { what_changed: changed } : {}) },
    async (r) => sb.from('v4_items').insert(r as V4ItemRow));
  if (error) {
    // 23505: the unique pack version, taken between the check above and this insert. SX001 and
    // SX002: the database's own reservation (0046) refused it, whatever the check above saw.
    if (error.code === '23505' || error.code === 'SX002') return { ok: false, status: 409, code: 'version-exists', message: 'That version of this pack was published before. A published version never changes: raise the version number and upload again.' };
    if (error.code === 'SX001') return { ok: false, status: 409, code: 'pack-id-taken', message: ID_TAKEN(item.kind === 'pack' ? item.packId : '') };
    throw new Error('v4 insert failed: ' + error.message);
  }
  // Counts against the daily allowance like any upload (gates.ts reads upload_events).
  await sb.from('upload_events').insert({
    id: crypto.randomUUID(), creator_id: viewer.id, system_id: null, novel_hashes: 0, total_hashes: 0,
    bytes: fileBytes.length, is_update: false, flagged: false, outcome: 'ok', reason: 'v4-' + item.kind
  } as never);
  return { ok: true, slug: row.slug, kind: item.kind, sha256 };
}


export const ID_TAKEN = (id: string) => `The pack id "${id}" belongs to another explorer, or to an account that has been deleted. A pack id is reserved for ever once it is published, so campaigns that name it always get the same pack. Give your pack its own id.`;

/** A reported fingerprint, if it is this pack's own (`id@version#` and 64 hex digits, lower-cased); else null. */
export function cleanFingerprint(raw: string, packId: string, version: string): string | null {
  const m = /^(.+)@([^@#]+)#([0-9a-fA-F]{64})$/.exec(raw.trim());
  return m && m[1] === packId && m[2] === version ? `${packId}@${version}#${m[3].toLowerCase()}` : null;
}

/** PostgREST's answers for a table the database does not have yet (before migration 0046 runs). */
export const NO_TABLE = new Set(['PGRST205', '42P01']);

/**
 * WHO MAY PUBLISH THIS PACK VERSION (D-106, launch review 3.8). A pack id belongs to whoever first
 * published it, for ever: when that account is deleted the id stays reserved and nobody may use it
 * again, and a version number once published is never reused, even if its row is gone. The
 * database enforces the same rule itself (0046's trigger); this check is here to say it in words
 * before the file is stored. Until 0046 has run, it falls back to the old check on live rows.
 *
 * `sse.` is the app's own namespace: only the owner publishes under it (official packs). `local.` and
 * `campaign.` (the app's own unpublished and campaign-made packs) are never published.
 */
export async function packRefusal(sb: Db, viewer: Viewer, packId: string, version: string): Promise<Extract<PublishResult, { ok: false }> | null> {
  // `local.` names a pack not yet published (pack contract, settings door thread, 7 Dec): SSE4
  // renames it to the maker's own id on first publish, so a `local.` file here is a mistake.
  if (/^(local|campaign)\./.test(packId)) {
    return { ok: false, status: 409, code: 'pack-id-reserved', message: `"${packId}" is a name SSE4 gives a pack that is not published (its own or one made in a campaign). Give it your own id, like "yourname.${packId.split('.').slice(1).join('.') || 'pack'}", and upload again.` };
  }
  if (/^sse\./.test(packId) && !isAdmin(viewer)) {
    return { ok: false, status: 409, code: 'pack-id-reserved', message: `Pack ids starting "sse." are Star System Explorer's own, for the official packs. Give your pack an id of your own, like "yourname.${packId.slice(4) || 'pack'}".` };
  }
  const versionTaken = { ok: false as const, status: 409, code: 'version-exists', message: `Version ${version} of "${packId}" is already published. A published version never changes: raise the version number and upload again.` };
  const { data: claim, error } = await sb.from('v4_pack_ids').select('creator_id').eq('pack_id', packId).maybeSingle();
  if (error && !NO_TABLE.has(error.code ?? '')) throw new Error('could not read the pack ids: ' + error.message);
  if (!error) {
    if (claim && claim.creator_id !== viewer.id) return { ok: false, status: 409, code: 'pack-id-taken', message: ID_TAKEN(packId) };
    const { data: ver } = await sb.from('v4_pack_versions').select('pack_version').eq('pack_id', packId).eq('pack_version', version).maybeSingle();
    if (ver) return versionTaken;
    return null;
  }
  // Before 0046: the old check, on rows that still exist.
  const { data: same } = await sb.from('v4_items').select('creator_id, pack_version').eq('kind', 'pack').eq('pack_id', packId);
  if ((same ?? []).some((r) => r.creator_id !== viewer.id)) return { ok: false, status: 409, code: 'pack-id-taken', message: ID_TAKEN(packId) };
  if ((same ?? []).some((r) => r.pack_version === version)) return versionTaken;
  return null;
}

/**
 * A reserved pack version whose maker has deleted their account: its slug, so the item and file
 * addresses can answer 410 Gone with a reason instead of a bare 404. Null when there is none, or
 * before 0046 has run.
 */
export async function goneVersion(sb: Db, slug: string): Promise<{ pack_id: string; pack_version: string } | null> {
  const { data, error } = await sb.from('v4_pack_versions').select('pack_id, pack_version').eq('slug', slug).maybeSingle();
  if (error || !data) return null;
  const { data: live } = await sb.from('v4_items').select('id').eq('slug', slug).maybeSingle();
  return live ? null : data;
}

export const GONE_MESSAGE = (v: { pack_id: string; pack_version: string }) =>
  `${v.pack_id} ${v.pack_version} is no longer here: its maker deleted their account. The pack id stays reserved, so no other file can ever be served under this name.`;

/** Where the bytes of a published V4 file can be read back (the bundles bucket). */
export interface V4Files { get(key: string): Promise<{ text(): Promise<string> } | null> }

/**
 * A PUBLISHED CAMPAIGN CARRIES PINS; ITS PACKS MUST BE FINDABLE (store packs design, accepted 27 Nov:
 * "saved file carries packs but shared one carries pins"; launch review 3.8 and question 5).
 *
 *   - A pack the file names only by a stub must be a version Explorers serves, or nobody else could
 *     open the campaign: the upload is refused, with the list to publish first. The stub's `from`
 *     becomes this site's own address for that version; whatever link the uploader's file held is
 *     dropped, because it could point anywhere.
 *   - A pack the file carries whole, which Explorers serves under the same id and version with the
 *     same content, becomes a pin to it, fingerprinted the way SSE4 fingerprints a kept pack
 *     (SHA-256 of its JSON text as JSON.stringify writes it), so SSE4 fetches and checks it on open.
 *   - A whole pack under a published id and version but with different content is refused: two
 *     different packs must not share one name.
 *   - A whole pack nobody has published stays whole.
 */
export async function linkCampaignPacks(sb: Db, files: V4Files, bytes: Uint8Array, item: CampaignSummary, siteUrl: string,
  /** Packs in the same push, not yet released, by slug: their JSON text as JSON.stringify writes it. */
  staged: Map<string, string> = new Map()):
  Promise<{ ok: true; bytes: Uint8Array } | Extract<PublishResult, { ok: false }>> {
  if (!item.stack.length) return { ok: true, bytes };
  const doc = JSON.parse(new TextDecoder().decode(bytes)) as { stack: { added: Record<string, unknown>[]; campaign?: unknown } };
  const missing: string[] = [];
  const clashing: string[] = [];
  const served = async (id: string, version: string) => {
    const { data } = await sb.from('v4_items').select('slug, state, kind, sha256').eq('slug', packSlug(id, version)).maybeSingle();
    return data && data.kind === 'pack' && isServed(data.state) ? data : null;
  };
  const out: Record<string, unknown>[] = [];
  for (const e of doc.stack.added) {
    const id = String(e.id), version = String(e.version);
    const pending = staged.get(packSlug(id, version));
    if (pending !== undefined) {
      // A pack released in the same push: it will be served at its address, so it is linked the same way.
      const link = `${siteUrl}/api/v4/${packSlug(id, version)}`;
      if (e.format === KEPT_PACK_FORMAT) { const { from: _d, ...rest } = e; out.push({ ...rest, from: link }); continue; }
      const carried = JSON.stringify(e);
      if (carried !== pending) { clashing.push(`${id} ${version}`); continue; }
      out.push({ format: KEPT_PACK_FORMAT, id, version, sha256: await sha256Hex(new TextEncoder().encode(carried)), from: link });
      continue;
    }
    const row = await served(id, version);
    const link = row ? `${siteUrl}/api/v4/${row.slug}` : null;
    if (e.format === KEPT_PACK_FORMAT) {
      const { from: _drop, ...rest } = e;
      if (!link) missing.push(`${id} ${version}`);
      out.push(link ? { ...rest, from: link } : rest);
      continue;
    }
    if (!row || !link) { out.push(e); continue; }
    const stored = await files.get(v4Key(row.sha256));
    let published: string | null = null;
    try { published = stored ? JSON.stringify(JSON.parse(await stored.text())) : null; } catch { published = null; }
    const carried = JSON.stringify(e);
    if (published === null) { out.push(e); continue; }
    if (published !== carried) { clashing.push(`${id} ${version}`); continue; }
    out.push({ format: KEPT_PACK_FORMAT, id, version, sha256: await sha256Hex(new TextEncoder().encode(carried)), from: link });
  }
  if (missing.length) {
    return { ok: false, status: 400, code: 'packs-not-carried', message: `This campaign uses ${missing.length === 1 ? 'a pack' : 'packs'} it does not carry and that ${missing.length === 1 ? 'is' : 'are'} not on Explorers: ${missing.join(', ')}. Nobody else could open it. Publish ${missing.length === 1 ? 'that pack' : 'those packs'} first, or download the campaign again from a newer SSE4, which puts free packs in the file.`, problems: missing };
  }
  if (clashing.length) {
    return { ok: false, status: 409, code: 'pack-differs', message: `This campaign carries ${clashing.join(', ')}, but not the one published on Explorers under that name and version: the contents differ. Two different packs cannot share a name. Give the changed pack a new version (or its own id) in SSE4 and download the campaign again.`, problems: clashing };
  }
  doc.stack.added = out;
  return { ok: true, bytes: new TextEncoder().encode(JSON.stringify(doc)) };
}

export type Base = Omit<V4ItemRow, 'slug' | 'kind' | 'pack_id' | 'pack_version' | 'pack_kinds' | 'fictional' | 'licence' | 'kernel_range' |
  'requires' | 'provides' | 'universe_root' | 'state_hash' | 'event_count' | 'stack' | 'hold_note' | 'download_count'>;

export function packRow(p: PackSummary, base: Base, slug: string): V4ItemRow {
  return { ...base, slug, kind: 'pack', pack_id: p.packId, pack_version: p.version, pack_kinds: p.kinds, fictional: p.fictional,
    licence: p.licence, kernel_range: p.kernelRange, requires: p.requires, provides: p.provides, universe_root: null,
    state_hash: null, event_count: null, stack: [], hold_note: null, download_count: 0 };
}

export function campaignRow(c: CampaignSummary, base: Base, slug: string): V4ItemRow {
  return { ...base, slug, kind: 'campaign', pack_id: null, pack_version: null, pack_kinds: [], fictional: false, licence: null,
    kernel_range: null, requires: [], provides: c.gmNotes ? { gm_notes: 1 } : {}, universe_root: c.root, state_hash: c.stateHash, event_count: c.events,
    stack: c.stack.map(({ id, version }) => ({ id, version })), hold_note: null, download_count: 0 };
}

/**
 * THE CREDIT CHAIN for an item (SSE4 clip `source.creditChain`, contract C-08 and C-09): who made it,
 * where it came from. SSE4 writes it onto the authored events when it places the item.
 */
export function creditChain(item: { title: string; slug: string }, maker: { handle: string; display_name: string | null } | null, siteUrl: string) {
  return [{ name: maker?.display_name ?? maker?.handle ?? 'unknown', handle: maker?.handle ?? null, title: item.title, url: `${siteUrl}/v/${item.slug}`, site: 'Explorers' }];
}

export type V4StaffAction = 'hold' | 'restore' | 'remove' | 'dismiss';

/**
 * HOLD, RESTORE, REMOVE OR DISMISS, the one way (D-98, SP16). Used by the item page's moderation
 * panel (/api/admin/v4) and by an explorer's admin page, so the two cannot drift. The caller has
 * already checked who may do what (removing is the owner's). Every action closes the item's open
 * reports and goes in the log. Nothing here deletes a row or a file: "removed" is a state.
 */
export async function setV4State(
  sb: Db, actorId: string, item: { id: string; slug: string; state: string }, action: V4StaffAction, note: string
): Promise<void> {
  if (action !== 'dismiss') {
    const state = action === 'hold' ? 'held' : action === 'remove' ? 'removed' : 'public';
    const { error } = await sb.from('v4_items')
      .update({ state, hold_note: action === 'restore' ? null : note, updated_at: new Date().toISOString() }).eq('id', item.id);
    if (error) throw new Error('could not change the item: ' + error.message);
  }
  await sb.from('v4_reports').update({ state: 'closed' }).eq('item_id', item.id).eq('state', 'open');
  await audit.record(sb, actorId, 'v4.' + action, 'v4_item:' + item.slug, note || undefined, { from: item.state });
}

/** States whose file and listing data are served at their exact address (0045). */
export const SERVED_STATES = ['public', 'withdrawn'] as const;
export const isServed = (state: string) => (SERVED_STATES as readonly string[]).includes(state);

/** The only columns an owner's listing edit may write (SP15). Never the file, its hash or its size. */
export const LISTING_COLUMNS = ['title', 'summary', 'fan_setting'] as const;
export const TITLE_MAX = 120;
export { SUMMARY_MAX };

export interface ListingEdit { title?: unknown; summary?: unknown; fanSetting?: unknown }
export type EditResult = { ok: true; changed: string[] } | { ok: false; status: number; message: string };

/**
 * THE MAKER EDITS THEIR LISTING (SP15, store packs design 9.6). Title, summary and fan setting are
 * the listing's, not the file's: the published bytes and their SHA-256 never change, and a pack's
 * slug (its id and version) stays put. Only the maker may do it, in any state but removed. The
 * change goes in the log with what it was before.
 */
export async function editV4Listing(sb: Db, viewerId: string, slug: string, edit: ListingEdit, clean: (raw: unknown) => string | null): Promise<EditResult> {
  const { data: item } = await sb.from('v4_items').select('id, slug, creator_id, state, title, summary, fan_setting').eq('slug', slug).maybeSingle();
  if (!item || item.creator_id !== viewerId) return { ok: false, status: 404, message: 'Not found' };
  if (item.state === 'removed') return { ok: false, status: 409, message: 'This item was removed, so its listing cannot be changed.' };

  const patch: Partial<Pick<V4ItemRow, 'title' | 'summary' | 'fan_setting'>> = {};
  if (edit.title !== undefined) {
    const title = String(edit.title ?? '').replace(/\s+/g, ' ').trim().slice(0, TITLE_MAX);
    if (!title) return { ok: false, status: 400, message: 'A listing needs a title.' };
    if (title !== item.title) patch.title = title;
  }
  if (edit.summary !== undefined) {
    const summary = String(edit.summary ?? '').trim().slice(0, SUMMARY_MAX) || null;
    if (summary !== item.summary) patch.summary = summary;
  }
  if (edit.fanSetting !== undefined) {
    const fan = clean(edit.fanSetting);
    if (fan !== item.fan_setting) patch.fan_setting = fan;
  }
  const changed = Object.keys(patch);
  if (!changed.length) return { ok: true, changed };

  const { error } = await sb.from('v4_items').update({ ...patch, updated_at: new Date().toISOString() }).eq('id', item.id);
  if (error) throw new Error('could not save the listing: ' + error.message);
  const before = Object.fromEntries(changed.map((k) => [k, item[k as keyof typeof item]]));
  await audit.record(sb, viewerId, 'v4.edit', 'v4_item:' + item.slug, undefined, { before, after: patch });
  return { ok: true, changed };
}

export type ShelfResult = { ok: true; state: string } | { ok: false; status: number; message: string };

/**
 * THE MAKER TAKES THEIR OWN ITEM OFF THE SHELF, OR PUTS IT BACK (SP15). `withdrawn` is not listed
 * or searched, but its file is still served at its exact address, so a campaign that already names
 * it keeps working. A moderator's hold is not the maker's to lift, and a removed item stays removed.
 */
export async function setOwnShelf(sb: Db, viewerId: string, slug: string, on: boolean): Promise<ShelfResult> {
  const { data: item } = await sb.from('v4_items').select('id, slug, creator_id, state').eq('slug', slug).maybeSingle();
  if (!item || item.creator_id !== viewerId) return { ok: false, status: 404, message: 'Not found' };
  const want = on ? 'public' : 'withdrawn';
  if (item.state === want) return { ok: true, state: want };
  if (item.state === 'held') return { ok: false, status: 409, message: 'A moderator has held this item, so it stays off the shelf until they lift the hold. Their note says why.' };
  if (item.state === 'removed') return { ok: false, status: 409, message: 'This item was removed and cannot go back on the shelf.' };
  if (on && item.state !== 'withdrawn') return { ok: false, status: 409, message: 'Only an item you took off the shelf can be put back.' };

  const { error } = await sb.from('v4_items').update({ state: want, updated_at: new Date().toISOString() }).eq('id', item.id);
  if (error) {
    // 23514: the state check before migration 0045 does not know `withdrawn`.
    if (error.code === '23514') return { ok: false, status: 503, message: 'Taking an item off the shelf needs a small database change that has not been run yet (0045). Nothing was changed.' };
    throw new Error('could not change the item: ' + error.message);
  }
  await audit.record(sb, viewerId, on ? 'v4.return' : 'v4.withdraw', 'v4_item:' + item.slug);
  return { ok: true, state: want };
}
