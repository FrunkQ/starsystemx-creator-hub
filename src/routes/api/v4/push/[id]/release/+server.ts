// RELEASE A STAGED PUSH (PH2): every file public in one database transaction, or none.
import type { RequestHandler } from './$types';
import { json } from '@sveltejs/kit';
import { db } from '$lib/server/db';
import { whyNotContributing } from '$lib/server/auth';
import { releasePush } from '$lib/server/push';
import { loadSite } from '$lib/server/site';

export const POST: RequestHandler = async ({ params, platform, locals, url }) => {
  const env = platform?.env;
  if (!env) return json({ ok: false, message: 'not configured' }, { status: 500 });
  const blocked = whyNotContributing(locals.viewer);
  if (blocked) return json({ ok: false, code: 'sign-in', message: blocked }, { status: 401 });
  const sb = db(env);
  const r = await releasePush(env, sb, locals.viewer!, params.id, (await loadSite(sb, url)).url);
  if (!r.ok) {
    const { status, ...rest } = r;
    return json(rest, { status });
  }
  return json(r);
};
