// REPORTS THROUGH EXPLORERS (D-116, server/feedback.ts). SSE4 calls these from its own address with its device
// pairing key (cors.ts, hooks.server.ts); the site's Your reports page uses the same functions.
//
// POST  { kind, product?, title?, what, expected?, context?, code?, follows? }  ->  { ok, report }
// GET   ->  { ok, reports: [{ code, state, stateWords, bin, number, url, notes: [...] }] }  (the sender's own)
import type { RequestHandler } from './$types';
import { json } from '@sveltejs/kit';
import { db } from '$lib/server/db';
import { loadGates } from '$lib/server/config';
import { readReport, sendReport, myReports, whoMaySend } from '$lib/server/feedback';

const noStore = { 'cache-control': 'no-store' };

export const POST: RequestHandler = async ({ request, platform, locals }) => {
  const env = platform?.env;
  if (!env) return json({ ok: false, code: 'not-configured', message: 'not configured' }, { status: 500 });
  const refused = whoMaySend(locals.viewer);
  if (refused) return json({ ok: false, ...refused }, { status: refused.status, headers: noStore });
  if (Number(request.headers.get('content-length') ?? 0) > 64 * 1024) return json({ ok: false, code: 'too-big', message: 'A report is at most 64 KB of words.' }, { status: 413 });
  const read = readReport(await request.json().catch(() => null));
  if (!read.ok) return json({ ok: false, code: 'bad-report', message: read.message }, { status: 400, headers: noStore });
  const sb = db(env);
  const sent = await sendReport(sb, await loadGates(sb), locals.viewer!, read.report);
  if (!sent.ok) return json(sent, { status: sent.status, headers: noStore });
  return json(sent, { headers: noStore });
};

export const GET: RequestHandler = async ({ platform, locals }) => {
  const env = platform?.env;
  if (!env) return json({ ok: false, code: 'not-configured', message: 'not configured' }, { status: 500 });
  const refused = whoMaySend(locals.viewer);
  // A pending or suspended explorer may still read what they sent; only a missing or agent viewer may not.
  if (refused && (refused.code === 'sign-in' || refused.code === 'agent-key')) return json({ ok: false, ...refused }, { status: refused.status, headers: noStore });
  return json({ ok: true, reports: await myReports(db(env), locals.viewer!.id) }, { headers: noStore });
};
