// THE "THIS NEEDS" PLAN, for SSE4 (store packs design section 5, SP4). Public, no account, CORS open,
// cached at the edge.
//
//   GET /api/v4/resolve?need=acme.parts@^1.2,sse.base-parts@^1
//
// Answers, before anything is fetched: for each need the highest public version that fits its
// range, with its sha256, size, licence, maker and price, and its own needs followed all the way
// down (at most 32 packs, 8 levels); then what nobody has published, by name. Bottom first, so the
// app stacks the packs in the order given. SSE4 checks every file it then fetches exactly as today
// (listing sha, header sha, its own digest).
import type { RequestHandler } from './$types';
import { json, error } from '@sveltejs/kit';
import { db } from '$lib/server/db';
import { PUBLIC_CORS, preflight } from '$lib/server/cors';
import { loadSite } from '$lib/server/site';
import { parseNeeds, plan, PLAN_MAX_PACKS, type VersionRow } from '$lib/v4/resolve';

export const GET: RequestHandler = async ({ platform, url, setHeaders }) => {
  const env = platform?.env;
  if (!env?.SUPABASE_URL) throw error(500, 'not configured');
  const { needs, bad } = parseNeeds(url.searchParams.get('need') ?? '');
  if (bad.length) throw error(400, `not a need (id@range): ${bad.slice(0, 5).join(', ')}`);
  if (!needs.length) throw error(400, 'name at least one need: ?need=maker.pack@^1');
  if (needs.length > PLAN_MAX_PACKS) throw error(400, `at most ${PLAN_MAX_PACKS} needs in one plan`);
  const sb = db(env);
  const site = await loadSite(sb, url);
  const makers = new Map<string, VersionRow['maker']>();

  const result = await plan(needs, async (id) => {
    const { data, error: e } = await sb
      .from('v4_items')
      // `*`, not a column list, so the read works before and after 0047 adds `pack_fingerprint`.
      .select('*')
      .eq('kind', 'pack')
      .eq('pack_id', id);
    if (e) throw error(503, 'could not read the shelves');
    const rows = data ?? [];
    const missingMakers = [...new Set(rows.map((r) => r.creator_id))].filter((c) => !makers.has(c));
    if (missingMakers.length) {
      const { data: people } = await sb.from('creators').select('id, handle, display_name').in('id', missingMakers);
      for (const p of people ?? []) makers.set(p.id, { name: p.display_name ?? p.handle, handle: p.handle });
    }
    return rows.map((r) => ({
      pack_id: r.pack_id ?? id, pack_version: r.pack_version ?? '', slug: r.slug, sha256: r.sha256, fingerprint: r.pack_fingerprint ?? null, byte_size: r.byte_size,
      licence: r.licence, requires: (r.requires as VersionRow['requires']) ?? [], state: r.state, maker: makers.get(r.creator_id) ?? null
    }));
  });

  setHeaders({ 'cache-control': 'public, max-age=300', ...PUBLIC_CORS });
  return json({
    generation: 'v4',
    ...result,
    packs: result.packs.map((p) => ({ ...p, url: `${site.url}/v/${p.slug}`, metaUrl: `${site.url}/api/v4/${p.slug}`, fileUrl: `${site.url}/api/v4/${p.slug}/file` }))
  });
};

export const OPTIONS: RequestHandler = async () => preflight();
