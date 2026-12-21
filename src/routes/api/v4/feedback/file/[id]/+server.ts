// TARS OPENS A PRIVATE FILE ON A REPORT (D-118). His agent key (hooks.server.ts, agent.ts) or the owner signed in, and
// only a file that belongs to a report: link uploads, admin pushes and files on no report stay on /admin/debug.
// Tars reads it to diagnose and never posts it anywhere public.
import type { RequestHandler } from './$types';
import { json } from '@sveltejs/kit';
import { db } from '$lib/server/db';
import { isTarsOrOwner } from '$lib/server/feedback';
import { fileForTars, downloadHeaders } from '$lib/server/debugUploads';

export const GET: RequestHandler = async ({ params, platform, locals }) => {
  const env = platform?.env;
  if (!env) return json({ ok: false, message: 'not configured' }, { status: 500 });
  if (!isTarsOrOwner(locals.viewer)) return json({ ok: false, code: 'not-tars', message: 'Only Tars or the owner opens a report\'s files.' }, { status: 403 });
  const row = await fileForTars(db(env), params.id);
  if (!row) return json({ ok: false, code: 'not-found', message: 'No file on a report has that id.' }, { status: 404 });
  const object = await env.HUB_BUNDLES.get(row.storage_key);
  if (!object) return json({ ok: false, code: 'gone', message: 'The stored file is missing.' }, { status: 404 });
  return new Response(object.body, { headers: downloadHeaders(row.filename) });
};
