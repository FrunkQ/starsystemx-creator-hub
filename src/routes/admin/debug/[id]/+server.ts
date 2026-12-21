// Download one debug upload. Admin only, and the ONLY way these bytes ever leave the hub.
import type { RequestHandler } from './$types';
import { error } from '@sveltejs/kit';
import { db } from '$lib/server/db';
import { downloadHeaders } from '$lib/server/debugUploads';

export const GET: RequestHandler = async ({ params, platform, locals }) => {
  const env = platform?.env;
  if (!env) throw error(500, 'not configured');
  // 404 rather than 403: a non-admin should not learn that this id exists.
  if (locals.viewer?.role !== 'admin') throw error(404, 'not found');

  const { data } = await db(env).from('debug_uploads')
    .select('filename, storage_key').eq('id', params.id).maybeSingle();
  if (!data) throw error(404, 'not found');

  const object = await env.HUB_BUNDLES.get(data.storage_key);
  if (!object) throw error(404, 'not found');

  // The filename came from an anonymous stranger, so it is scrubbed to a safe set rather than trusted into a
  // header, and the file is never the real content type (a stored XSS against the one account that matters).
  return new Response(object.body, { headers: downloadHeaders(data.filename) });
};
