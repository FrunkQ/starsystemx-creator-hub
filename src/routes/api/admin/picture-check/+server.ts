// Tars's look at new pictures (D-129, server/pictureCheck.ts). Called by the Worker's own clock after the outbox, or
// by an admin. The same door as the outbox route: a request that never crossed the edge is the Worker itself (D-33).
import type { RequestHandler } from './$types';
import { json, error } from '@sveltejs/kit';
import { db } from '$lib/server/db';
import { loadGates } from '$lib/server/config';
import { loadSite } from '$lib/server/site';
import { isAdmin } from '$lib/server/auth';
import { runPictureCheck } from '$lib/server/pictureCheck';

export const POST: RequestHandler = async ({ platform, locals, request, url }) => {
  const env = platform?.env;
  if (!env) throw error(500, 'not configured');
  const internal = !platform?.cf && !request.headers.get('cf-connecting-ip');
  const cronKey = (env as unknown as { CRON_SECRET?: string }).CRON_SECRET;
  const isCron = !!cronKey && request.headers.get('x-cron-key') === cronKey;
  if (!internal && !isCron && !isAdmin(locals.viewer)) throw error(404, 'Not found');

  const sb = db(env);
  const [gates, site] = await Promise.all([loadGates(sb), loadSite(sb, url)]);
  return json({ ok: true, ...(await runPictureCheck(env, sb, gates, site.url)) });
};
