// READ BACK A PUSH (PH2): its maker sees the preview stage answered, and whether it was released or lapsed.
import type { RequestHandler } from './$types';
import { json } from '@sveltejs/kit';
import { db } from '$lib/server/db';
import { readPush } from '$lib/server/push';

export const GET: RequestHandler = async ({ params, platform, locals }) => {
  const env = platform?.env;
  if (!env) return json({ ok: false, message: 'not configured' }, { status: 500 });
  if (!locals.viewer) return json({ ok: false, message: 'Sign in first.' }, { status: 401 });
  const r = await readPush(db(env), locals.viewer, params.id);
  if (!r.ok) return json({ ok: false, message: r.message }, { status: r.status });
  return json(r, { headers: { 'cache-control': 'no-store' } });
};
