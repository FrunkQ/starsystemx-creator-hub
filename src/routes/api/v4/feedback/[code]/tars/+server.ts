// TARS WRITES BACK (D-116): the issue he filed, the state and bin it stands at, his new replies (by GitHub comment
// id, each kept once), and which of the explorer's answers he has carried to GitHub.
// POST { repo?, number?, state?, bin?, replies?: [{ id, body, at }], carried?: [note id] }  ->  { ok, changed }
import type { RequestHandler } from './$types';
import { json } from '@sveltejs/kit';
import { db } from '$lib/server/db';
import { isTarsOrOwner, tarsUpdate } from '$lib/server/feedback';

export const POST: RequestHandler = async ({ request, platform, locals, params }) => {
  const env = platform?.env;
  if (!env) return json({ ok: false, message: 'not configured' }, { status: 500 });
  if (!isTarsOrOwner(locals.viewer)) return json({ ok: false, code: 'not-tars', message: 'Only Tars or the owner writes back to a report.' }, { status: 403 });
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== 'object') return json({ ok: false, code: 'not-json', message: 'One JSON document.' }, { status: 400 });
  const out = await tarsUpdate(db(env), params.code, body);
  return json(out, { status: out.ok ? 200 : out.status, headers: { 'cache-control': 'no-store' } });
};
