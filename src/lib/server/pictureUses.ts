// WHERE A PICTURE IS USED, AND BY WHOM. A picture is bytes, so its uploader is found through what uses it: an SSE4
// listing (its pictures and postcards), a map's screenshots, or a map's own bundle. Batched: five reads whatever the
// number of pictures.
import type { Db } from './database.types';

export interface PictureUse {
  /** What the page is: 'listing' is SSE4, the others are SSE3 maps. */
  where: 'listing' | 'map';
  title: string;
  href: string;
  caption: string | null;
  creatorId: string;
}

const CHUNK = 60; // PostgREST puts the list in the address, which has a limit.

export async function usesOf(sb: Db, hashes: string[]): Promise<Map<string, PictureUse[]>> {
  const out = new Map<string, PictureUse[]>();
  const add = (sha: string, use: PictureUse) => out.set(sha, [...(out.get(sha) ?? []), use]);
  const unique = [...new Set(hashes)];
  for (let i = 0; i < unique.length; i += CHUNK) {
    const part = unique.slice(i, i + CHUNK);
    const [{ data: pics }, { data: shots }, { data: art }] = await Promise.all([
      sb.from('v4_listing_pictures').select('sha256, listing_id, caption').in('sha256', part),
      sb.from('system_screenshots').select('sha256, system_id, caption').in('sha256', part),
      sb.from('system_assets').select('sha256, system_id').in('sha256', part)
    ]);
    const listingIds = [...new Set((pics ?? []).map((p) => p.listing_id))];
    const systemIds = [...new Set([...(shots ?? []), ...(art ?? [])].map((s) => s.system_id))];
    const [{ data: listings }, { data: systems }] = await Promise.all([
      listingIds.length ? sb.from('v4_listings').select('id, slug, title, creator_id').in('id', listingIds) : { data: [] as { id: string; slug: string; title: string; creator_id: string }[] },
      systemIds.length ? sb.from('systems').select('id, slug, title, creator_id').in('id', systemIds) : { data: [] as { id: string; slug: string; title: string; creator_id: string }[] }
    ]);
    const listing = new Map((listings ?? []).map((l) => [l.id, l]));
    const system = new Map((systems ?? []).map((s) => [s.id, s]));
    for (const p of pics ?? []) {
      const l = listing.get(p.listing_id);
      if (l) add(p.sha256, { where: 'listing', title: l.title, href: '/l/' + l.slug, caption: p.caption, creatorId: l.creator_id });
    }
    for (const s of [...(shots ?? []), ...(art ?? []).map((a) => ({ ...a, caption: null }))]) {
      const m = system.get(s.system_id);
      if (m) add(s.sha256, { where: 'map', title: m.title, href: '/s/' + m.slug, caption: s.caption, creatorId: m.creator_id });
    }
  }
  return out;
}
