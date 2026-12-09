// A LISTING PICTURE (PH3), by its SHA-256. Served only while a listing that may be seen shows it, so a
// staged push's pictures stay private and a removed listing's go dark.
import type { RequestHandler } from './$types';
import { error } from '@sveltejs/kit';
import { db } from '$lib/server/db';
import { pictureKey } from '$lib/server/push';

export const GET: RequestHandler = async ({ platform, params }) => {
  const env = platform?.env;
  if (!env?.SUPABASE_URL) throw error(500, 'not configured');
  if (!/^[0-9a-f]{64}$/.test(params.sha)) throw error(404, 'not found');
  const sb = db(env);
  const { data: rows } = await sb.from('v4_listing_pictures').select('mime, listing_id').eq('sha256', params.sha).limit(20);
  const ids = (rows ?? []).map((r) => r.listing_id);
  if (!ids.length) throw error(404, 'not found');
  const { data: shown } = await sb.from('v4_listings').select('id').in('id', ids).in('state', ['public', 'withdrawn']).limit(1);
  if (!(shown ?? []).length) throw error(404, 'not found');
  const obj = await env.HUB_BUNDLES.get(pictureKey(params.sha));
  if (!obj) throw error(404, 'not found');
  return new Response(obj.body as unknown as BodyInit, {
    headers: {
      'content-type': rows![0].mime, 'cache-control': 'public, max-age=86400',
      'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'"
    }
  });
};
