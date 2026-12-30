// LISTING PICTURES: the store's own card, the review ledger, and the maker changing them (D-111).
//
// Every listing has a picture from the first minute: the store draws a card (cover/v4card.ts) and
// keeps it as a listing picture with source 'card'. SSE4 sends a richer one ("auto": true, source
// 'app') and the maker's own photos (source 'upload'). One of them is the cover; with none chosen,
// the card is.
//
// EVERY UPLOADED PICTURE GOES THROUGH THE HUB'S ONE REVIEW LEDGER (ledger.ts, design 6.1): the bytes
// sit in the assets bucket under their hash and /asset/<hash> serves them only once approved. A
// trusted maker's pictures are approved on arrival and still appear on the review page (D-78). The
// store cannot tell an app render from any other bytes, so 'app' pictures are reviewed too. The card
// is the hub's own drawing and is approved on arrival (D-21).
import type { Db, V4ListingPictureRow, V4ListingRow, V4ItemRow } from './database.types';
import type { HubEnv } from './db';
import type { Viewer } from './auth';
import * as ledger from './ledger';
import * as r2 from './r2';
import * as audit from './audit';
import { sha256Hex } from '$lib/bundle/hash';
import { renderV4Card, motifOf } from '$lib/cover/v4card';
import { pictureProblems, MAX_PICTURES } from '$lib/v4/picture';
import { providesLine } from '$lib/v4/read';
import { holdsLine } from '$lib/v4/holds';
import { cleanScreen, cleanLook } from '$lib/v4/screens';
import { cleanSketch, sketchNodes, sketchCounts } from '$lib/v4/sketch';
import { renderCover, DEFAULT_COVER_OPTIONS } from '$lib/cover/generate';
import { NO_TABLE, v4Key } from './v4';
import { isPostcard, postcardPictures, POSTCARDS_FROM } from '$lib/v4/postcards';
import { standingOf } from './standing';

export type PictureState = 'shown' | 'waiting';

/** Whether this maker's pictures show at once (D-78 trust; a priority supporter is stage-2 trusted, D-119). */
export async function isTrusted(sb: Db, creatorId: string): Promise<boolean> {
  return (await standingOf(sb, creatorId)).trusted;
}

/**
 * Whether a listing is the store's own: its maker is the owner (D-128). Its POSTCARDS do not wait. A postcard's picture
 * is data in the file, so anyone could put any picture there: every other maker's go through review like an upload.
 */
export async function isOurs(sb: Db, creatorId: string): Promise<boolean> {
  const { data } = await sb.from('creators').select('role').eq('id', creatorId).maybeSingle();
  return (data as { role?: string } | null)?.role === 'admin';
}

/** Store a checked picture's bytes under their hash (once), in the assets bucket the review page reads. */
export async function storePicture(env: HubEnv, sha256: string, bytes: Uint8Array, mime: string): Promise<void> {
  if (!(await r2.has(env, sha256))) await r2.putAsset(env, sha256, bytes, mime);
}

/** What a maker will see for each picture: shown now, or waiting for a moderator. Banned is refused before this. */
export function stateOf(known: Map<string, ledger.ReviewState>, sha256: string, trusted: boolean): PictureState {
  return known.get(sha256) === 'approved' || (trusted && !known.has(sha256)) ? 'shown' : 'waiting';
}

/**
 * THE STORE'S CARD for a listing, drawn from its newest version and kept as its 'card' picture. Drawn
 * again only when the newest version or the title changed (the bytes then differ; the same facts give
 * the same bytes). Becomes the cover when the listing has none. Never throws: a listing without a card
 * is still a listing.
 */
export async function ensureCard(env: HubEnv, sb: Db, listingId: string, label: string, screenNow?: string | null): Promise<string | null> {
  try {
    const { data: l } = await sb.from('v4_listings').select('*').eq('id', listingId).maybeSingle();
    const listing = l as V4ListingRow | null;
    if (!listing || !listing.newest_item_id) return null;
    // Before 0049 there is no source column: no card, and nothing drawn on every view.
    const { data: existing, error: noColumn } = await sb.from('v4_listing_pictures').select('*').eq('listing_id', listingId).eq('source', 'card');
    if (noColumn) return null;
    const old = (existing ?? []) as { id: string; sha256: string; screen?: string | null }[];
    // The card keeps the screen its maker chose (D-113); a new choice arrives as `screenNow`.
    const screen = cleanScreen(screenNow !== undefined ? screenNow : old[0]?.screen) ?? 'night';
    const { data: it } = await sb.from('v4_items').select('*').eq('id', listing.newest_item_id).maybeSingle();
    const item = it as V4ItemRow | null;
    if (!item) return null;
    const [{ data: maker }, { data: contents }] = await Promise.all([
      sb.from('creators').select('handle, display_name').eq('id', listing.creator_id).maybeSingle(),
      sb.from('v4_contents').select('key, name, thing_id, figures').eq('item_id', item.id).limit(2000)
    ]);
    const rows = (contents ?? []) as { key: string; name: string | null; thing_id: string; figures: Record<string, number> | null }[];
    const keys = [...new Set(rows.map((c) => c.key))];
    const ships = rows.filter((c) => c.key === 'designs').map((c) => ({ name: c.name ?? c.thing_id, size: c.figures?.mass_t ?? c.figures?.mass_kg ?? null }));
    const line = listing.kind === 'campaign'
      ? holdsLine(item.holds, 4) || `Campaign, revision ${item.revision ?? 1}, ${item.event_count ?? 0} events`
      : holdsLine(item.holds, 4) ||
        (ships.length ? `${ships.length} ${ships.length === 1 ? 'ship' : 'ships'}${providesLine(item.provides, 3) ? ', ' : ''}` : '') + (providesLine(item.provides, 3) || `${item.pack_id} ${item.pack_version}`);
    const creator = maker?.display_name ?? maker?.handle ?? null;
    // A campaign that sent its sketch gets the V3 system diagram, its real orbits in the V3 look.
    const sketch = listing.kind === 'campaign' ? cleanSketch(item.sketch) : null;
    const png = sketch
      ? renderCover({ title: listing.title, creator, label, url: `https://${label}/l/${listing.slug}`, kind: 'system', systems: 1,
          ...sketchCounts(sketch), nodes: sketchNodes(sketch) }, { ...DEFAULT_COVER_OPTIONS, palette: screen })
      : renderV4Card({ title: listing.title, creator, line, label, motif: motifOf(listing.kind, item.pack_kinds ?? [], keys), ships, fan: !!listing.fan_setting, screen });
    const sha256 = await sha256Hex(png);
    if (old.some((o) => o.sha256 === sha256)) return sha256;
    await storePicture(env, sha256, png, 'image/png');
    await ledger.registerGenerated(sb, sha256, png.length);
    const { error } = await sb.from('v4_listing_pictures').insert({
      id: crypto.randomUUID(), listing_id: listingId, item_id: item.id, sha256, mime: 'image/png', width: 1200, height: 630,
      bytes: png.length, thing_id: null, caption: null, position: -1, source: 'card', ...(screen !== 'night' ? { screen } : {})
    } as never);
    if (error) return null; // before 0049 there is no source column: no card kept, nothing breaks
    if (old.length) await sb.from('v4_listing_pictures').delete().in('id', old.map((o) => o.id));
    // The card stays the cover while no other picture was chosen (null, or the old card).
    if (!listing.cover_sha256 || old.some((o) => o.sha256 === listing.cover_sha256)) {
      await sb.from('v4_listings').update({ cover_sha256: sha256 }).eq('id', listingId);
    }
    return sha256;
  } catch (e) {
    console.error('card failed', (e as Error).message);
    return null;
  }
}

/**
 * THE PACK'S POSTCARDS AS LISTING PICTURES (D-126), read from its newest version. Kept as 'app' pictures (SSE4
 * drew them) at POSTCARDS_FROM and on, through the same review as any picture. A newer version replaces the set:
 * a postcard it no longer has, or now keeps for the game master, goes. Never throws. True when anything changed.
 */
export async function ensurePostcards(env: HubEnv, sb: Db, listingId: string): Promise<boolean> {
  try {
    const { data: l } = await sb.from('v4_listings').select('*').eq('id', listingId).maybeSingle();
    const listing = l as V4ListingRow | null;
    if (!listing?.newest_item_id || listing.kind !== 'pack') return false;
    const [{ data: it }, { data: rows, error: noColumn }] = await Promise.all([
      sb.from('v4_items').select('*').eq('id', listing.newest_item_id).maybeSingle(),
      sb.from('v4_listing_pictures').select('*').eq('listing_id', listingId)
    ]);
    const item = it as V4ItemRow | null;
    if (!item || noColumn) return false;
    const current = (rows ?? []) as (V4ListingPictureRow & { source?: string })[];
    const old = current.filter(isPostcard);
    const ours = await isOurs(sb, listing.creator_id);
    if (old.some((p) => p.item_id === item.id)) return ours && (await ledger.releaseOnTrust(sb, old.map((p) => p.sha256))) > 0;
    if (!item.provides?.postcard_sets && !old.length) return false;
    const file = await env.HUB_BUNDLES.get(v4Key(item.sha256));
    if (!file) return false;
    const found = await Promise.all(postcardPictures(JSON.parse(await file.text())).map(async (p) => ({ ...p, sha256: await sha256Hex(p.bytes) })));
    const known = await ledger.lookup(sb, found.map((p) => p.sha256));
    const own = new Set(current.filter((p) => !isPostcard(p)).map((p) => p.sha256));
    const cards = found.filter((p, i) => known.get(p.sha256) !== 'banned' && !own.has(p.sha256) && found.findIndex((q) => q.sha256 === p.sha256) === i);
    for (const p of cards) await storePicture(env, p.sha256, p.bytes, p.info.mime);
    await ledger.registerNovel(sb, cards.map((p) => ({ sha256: p.sha256, kind: 'image' as const, byte_size: p.bytes.length, mime: p.info.mime })), false, ours || await isTrusted(sb, listing.creator_id));
    if (ours) await ledger.releaseOnTrust(sb, cards.map((p) => p.sha256));
    if (old.length) await sb.from('v4_listing_pictures').delete().in('id', old.map((o) => o.id));
    // One id per listing and picture, so two people looking first at once keep one row between them.
    for (const [i, p] of cards.entries()) {
      const h = await sha256Hex(new TextEncoder().encode(listingId + p.sha256));
      await sb.from('v4_listing_pictures').insert({
        id: `${h.slice(0, 8)}-${h.slice(8, 12)}-8${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`, listing_id: listingId, item_id: item.id,
        sha256: p.sha256, mime: p.info.mime, width: p.info.width, height: p.info.height, bytes: p.bytes.length, thing_id: null,
        caption: [p.name, p.caption].filter(Boolean).join('. ').slice(0, 500) || null, position: POSTCARDS_FROM + i, source: 'app'
      } as never);
    }
    // A front that was a postcard the pack no longer shows goes back to the listing's opener.
    if (old.some((o) => o.sha256 === listing.cover_sha256) && !cards.some((p) => p.sha256 === listing.cover_sha256)) {
      await sb.from('v4_listings').update({ cover_sha256: current.find((p) => p.source === 'card')?.sha256 ?? null }).eq('id', listingId);
    }
    return cards.length > 0 || old.length > 0;
  } catch (e) {
    console.error('postcards failed', (e as Error).message);
    return false;
  }
}

export interface PictureIn { bytes: Uint8Array; mime: unknown; caption?: unknown; for?: unknown; auto?: unknown; look?: unknown; screen?: unknown }
export type ChangeResult =
  | { ok: true; pictures: { sha256: string; state: PictureState; source: string; cover: boolean }[] }
  | { ok: false; status: number; message: string; problems?: string[] };

/**
 * THE MAKER CHANGES THEIR LISTING'S PICTURES (design section 11: the listing is not the file). Add
 * photos, take their own away, pick the cover: one of their pictures, or "card". A version never
 * changes. A held or removed listing is not the maker's to change.
 */
export async function changePictures(env: HubEnv, sb: Db, viewer: Viewer, slug: string,
  change: { add: PictureIn[]; remove: string[]; cover: string | null; screens?: Record<string, string | null> }, label?: string): Promise<ChangeResult> {
  const { data: l, error } = await sb.from('v4_listings').select('*').eq('slug', slug).maybeSingle();
  if (error && NO_TABLE.has(error.code ?? '')) return { ok: false, status: 503, message: 'Pictures need a database change the owner has not run yet.' };
  const listing = l as V4ListingRow | null;
  if (!listing || listing.creator_id !== viewer.id) return { ok: false, status: 404, message: 'Not found' };
  if (listing.state === 'held' || listing.state === 'removed') return { ok: false, status: 409, message: 'This listing is held or removed, so its pictures cannot be changed.' };

  const { data: rows } = await sb.from('v4_listing_pictures').select('*').eq('listing_id', listing.id).order('position');
  const current = (rows ?? []) as (V4ListingPictureRow & { source?: string })[];
  // The pack's own postcards come and go with the pack (D-126), so they are neither removed here nor counted.
  const removing = new Set(change.remove.filter((s) => current.some((p) => p.sha256 === s && p.source !== 'card' && !isPostcard(p))));
  const keptCount = current.filter((p) => p.source !== 'card' && !isPostcard(p) && !removing.has(p.sha256)).length;
  if (keptCount + change.add.length > MAX_PICTURES) return { ok: false, status: 400, message: `A listing holds up to ${MAX_PICTURES} pictures besides the store's card and the pack's postcards.` };

  const problems: string[] = [];
  const adds: { sha256: string; bytes: Uint8Array; mime: string; width: number; height: number; caption: string | null; thing_id: string | null; auto: boolean; look: string | null; screen: string | null }[] = [];
  for (const [i, p] of change.add.entries()) {
    const { info, problems: pp } = pictureProblems(p.bytes, p.mime);
    if (!info || pp.length) { problems.push(`Picture ${i + 1}: ${pp.join('; ')}.`); continue; }
    adds.push({ sha256: await sha256Hex(p.bytes), bytes: p.bytes, mime: info.mime, width: info.width, height: info.height,
      caption: typeof p.caption === 'string' ? p.caption.trim().slice(0, 200) || null : null,
      thing_id: typeof p.for === 'string' ? p.for.trim().slice(0, 200) || null : null, auto: p.auto === true,
      look: cleanLook(p.look), screen: cleanScreen(p.screen) === 'night' ? null : cleanScreen(p.screen) });
  }
  const known = await ledger.lookup(sb, adds.map((a) => a.sha256));
  for (const a of adds) if (known.get(a.sha256) === 'banned') problems.push('A picture was refused: a moderator has refused those exact bytes before.');
  if (problems.length) return { ok: false, status: 400, message: 'Nothing was changed. ' + problems.join(' '), problems };

  const trusted = await isTrusted(sb, viewer.id);
  for (const a of adds) await storePicture(env, a.sha256, a.bytes, a.mime);
  await ledger.registerNovel(sb, adds.map((a) => ({ sha256: a.sha256, kind: 'image' as const, byte_size: a.bytes.length, mime: a.mime })), false, trusted);
  let pos = Math.max(0, ...current.filter((p) => !isPostcard(p)).map((p) => p.position)) + 1;
  for (const a of adds) {
    if (current.some((p) => p.sha256 === a.sha256 && !removing.has(p.sha256))) continue;
    await sb.from('v4_listing_pictures').insert({
      id: crypto.randomUUID(), listing_id: listing.id, item_id: listing.newest_item_id, sha256: a.sha256, mime: a.mime,
      width: a.width, height: a.height, bytes: a.bytes.length, thing_id: a.thing_id, caption: a.caption, position: pos++,
      source: a.auto ? 'app' : 'upload', ...(a.look ? { look: a.look } : {}), ...(a.screen ? { screen: a.screen } : {})
    } as never);
  }
  if (removing.size) await sb.from('v4_listing_pictures').delete().eq('listing_id', listing.id).in('sha256', [...removing]).neq('source', 'card');

  // Screens (D-113): a photo's is a column, applied when the page is drawn; the card is redrawn in it.
  for (const [k, v] of Object.entries(change.screens ?? {})) {
    const want = v === null ? null : cleanScreen(v);
    if (v !== null && !want) continue;
    if (k === 'card') { if (label) await ensureCard(env, sb, listing.id, label, want ?? 'night'); continue; }
    if (!current.some((p) => p.sha256 === k && p.source !== 'card')) continue;
    await sb.from('v4_listing_pictures').update({ screen: want === 'night' ? null : want } as never).eq('listing_id', listing.id).eq('sha256', k);
  }
  const { data: after } = await sb.from('v4_listing_pictures').select('sha256, source, thing_id').eq('listing_id', listing.id).order('position');
  const now = (after ?? []) as { sha256: string; source?: string; thing_id: string | null }[];
  let cover = listing.cover_sha256;
  if (change.cover) {
    const want = change.cover === 'card' ? now.find((p) => p.source === 'card')?.sha256 ?? null : change.cover;
    if (want && !now.some((p) => p.sha256 === want && !p.thing_id)) return { ok: false, status: 400, message: 'The cover must be one of this listing\'s own pictures, or the card.' };
    cover = want;
  }
  if (cover && !now.some((p) => p.sha256 === cover)) cover = now.find((p) => p.source === 'card')?.sha256 ?? null;
  if (cover !== listing.cover_sha256) await sb.from('v4_listings').update({ cover_sha256: cover, updated_at: new Date().toISOString() }).eq('id', listing.id);
  await audit.record(sb, viewer.id, 'v4.pictures', 'v4_listing:' + slug, undefined, { added: adds.map((a) => a.sha256), removed: [...removing], cover, screens: change.screens ?? {} });

  const states = await ledger.lookup(sb, now.map((p) => p.sha256));
  return { ok: true, pictures: now.map((p) => ({ sha256: p.sha256, source: p.source ?? 'upload', cover: p.sha256 === cover, state: states.get(p.sha256) === 'approved' ? 'shown' : 'waiting' })) };
}
