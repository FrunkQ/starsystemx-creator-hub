// YOUR REPORTS (D-116): send a problem or an idea about SSE4, SSE3 or this site, and follow what Tars says, without a
// GitHub account. The same functions as the app's routes (server/feedback.ts); signed in only, because "an anonymous
// report button is a griefing tool".
import type { PageServerLoad, Actions } from './$types';
import { error, fail } from '@sveltejs/kit';
import { db } from '$lib/server/db';
import { loadGates } from '$lib/server/config';
import { readReport, sendReport, myReports, addNote, whoMaySend, reportAllowance, KIND_WORDS, PRODUCT_WORDS } from '$lib/server/feedback';

export const load: PageServerLoad = async ({ platform, locals }) => {
  const env = platform?.env;
  if (!env) throw error(500, 'not configured');
  if (!locals.viewer) return { signedIn: false as const, reports: [], kinds: KIND_WORDS, products: PRODUCT_WORDS, allowance: 0, open: false, why: null };
  const sb = db(env);
  const gates = await loadGates(sb);
  const { data: me } = await sb.from('creators').select('trusted').eq('id', locals.viewer.id).maybeSingle();
  return {
    signedIn: true as const,
    reports: await myReports(sb, locals.viewer.id),
    kinds: KIND_WORDS,
    products: PRODUCT_WORDS,
    allowance: reportAllowance(gates, !!(me as { trusted?: boolean } | null)?.trusted),
    open: gates.feedback_enabled,
    why: whoMaySend(locals.viewer)?.message ?? null
  };
};

export const actions: Actions = {
  send: async ({ request, platform, locals }) => {
    const env = platform?.env;
    if (!env) throw error(500, 'not configured');
    const refused = whoMaySend(locals.viewer);
    if (refused) return fail(refused.status, { message: refused.message });
    const f = await request.formData();
    const read = readReport({ product: f.get('product'), kind: f.get('kind'), what: f.get('what'), expected: f.get('expected'), context: f.get('context') });
    if (!read.ok) return fail(400, { message: read.message, what: String(f.get('what') ?? ''), expected: String(f.get('expected') ?? '') });
    const sb = db(env);
    const sent = await sendReport(sb, await loadGates(sb), locals.viewer!, read.report);
    if (!sent.ok) return fail(sent.status, { message: sent.message, what: read.report.what, expected: read.report.expected });
    return { sent: sent.report.code };
  },
  answer: async ({ request, platform, locals }) => {
    const env = platform?.env;
    if (!env) throw error(500, 'not configured');
    const refused = whoMaySend(locals.viewer);
    if (refused) return fail(refused.status, { message: refused.message });
    const f = await request.formData();
    const code = String(f.get('code') ?? '');
    const sb = db(env);
    const out = await addNote(sb, await loadGates(sb), locals.viewer!, code, f.get('body'));
    if (!out.ok) return fail(out.status, { message: out.message, code });
    return { answered: code };
  }
};
