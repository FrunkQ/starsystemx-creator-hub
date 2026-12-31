// Lift the lock on a picture Tars stopped by mistake (D-129). The owner only: a moderator is not asked to judge this.
import type { RequestHandler } from './$types';
import { json, error } from '@sveltejs/kit';
import { db } from '$lib/server/db';
import { isAdmin } from '$lib/server/auth';
import { unlock } from '$lib/server/pictureCheck';

export const POST: RequestHandler = async ({ request, platform, locals }) => {
  const env = platform?.env;
  if (!env) throw error(500, 'not configured');
  if (!isAdmin(locals.viewer)) throw error(404, 'Not found');
  const body = (await request.json().catch(() => null)) as { hash?: unknown } | null;
  const hash = String(body?.hash ?? '').toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(hash)) return json({ ok: false }, { status: 400 });
  return (await unlock(db(env), locals.viewer.id, hash)) ? json({ ok: true }) : json({ ok: false }, { status: 404 });
};
