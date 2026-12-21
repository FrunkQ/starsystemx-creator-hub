// SEND A FILE PRIVATELY (D-118). A signed-in explorer sends a save or any file into the debug store without a link,
// optionally on one of their own reports, and sees and deletes what they sent. The one-shot link (/debug/<token>)
// still works for anybody, signed in or not, exactly as before.
import type { PageServerLoad, Actions } from './$types';
import { error, fail } from '@sveltejs/kit';
import { db } from '$lib/server/db';
import { loadGates } from '$lib/server/config';
import { whoMaySend, myReports } from '$lib/server/feedback';
import { sendPrivateFile, myFiles, deleteMyFile, fileAllowance } from '$lib/server/debugUploads';
import { standingOf } from '$lib/server/standing';
import * as audit from '$lib/server/audit';

export const load: PageServerLoad = async ({ platform, locals, url, setHeaders }) => {
  const env = platform?.env;
  if (!env) throw error(500, 'not configured');
  setHeaders({ 'cache-control': 'no-store', 'x-robots-tag': 'noindex, nofollow' });
  if (!locals.viewer) return { signedIn: false as const };
  const sb = db(env);
  const gates = await loadGates(sb);
  const standing = await standingOf(sb, locals.viewer.id);
  const trusted = standing.trusted;
  const reports = await myReports(sb, locals.viewer.id);
  return {
    signedIn: true as const,
    open: gates.debug_uploads_enabled,
    why: whoMaySend(locals.viewer)?.message ?? null,
    trusted,
    allowance: fileAllowance(gates, standing),
    retentionDays: gates.debug_retention_days,
    reports: reports.map((r) => ({ code: r.code, title: r.title })),
    chosen: url.searchParams.get('report') ?? '',
    files: await myFiles(sb, locals.viewer.id)
  };
};

export const actions: Actions = {
  send: async ({ request, platform, locals }) => {
    const env = platform?.env;
    if (!env) throw error(500, 'not configured');
    const refused = whoMaySend(locals.viewer);
    if (refused) return fail(refused.status, { message: refused.message });
    const f = await request.formData();
    const file = f.get('file');
    if (!(file instanceof File) || !file.size) return fail(400, { message: 'Choose a file.' });
    const sb = db(env);
    const sent = await sendPrivateFile(env, sb, await loadGates(sb), locals.viewer!, {
      filename: file.name,
      note: String(f.get('note') ?? ''),
      code: String(f.get('report') ?? '') || null,
      bytes: new Uint8Array(await file.arrayBuffer())
    });
    if (!sent.ok) return fail(sent.status, { message: sent.message });
    return { sent: sent.file.name };
  },
  remove: async ({ request, platform, locals }) => {
    const env = platform?.env;
    if (!env) throw error(500, 'not configured');
    if (!locals.viewer || locals.viewer.agent) return fail(401, { message: 'Sign in first.' });
    const id = String((await request.formData()).get('id') ?? '');
    const sb = db(env);
    if (!(await deleteMyFile(env, sb, locals.viewer.id, id))) return fail(404, { message: 'No file of yours has that id.' });
    await audit.record(sb, locals.viewer.id, 'debug.upload.delete', 'upload:' + id, 'by its sender');
    return { removed: true };
  }
};
