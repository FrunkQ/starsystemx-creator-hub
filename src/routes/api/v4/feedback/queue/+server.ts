// TARS'S QUEUE (D-116): reports to file on GitHub, answers to carry there, and filed reports still moving. Read with
// his agent key (hooks.server.ts lets it reach this route) or by the owner signed in.
import type { RequestHandler } from './$types';
import { json } from '@sveltejs/kit';
import { db } from '$lib/server/db';
import { loadGates } from '$lib/server/config';
import { isTarsOrOwner, tarsQueue } from '$lib/server/feedback';

export const GET: RequestHandler = async ({ platform, locals }) => {
  const env = platform?.env;
  if (!env) return json({ ok: false, message: 'not configured' }, { status: 500 });
  if (!isTarsOrOwner(locals.viewer)) return json({ ok: false, code: 'not-tars', message: 'Only Tars or the owner reads the report queue.' }, { status: 403 });
  const sb = db(env);
  return json({ ok: true, ...(await tarsQueue(sb, await loadGates(sb))) }, { headers: { 'cache-control': 'no-store' } });
};
