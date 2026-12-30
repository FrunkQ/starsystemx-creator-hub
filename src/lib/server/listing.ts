// A LISTING: ONE PAGE PER PACK AND PER CAMPAIGN (SSE4 push to the store design 12.3, PH1 and PH5; D-110).
//
// A listing holds every version of a pack, or every revision of a campaign, its pictures, its licence
// id, its built-on list, and the newest version's contents. The listing is not the file: its title,
// summary, cover and state can change; a published version never does. Old `id-version` addresses
// keep answering exactly as before (/v/<slug>, /api/v4/<slug>).
//
// BEFORE 0048 RUNS there are no listings: a pack id still gets its page, put together from its
// versions, so nothing here waits on the migration.
import type { Db, V4ItemRow, V4ListingRow, V4ListingPictureRow, V4ContentRow } from './database.types';
import { isServed, NO_TABLE, packSlug } from './v4';
import { licenceIdOf, licenceWords, type KnownLicence, type LicenceTerms } from '$lib/v4/licence';
import * as ledger from './ledger';

export interface ListingView {
  listing: V4ListingRow;
  /** Versions (packs, newest first) or revisions (campaigns, newest first) this visitor may see. */
  items: V4ItemRow[];
  newest: V4ItemRow | null;
  /** Pictures this visitor may see, cover first: approved ones, plus the maker's own still waiting (marked). */
  pictures: (V4ListingPictureRow & { source: string; state: 'shown' | 'waiting' })[];
  contents: V4ContentRow[];
  /** The cover a visitor sees: the chosen one once approved, else the store's card. */
  cover: string | null;
  /** Its licence: terms (one id or an AND / OR expression), label, what others may do, and each licence in it with its link. */
  licence: { id: LicenceTerms | null; label: string; may: string; url: string | null; parts: { id: KnownLicence; label: string; url: string | null }[]; pieces: { text: string; url: string | null }[] };
  /** Built on: links to the listings it names that are on this store. */
  builtOn: { pack: string; version: string; maker: string | null; title: string | null; url: string | null }[];
  /** Listings that name this one in their built-on list. */
  builtOnThis: { slug: string; title: string }[];
  maker: { handle: string; display_name: string | null } | null;
  /** True before 0048: the page was put together from the pack's versions alone. */
  provisional: boolean;
}

const LISTING_ITEM_STATES = (staffOrMine: boolean): V4ItemRow['state'][] => staffOrMine ? ['public', 'withdrawn', 'held', 'removed', 'draft'] : ['public', 'withdrawn'];

export async function loadListing(sb: Db, slug: string, viewer: { id: string } | null, staff: boolean): Promise<ListingView | null> {
  const { data: found, error } = await sb.from('v4_listings').select('*').eq('slug', slug).maybeSingle();
  let listing = found as V4ListingRow | null;
  let provisional = false;
  if (error && !NO_TABLE.has(error.code ?? '')) throw new Error('could not read the listing: ' + error.message);
  if (error) {
    // Before 0048: a pack id's page from its versions.
    const { data: rows } = await sb.from('v4_items').select('*').eq('kind', 'pack').eq('pack_id', slug).order('created_at', { ascending: false });
    const all = (rows ?? []) as V4ItemRow[];
    if (!all.length) return null;
    const n = all[0];
    listing = {
      id: '', kind: 'pack', key: slug, slug, creator_id: n.creator_id, title: n.title, summary: n.summary, cover_sha256: null,
      licence_id: licenceIdOf(n.licence), fan_setting: n.fan_setting, state: all.some((r) => r.state === 'public') ? 'public' : 'withdrawn',
      newest_item_id: n.id, built_on: [], created_at: all[all.length - 1].created_at, updated_at: n.created_at
    };
    provisional = true;
  }
  if (!listing) return null;
  const mine = !!viewer && viewer.id === listing.creator_id;
  if (!staff && !mine && !['public', 'withdrawn'].includes(listing.state)) return null;

  const states = LISTING_ITEM_STATES(staff || mine);
  const q = provisional
    ? sb.from('v4_items').select('*').eq('kind', 'pack').eq('pack_id', listing.key)
    : sb.from('v4_items').select('*').eq('listing_id', listing.id);
  const { data: itemRows } = await q.in('state', states).order('created_at', { ascending: false }).limit(200);
  const items = (itemRows ?? []) as V4ItemRow[];
  const newest = items.find((i) => i.id === listing!.newest_item_id && isServed(i.state)) ?? items.find((i) => isServed(i.state)) ?? items[0] ?? null;

  let pictures: ListingView['pictures'] = [];
  let contents: V4ContentRow[] = [];
  let builtOnThis: ListingView['builtOnThis'] = [];
  if (!provisional) {
    const [{ data: pics }, { data: cont }] = await Promise.all([
      sb.from('v4_listing_pictures').select('*').eq('listing_id', listing.id).order('position').limit(60),
      newest ? sb.from('v4_contents').select('*').eq('item_id', newest.id).order('key').limit(2000) : Promise.resolve({ data: [] })
    ]);
    const all = (pics ?? []) as (V4ListingPictureRow & { source?: string })[];
    const approved = await ledger.approvedOnly(sb, all.map((p) => p.sha256)).catch(() => new Set<string>());
    pictures = all
      .map((p) => ({ ...p, source: p.source ?? 'upload', state: (approved.has(p.sha256) ? 'shown' : 'waiting') as 'shown' | 'waiting' }))
      .filter((p) => p.state === 'shown' || mine || staff)
      .sort((a, b) => (a.sha256 === listing!.cover_sha256 ? -1 : b.sha256 === listing!.cover_sha256 ? 1 : a.position - b.position));
    contents = (cont ?? []) as V4ContentRow[];
    if (listing.kind === 'pack') {
      const { data: users } = await sb.from('v4_listings').select('slug, title, state').contains('built_on', [{ pack: listing.key }]).limit(50);
      builtOnThis = ((users ?? []) as { slug: string; title: string; state: string }[]).filter((u) => u.state === 'public').map(({ slug, title }) => ({ slug, title }));
    }
  }

  const raw = (newest?.built_on ?? listing.built_on ?? []) as { pack?: string; version?: string; maker?: string | null }[];
  const builtOn: ListingView['builtOn'] = [];
  for (const e of raw.slice(0, 50)) {
    if (!e?.pack || !e.version) continue;
    const { data: src } = await sb.from('v4_items').select('title, slug, state, kind').eq('slug', packSlug(e.pack, e.version)).maybeSingle();
    const ok = src && src.kind === 'pack' && isServed(src.state);
    builtOn.push({ pack: e.pack, version: e.version, maker: e.maker ?? null, title: ok ? src.title : null, url: ok ? `/l/${e.pack}` : null });
  }

  // Read on every visit from the file's own words when nothing was kept (D-117): a pack published before
  // the store understood its licence (an AND / OR expression) shows its real terms without republishing.
  const licenceId = (listing.licence_id as LicenceTerms | null) ?? (newest ? licenceIdOf(newest.licence) : null);
  const licence = { id: licenceId, ...licenceWords(licenceId, newest?.licence) };
  const { data: maker } = await sb.from('creators').select('handle, display_name').eq('id', listing.creator_id).maybeSingle();
  const shown = pictures.filter((p) => p.state === 'shown');
  const cover = shown.find((p) => p.sha256 === listing!.cover_sha256)?.sha256 ?? shown.find((p) => p.source === 'card')?.sha256 ?? null;
  return { listing, items, newest, pictures, contents, cover, licence, builtOn, builtOnThis, maker: maker ?? null, provisional };
}

/** The listing an item belongs to, as its slug, or null. Packs fall back to their pack id before 0048. */
export async function listingSlugOf(sb: Db, item: Pick<V4ItemRow, 'kind' | 'pack_id'> & { listing_id?: string | null }): Promise<string | null> {
  if (item.listing_id) {
    const { data } = await sb.from('v4_listings').select('slug').eq('id', item.listing_id).maybeSingle();
    if (data) return data.slug;
  }
  return item.kind === 'pack' ? item.pack_id : null;
}

/** Listing pictures are served by the one asset door, only once the review ledger approves them (D-111). */
export const pictureUrl = (siteUrl: string, sha256: string) => `${siteUrl}/asset/${sha256}`;

/** Where the page shows a picture from. One still waiting is refused by the public door, so its maker sees it through the private one (D-127). */
export const pagePictureUrl = (siteUrl: string, p: { sha256: string; state: 'shown' | 'waiting' }) =>
  p.state === 'shown' ? pictureUrl(siteUrl, p.sha256) : `/private/asset/${p.sha256}`;

/** "Ask for removal": the maker files a request; removing stays the owner's alone (design section 11). */
export async function askForRemoval(sb: Db, viewerId: string, slug: string, reason: string, itemSlug: string | null):
  Promise<{ ok: true } | { ok: false; status: number; message: string }> {
  const { data: listing, error } = await sb.from('v4_listings').select('id, creator_id, state').eq('slug', slug).maybeSingle();
  if (error && NO_TABLE.has(error.code ?? '')) return { ok: false, status: 503, message: 'Asking for removal needs a database change the owner has not run yet.' };
  if (!listing || listing.creator_id !== viewerId) return { ok: false, status: 404, message: 'Not found' };
  if (listing.state === 'removed') return { ok: false, status: 409, message: 'This listing was removed already.' };
  let itemId: string | null = null;
  if (itemSlug) {
    const { data: item } = await sb.from('v4_items').select('id, listing_id').eq('slug', itemSlug).maybeSingle();
    if (!item || item.listing_id !== listing.id) return { ok: false, status: 404, message: 'That version is not on this listing.' };
    itemId = item.id;
  }
  const { data: open } = await sb.from('v4_removal_requests').select('id').eq('listing_id', listing.id).eq('state', 'open').limit(1);
  if ((open ?? []).length) return { ok: false, status: 409, message: 'You have already asked; the owner has it.' };
  const text = reason.replace(/\s+/g, ' ').trim().slice(0, 1000);
  if (!text) return { ok: false, status: 400, message: 'Say why, in a sentence, so the owner can act on it.' };
  const { error: e2 } = await sb.from('v4_removal_requests').insert({ id: crypto.randomUUID(), creator_id: viewerId, listing_id: listing.id, item_id: itemId, reason: text, state: 'open' } as never);
  if (e2) throw new Error('could not file the request: ' + e2.message);
  return { ok: true };
}

/**
 * The maker takes their listing off the shelf, or puts it back. Its files stay served at their exact
 * addresses, so campaigns that name them keep working. A moderator's hold is not the maker's to lift.
 */
export async function setListingShelf(sb: Db, viewerId: string, slug: string, on: boolean):
  Promise<{ ok: true; state: string } | { ok: false; status: number; message: string }> {
  const { data: listing, error } = await sb.from('v4_listings').select('id, creator_id, state').eq('slug', slug).maybeSingle();
  if (error && NO_TABLE.has(error.code ?? '')) return { ok: false, status: 503, message: 'This needs a database change the owner has not run yet. Use each version\'s own page meanwhile.' };
  if (!listing || listing.creator_id !== viewerId) return { ok: false, status: 404, message: 'Not found' };
  const want = on ? 'public' : 'withdrawn';
  if (listing.state === want) return { ok: true, state: want };
  if (listing.state === 'held') return { ok: false, status: 409, message: 'A moderator has held this listing, so it stays off the shelf until they lift the hold.' };
  if (listing.state === 'removed') return { ok: false, status: 409, message: 'This listing was removed and cannot go back on the shelf.' };
  const { error: e2 } = await sb.from('v4_listings').update({ state: want, updated_at: new Date().toISOString() }).eq('id', listing.id);
  if (e2) throw new Error('could not change the listing: ' + e2.message);
  return { ok: true, state: want };
}
