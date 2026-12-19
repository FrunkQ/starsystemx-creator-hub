// ONE V4 ITEM'S LISTING, as data (D-98, contract C-09): everything SSE4 needs before it fetches the
// file - what it is, who made it, the hash to check the bytes against, and the credit chain to write
// onto what it places.
import type { RequestHandler } from './$types';
import { json, error } from '@sveltejs/kit';
import { db } from '$lib/server/db';
import { PUBLIC_CORS, preflight } from '$lib/server/cors';
import { loadSite } from '$lib/server/site';
import { creditChain, isServed, goneVersion, GONE_MESSAGE } from '$lib/server/v4';
import { shelfOf } from '$lib/v4/read';
import { fanWorkHeader } from '$lib/fanWork';
import { v4Badges } from '$lib/itemBadges';
import { listingSlugOf } from '$lib/server/listing';
import { licenceIdOf } from '$lib/v4/licence';

export const GET: RequestHandler = async ({ platform, params, url, setHeaders }) => {
  const env = platform?.env;
  if (!env?.SUPABASE_URL) throw error(500, 'not configured');
  const sb = db(env);
  const { data: item } = await sb.from('v4_items').select('*').eq('slug', params.slug).maybeSingle();
  // Withdrawn by its maker is off the shelves but still served here, so campaigns that name it keep working (SP15).
  if (!item) {
    // A pack version whose maker deleted their account: reserved for ever, never served again (0046).
    const gone = await goneVersion(sb, params.slug);
    if (gone) throw error(410, GONE_MESSAGE(gone));
  }
  if (!item || !isServed(item.state)) throw error(404, 'not found');
  const { data: maker } = await sb.from('creators').select('handle, display_name').eq('id', item.creator_id).maybeSingle();
  const site = await loadSite(sb, url);
  const listing = await listingSlugOf(sb, item);

  setHeaders({ 'cache-control': 'public, max-age=60', ...PUBLIC_CORS });
  return json({
    generation: 'v4',
    kind: item.kind,
    slug: item.slug,
    // false when its maker took it off the shelf: still served, no longer listed (SP15).
    listed: item.state === 'public',
    title: item.title,
    summary: item.summary,
    shelf: item.kind === 'pack' ? shelfOf(item.pack_kinds) : 'campaign',
    badges: v4Badges(item),
    pack: item.kind === 'pack' ? {
      id: item.pack_id, version: item.pack_version, kinds: item.pack_kinds, fictional: item.fictional,
      licence: item.licence, kernelRange: item.kernel_range, requires: item.requires, provides: item.provides, holds: item.holds ?? null,
      // SSE4's fingerprint as reported at publish (0047), never checked here: SSE4 checks it after download.
      fingerprint: item.pack_fingerprint ?? null
    } : null,
    campaign: item.kind === 'campaign' ? {
      root: item.universe_root, stateHash: item.state_hash, events: item.event_count, stack: item.stack
    } : null,
    // THE BYTES' HASH (SHA-256, hex). Check a download against it before using it.
    sha256: item.sha256,
    byteSize: item.byte_size,
    fanWork: item.fan_setting ? fanWorkHeader(item.fan_setting) : null,
    creator: maker ? { name: maker.display_name ?? maker.handle, handle: maker.handle } : null,
    // `creditChain` is names, oldest first, as SSE4 reads it (clip.ts `string[]`); the fuller records
    // are `credits`. Sending the records there showed "[object Object]" in the app (launch review 3.8).
    source: { site: 'Explorers', title: item.title, url: `${site.url}/v/${item.slug}`, creditChain: creditChain(item, maker, site.url).map((c) => c.name) },
    credits: creditChain(item, maker, site.url),
    url: `${site.url}/v/${item.slug}`,
    fileUrl: `${site.url}/api/v4/${item.slug}/file`,
    publishedAt: item.created_at,
    // The page it belongs to (0048, D-110): every version or revision. A pack's is its pack id.
    listing: listing ? { slug: listing, url: `${site.url}/l/${listing}`, data: `${site.url}/api/v4/listing/${listing}` } : null,
    revision: item.revision ?? null,
    licenceId: item.licence_id ?? licenceIdOf(item.licence),
    builtOn: item.built_on ?? []
  });
};

export const OPTIONS: RequestHandler = async () => preflight();
