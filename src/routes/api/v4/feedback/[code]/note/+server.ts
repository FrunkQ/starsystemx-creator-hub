// An answer under one of the sender's own reports (D-116). Tars carries it to the GitHub issue on his next run.
// POST { body }  ->  { ok }
import type { RequestHandler } from './$types';
import { json } from '@sveltejs/kit';
import { db } from '$lib/server/db';
import { loadGates } from '$lib/server/config';
import { addNote, whoMaySend } from '$lib/server/feedback';

export const POST: RequestHandler = async ({ request, platform, locals, params }) => {
  const env = platform?.env;
  if (!env) return json({ ok: false, code: 'not-configured', message: 'not configured' }, { status: 500 });
  const refused = whoMaySend(locals.viewer);
  if (refused) return json({ ok: false, ...refused }, { status: refused.status });
  const body = (await request.json().catch(() => null)) as { body?: unknown } | null;
  const sb = db(env);
  const out = await addNote(sb, await loadGates(sb), locals.viewer!, params.code, body?.body);
  return json(out, { status: out.ok ? 200 : out.status, headers: { 'cache-control': 'no-store' } });
};
