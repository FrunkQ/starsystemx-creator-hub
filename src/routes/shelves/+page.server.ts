// THE V4 SHELVES (D-98; tags design 5.7, TG15): packs by kind, campaigns, and - visibly apart - the
// fan-made, unofficial shelf for packs and campaigns made for somebody else's setting.
import type { PageServerLoad } from './$types';
import { error } from '@sveltejs/kit';
import { db } from '$lib/server/db';
import { V4_CARD_COLUMNS, type V4Card } from '$lib/server/v4';
import { SHELVES, shelfOf, cleanContains, containsLabel, CONTAINS, PLUMBING } from '$lib/v4/read';
import { tolerantSelect } from '$lib/server/tolerant';
import { CARD_COLUMNS, CARD_OPTIONAL, orderCards, type CardRow } from '$lib/server/cards';
import { V3_CONTAINS, V3_SHELF_SIZE, cleanSearch, matchesSearch } from '$lib/shelves';
import * as ledger from '$lib/server/ledger';
import { loadGates } from '$lib/server/config';
import { frontOf } from '$lib/v4/covers';
import { POSTCARDS_FROM, CLEAR_STAMP_BYTES } from '$lib/v4/postcards';
import { v4Shown } from '$lib/server/v4upload';

export const load: PageServerLoad = async ({ platform, setHeaders, url, locals }) => {
  const env = platform?.env;
  if (!env?.SUPABASE_URL) throw error(500, 'not configured');
  const sb = db(env);
  // ONE CARD PER LISTING (push to the store design 12.3, PH1; D-110): a pack's versions and a
  // campaign's revisions share a page, so the shelf shows the newest of each, linking to that page.
  // `listing_id` and `revision` exist once 0048 has run; before, packs group by their id alone.
  // THE ADMIN SWITCH (D-114): with SSE4 hidden, the shelves show only V3 to everyone but admins.
  // A display setting only: links, downloads and the app's routes still work.
  const gates = await loadGates(sb).catch(() => null);
  const showV4 = gates ? v4Shown(gates, locals.viewer) : locals.viewer?.role === 'admin';
  const { data, error: failed } = !showV4 ? { data: [], error: null } : await tolerantSelect<unknown[]>(
    [...V4_CARD_COLUMNS.split(',').map((c) => c.trim()), 'holds'], ['listing_id', 'revision', 'holds'],
    (cols) => sb.from('v4_items').select(cols).eq('state', 'public').order('created_at', { ascending: false }).limit(300)
  );
  // A FAILED READ IS NOT AN EMPTY SHELF (27 Nov 2026): it showed "Nothing on the shelves yet" and
  // cached that for a minute. An error page carries no public cache header, so nothing keeps it.
  if (failed) {
    console.error('shelves query failed', failed.message);
    throw error(503, 'The shelves could not be read right now.');
  }
  const all = (data ?? []) as unknown as (V4Card & { listing_id?: string | null; revision?: number | null; holds?: Record<string, number> | null })[];
  const listingIds = [...new Set(all.map((r) => r.listing_id).filter((x): x is string => !!x))];
  const { data: listingRows } = listingIds.length
    ? await sb.from('v4_listings').select('id, slug, state, title, summary, cover_sha256').in('id', listingIds)
    : { data: [] };
  const listingOf = new Map((listingRows ?? []).map((l) => [l.id, l]));
  // A listing's cover on its card, only once the review ledger has approved it (D-111).
  const shownCovers = await ledger.approvedOnly(sb, (listingRows ?? []).map((l) => l.cover_sha256).filter((x): x is string => !!x)).catch(() => new Set<string>());
  // The cover's screen (D-113), applied on the shelf as on the page; the store's card is already drawn
  // in its screen. Before 0050 there is none.
  const coverShas = [...shownCovers];
  const { data: screenRows, error: noScreen } = coverShas.length
    ? await sb.from('v4_listing_pictures').select('listing_id, sha256, screen, source').in('sha256', coverShas)
    : { data: [], error: null };
  // The store's own card prints its title, so it is never a front cover (D-125).
  const cardShas = new Set(noScreen ? [] : ((screenRows ?? []) as { sha256: string; source: string }[]).filter((p) => p.source === 'card').map((p) => p.sha256));
  const screenOf = new Map(noScreen ? [] : ((screenRows ?? []) as { listing_id: string; sha256: string; screen: string | null; source: string }[]).map((p) => [p.listing_id + p.sha256, p.source === 'card' ? null : p.screen]));
  // Each pack's first clear postcard (D-126), for a listing whose maker chose no front.
  const { data: cardRows } = listingIds.length
    ? await sb.from('v4_listing_pictures').select('listing_id, sha256').in('listing_id', listingIds).gte('position', POSTCARDS_FROM).gte('bytes', CLEAR_STAMP_BYTES).order('position').limit(1000)
    : { data: [] };
  const shownCards = await ledger.approvedOnly(sb, (cardRows ?? []).map((p) => p.sha256)).catch(() => new Set<string>());
  const postcardOf = new Map<string, string>();
  for (const p of cardRows ?? []) if (shownCards.has(p.sha256) && !postcardOf.has(p.listing_id)) postcardOf.set(p.listing_id, '/asset/' + p.sha256);
  const seen = new Set<string>();
  const rows: (V4Card & { href: string; revision?: number | null; cover: string | null; coverScreen: string | null })[] = [];
  for (const r of all) {
    const l = r.listing_id ? listingOf.get(r.listing_id) : undefined;
    if (l && l.state !== 'public') continue; // its maker took the whole listing off the shelf
    const key = r.listing_id ?? (r.kind === 'pack' ? 'pack:' + r.pack_id : 'item:' + r.id);
    if (seen.has(key)) continue;
    seen.add(key);
    const href = l ? '/l/' + l.slug : r.kind === 'pack' && r.pack_id ? '/l/' + r.pack_id : '/v/' + r.slug;
    const cover = l?.cover_sha256 && shownCovers.has(l.cover_sha256) && !cardShas.has(l.cover_sha256) ? '/asset/' + l.cover_sha256 : null;
    rows.push({ ...r, title: l?.title ?? r.title, summary: l?.summary ?? r.summary, href, cover, coverScreen: l && cover ? screenOf.get(l.id + l.cover_sha256) ?? null : null });
  }
  const ids = [...new Set(rows.map((r) => r.creator_id))];
  const { data: people } = ids.length ? await sb.from('creators').select('id, handle, display_name').in('id', ids) : { data: [] };
  const who = new Map((people ?? []).map((p) => [p.id, p.display_name ?? p.handle]));
  const cards = rows.map((r) => {
    const creator = who.get(r.creator_id) ?? null;
    return { ...r, creator, shelf: r.kind === 'pack' ? shelfOf(r.pack_kinds) : 'campaign', front: frontOf({ ...r, creator }, r.cover, (r as { listing_id?: string | null }).listing_id ? postcardOf.get((r as { listing_id?: string | null }).listing_id!) ?? null : null) };
  });

  // THE "CONTAINS" FILTER (example-packs note, question 6): one row of choices, read from what the
  // listed packs actually carry, and it narrows every shelf at once. Only what is present is offered.
  const tally = new Map<string, number>();
  // Plumbing is never a choice (D-113); what SSE4 counted joins in, under the V3 pills' names.
  const carried = (c: { provides?: Record<string, number> | null; holds?: Record<string, number> | null }) =>
    new Set([...Object.keys(c.provides ?? {}).filter((s) => !PLUMBING.has(s)), ...Object.keys(c.holds ?? {})]);
  for (const c of cards) for (const slug of carried(c)) tally.set(slug, (tally.get(slug) ?? 0) + 1);
  const order = Object.keys(CONTAINS);
  const rank = (k: string) => (order.includes(k) ? order.indexOf(k) : order.length);
  const choices = [...tally.entries()].sort(([a], [b]) => rank(a) - rank(b) || a.localeCompare(b))
    .map(([slug, packs]) => ({ slug, label: containsLabel(slug), packs }));
  // The V3 maps' own "contains" pills, offered beside the packs' (a fixed list, so no extra read).
  for (const t of V3_CONTAINS) if (!choices.some((c) => c.slug === t.slug || c.slug === t.slug.replace(/-/g, '_'))) choices.push({ slug: t.slug, label: t.label, packs: 0 });
  const rawContains = url.searchParams.get('contains');
  const v3Tag = V3_CONTAINS.find((t) => t.slug === rawContains) ?? null;
  const contains = cleanContains(rawContains) ?? v3Tag?.slug ?? null;
  // ONE SEARCH FOR EVERY SHELF (SP17): titles and summaries, V4 here in the Worker (the V4 rows are
  // already in hand), V3 in the database the way Browse does it.
  const q = cleanSearch(url.searchParams.get('q'));
  const shown = cards.filter((c) => (!contains || carried(c).has(contains.replace(/-/g, '_'))) && matchesSearch(q, c.title + ' ' + c.front.title, (c.summary ?? '') + ' ' + c.front.line));

  // THE V3 LIBRARY AS TWO SHELVES (SP17, store packs design 9.6): "Starmaps (V3)" and "Systems (V3)",
  // read from `systems` as it is, nothing moved or rewritten. A short shelf each, most loved first,
  // with the rest on Browse, which keeps its full filters. A V3 map's "contains" is its derived pills.
  const v3Shelf = async (kind: 'starmap' | 'system') => {
    const { data: rows, error: e } = await tolerantSelect<CardRow[]>(CARD_COLUMNS, CARD_OPTIONAL, (cols) => {
      let query = sb.from('systems').select(cols).eq('state', 'public').eq('visibility', 'public').eq('kind', kind);
      if (contains) query = query.contains('auto_tags', [contains]);
      if (q) query = query.or('title.ilike.%' + q + '%,blurb.ilike.%' + q + '%');
      return orderCards(query, 'loved').limit(V3_SHELF_SIZE + 1);
    });
    if (e) { console.error('v3 shelf query failed', e.message); return { items: [] as CardRow[], more: false, failed: true }; }
    const list = rows ?? [];
    return { items: list.slice(0, V3_SHELF_SIZE), more: list.length > V3_SHELF_SIZE, failed: false };
  };
  // A slug only V4 packs can carry (calendars, ship styles) narrows the V3 shelves to nothing, and
  // asking the database for that would be a wasted read.
  const v3Possible = !contains || V3_CONTAINS.some((t) => t.slug === contains);
  const none = { items: [] as CardRow[], more: false, failed: false };
  const [starmaps, systems] = v3Possible ? await Promise.all([v3Shelf('starmap'), v3Shelf('system')]) : [none, none];
  const browse = (kind: string) => '/browse?kind=' + kind + (contains ? '&tag=' + contains : '') + (q ? '&q=' + encodeURIComponent(q) : '');

  const own = shown.filter((c) => !c.fan_setting);
  // What an admin sees with SSE4 hidden is not what the public sees, so it is never cached for them.
  setHeaders({ 'cache-control': locals.viewer ? 'private, no-store' : 'public, max-age=60' });
  return {
    shelves: [
      ...SHELVES.map((s) => ({ id: s.id, title: s.title, blurb: s.blurb, items: own.filter((c) => c.shelf === s.id) })),
      { id: 'campaign', title: 'Campaigns', blurb: 'Whole SSE4 campaigns to open and play.', items: own.filter((c) => c.kind === 'campaign') }
    ],
    fan: shown.filter((c) => !!c.fan_setting),
    v3: [
      { id: 'v3-starmap', title: 'Starmaps (V3)', blurb: 'Whole star maps made in Star System Explorer 3. SSE4 opens them too.', ...starmaps, all: browse('starmap') },
      { id: 'v3-system', title: 'Systems (V3)', blurb: 'Single star systems made in Star System Explorer 3.', ...systems, all: browse('system') }
    ],
    q,
    choices,
    contains: contains ? { slug: contains, label: v3Tag?.label ?? containsLabel(contains) } : null
  };
};
