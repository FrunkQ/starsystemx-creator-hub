// A LISTING AS DATA (PH1, D-110): every version or revision, pictures, licence, built-on list and the
// newest version's contents. A pack listing's slug is its pack id. Public, read cross-origin by SSE4.
import type { RequestHandler } from './$types';
import { json } from '@sveltejs/kit';
import { db } from '$lib/server/db';
import { preflight } from '$lib/server/cors';
import { loadSite } from '$lib/server/site';
import { loadListing, pictureUrl } from '$lib/server/listing';
import { isServed } from '$lib/server/v4';

export const GET: RequestHandler = async ({ platform, params, url, setHeaders }) => {
  const env = platform?.env;
  if (!env?.SUPABASE_URL) return json({ ok: false, message: 'not configured' }, { status: 500 });
  const sb = db(env);
  const view = await loadListing(sb, params.slug, null, false);
  if (!view) return json({ ok: false, message: 'not found' }, { status: 404 });
  const site = await loadSite(sb, url);
  const { listing } = view;
  setHeaders({ 'cache-control': 'public, max-age=60' });
  return json({
    ok: true,
    kind: listing.kind,
    slug: listing.slug,
    listed: listing.state === 'public',
    title: listing.title,
    summary: listing.summary,
    licence: view.licence,
    fanSetting: listing.fan_setting,
    creator: view.maker ? { name: view.maker.display_name ?? view.maker.handle, handle: view.maker.handle } : null,
    cover: listing.cover_sha256 ? pictureUrl(site.url, listing.cover_sha256) : null,
    pictures: view.pictures.map((p) => ({ url: pictureUrl(site.url, p.sha256), mime: p.mime, width: p.width, height: p.height, for: p.thing_id, caption: p.caption })),
    newest: view.newest ? view.newest.slug : null,
    items: view.items.filter((i) => isServed(i.state)).map((i) => ({
      slug: i.slug, version: i.pack_version, revision: i.revision ?? null, sha256: i.sha256, byteSize: i.byte_size,
      fingerprint: i.pack_fingerprint ?? null, licenceId: i.licence_id ?? null, publishedAt: i.created_at,
      url: `${site.url}/api/v4/${i.slug}`, fileUrl: `${site.url}/api/v4/${i.slug}/file`
    })),
    contents: view.contents.map((c) => ({ key: c.key, id: c.thing_id, name: c.name, figures: c.figures })),
    builtOn: view.builtOn,
    builtOnThis: view.builtOnThis,
    url: `${site.url}/l/${listing.slug}`
  });
};

export const OPTIONS: RequestHandler = async () => preflight();
