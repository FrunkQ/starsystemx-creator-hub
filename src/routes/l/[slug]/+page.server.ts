// A LISTING'S PAGE (push to the store design 12.3, PH1 and PH5; D-110): one page per pack and per
// campaign, holding every version or revision. A pack's page is at its pack id.
import type { PageServerLoad, Actions } from './$types';
import { error, fail } from '@sveltejs/kit';
import { db } from '$lib/server/db';
import { isStaff, whyNotContributing } from '$lib/server/auth';
import { loadSite } from '$lib/server/site';
import { loadListing, pictureUrl, pagePictureUrl, askForRemoval, setListingShelf } from '$lib/server/listing';
import { isServed } from '$lib/server/v4';
import { whatItHolds } from '$lib/v4/read';
import * as audit from '$lib/server/audit';
import { loadRequires } from '$lib/server/requires';
import { frontOf, officialCover, wholeSentences } from '$lib/v4/covers';
import { ensureCard, ensurePostcards } from '$lib/server/pictures';
import { isPostcard, CLEAR_STAMP_BYTES } from '$lib/v4/postcards';

export const load: PageServerLoad = async ({ platform, params, locals, url }) => {
  const env = platform?.env;
  if (!env?.SUPABASE_URL) throw error(500, 'not configured');
  const sb = db(env);
  const staff = isStaff(locals.viewer);
  let view = await loadListing(sb, params.slug, locals.viewer, staff);
  if (!view) throw error(404, 'Not found');
  const site = await loadSite(sb, url);
  // A listing published before cards existed gets its card on first look (D-111).
  if (!view.provisional && !view.pictures.some((p) => p.source === 'card') && await ensureCard(env, sb, view.listing.id, new URL(site.url).host)) {
    view = (await loadListing(sb, params.slug, locals.viewer, staff)) ?? view;
  }
  // A pack published before the store read postcards gets them on first look (D-126), and the owner's own that were
  // left waiting are let through (D-128). Never from a branch's preview
  // copy (workers.dev): it shares the live database, so a look there would change the live store before the merge.
  if (!url.hostname.endsWith('.workers.dev') && !view.provisional && view.newest?.id === view.listing.newest_item_id && view.newest?.provides?.postcard_sets
    && (!view.pictures.some((p) => isPostcard(p) && p.item_id === view!.newest!.id) || view.pictures.some((p) => isPostcard(p) && p.state === 'waiting')) && await ensurePostcards(env, sb, view.listing.id)) {
    view = (await loadListing(sb, params.slug, locals.viewer, staff)) ?? view;
  }
  const mine = locals.viewer?.id === view.listing.creator_id;
  // Versions an agent pushed for the maker say so, by the agent's name ("pushed by Tars", D-115).
  const agentIds = [...new Set(view.items.map((i) => i.pushed_by).filter((x): x is string => !!x))];
  const { data: agents } = agentIds.length
    ? await sb.from('creators').select('id, handle, display_name').in('id', agentIds)
    : { data: [] as { id: string; handle: string; display_name: string | null }[] };
  const pushedBy: Record<string, string> = Object.fromEntries((agents ?? []).map((a) => [a.id, a.display_name || a.handle]));
  // Ships first, then parts, then everything else by key.
  const rank = (k: string) => (k === 'designs' ? 0 : k === 'palette' ? 1 : 2);
  // THE FRONT (D-126): the picture its maker chose, then the opener, then the first clear postcard.
  const opener = view.listing.kind === 'pack' ? officialCover(view.listing.key) : null;
  const shown = view.pictures.filter((p) => p.state === 'shown' && p.source !== 'card' && !p.thing_id);
  const chosen = shown.find((p) => p.sha256 === view!.listing.cover_sha256) ?? null;
  const postcard = shown.find((p) => isPostcard(p) && p.bytes >= CLEAR_STAMP_BYTES) ?? null;
  const frontSha = chosen?.sha256 ?? (opener ? null : postcard?.sha256 ?? null);
  const front = frontOf({ ...(view.newest ?? {}), kind: view.listing.kind, title: view.listing.title, pack_id: view.listing.kind === 'pack' ? view.listing.key : null }, frontSha ? pictureUrl(site.url, frontSha) : null);
  const contents = [...view.contents].sort((a, b) => rank(a.key) - rank(b.key) || a.key.localeCompare(b.key) || (a.name ?? a.thing_id).localeCompare(b.name ?? b.thing_id));
  return {
    view: { ...view, contents },
    mine, staff, signedIn: !!locals.viewer, pushedBy,
    requires: view.listing.kind === 'pack' ? await loadRequires(sb, view.newest?.requires) : null,
    opener, front, frontSha,
    summary: wholeSentences(view.listing.summary),
    cover: front.image ? new URL(front.image, site.url).href : view.cover ? pictureUrl(site.url, view.cover) : null,
    pictures: view.pictures.map((p) => ({ ...p, postcard: isPostcard(p), url: pagePictureUrl(site.url, p) })),
    newestLine: view.newest ? whatItHolds(view.newest, 99) || null : null,
    served: view.items.filter((i) => isServed(i.state)).map((i) => i.slug),
    metaUrl: `${site.url}/api/v4/listing/${view.listing.slug}`,
    newestMetaUrl: view.newest ? `${site.url}/api/v4/${view.newest.slug}` : null
  };
};

export const actions: Actions = {
  shelf: async ({ request, platform, locals, params }) => {
    const env = platform?.env;
    if (!env || !locals.viewer) throw error(404, 'Not found');
    const blocked = whyNotContributing(locals.viewer);
    if (blocked) return fail(403, { message: blocked });
    const on = String((await request.formData()).get('on') ?? '') === '1';
    const sb = db(env);
    const r = await setListingShelf(sb, locals.viewer.id, params.slug, on);
    if (!r.ok) return fail(r.status, { message: r.message });
    await audit.record(sb, locals.viewer.id, on ? 'v4.listing-return' : 'v4.listing-withdraw', 'v4_listing:' + params.slug);
    return { done: on ? 'Back on the shelf.' : 'Off the shelf. Every version is still served at its address, so campaigns that use them keep working.' };
  },
  removal: async ({ request, platform, locals, params }) => {
    const env = platform?.env;
    if (!env || !locals.viewer) throw error(404, 'Not found');
    const blocked = whyNotContributing(locals.viewer);
    if (blocked) return fail(403, { message: blocked });
    const form = await request.formData();
    const sb = db(env);
    const r = await askForRemoval(sb, locals.viewer.id, params.slug, String(form.get('reason') ?? ''), (form.get('item') as string | null) || null);
    if (!r.ok) return fail(r.status, { message: r.message });
    await audit.record(sb, locals.viewer.id, 'v4.ask-removal', 'v4_listing:' + params.slug);
    return { done: 'Sent to the owner. The listing stays as it is until they act.' };
  }
};
