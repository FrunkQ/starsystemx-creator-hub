import type { PageServerLoad, Actions } from './$types';
import { error, fail } from '@sveltejs/kit';
import { db } from '$lib/server/db';
import { loadGates } from '$lib/server/config';
import { loadSite } from '$lib/server/site';
import { tolerantSelect } from '$lib/server/tolerant';
import { createInvite } from '$lib/server/debugUploads';
import * as audit from '$lib/server/audit';

type UploadRow = {
  id: string; filename: string; byte_size: number; user_note: string | null; uploaded_at: string; invite_id: string | null;
  uploader_id?: string | null; report_id?: string | null; on_trust?: boolean;
};

/** What the Links table shows. `token` is absent until 0038 runs (D-74). */
type InviteRow = {
  id: string;
  note: string | null;
  created_at: string;
  expires_at: string;
  used_at: string | null;
  token?: string | null;
};

export const load: PageServerLoad = async ({ platform, locals, url }) => {
  const env = platform?.env;
  if (!env) throw error(500, 'not configured');
  if (locals.viewer?.role !== 'admin') throw error(404, 'Not found');

  const sb = db(env);
  const gates = await loadGates(sb);

  const [{ data: invites, dropped }, { data: uploads }] = await Promise.all([
    // `token` arrives with 0038 (D-74). TOLERANT, because a push deploys before the owner runs the
    // migration and a plain select on a young column is a 500 for everybody until they do - the
    // lesson /rules taught the hard way (D-71).
    tolerantSelect<InviteRow[]>(
      ['id', 'note', 'created_at', 'expires_at', 'used_at', 'token'], ['token'],
      (cols) => sb.from('debug_invites').select(cols)
        .order('created_at', { ascending: false }).limit(20)
    ),
    // Who sent it, on which report, and whether they are trusted (0055, D-118). TOLERANT for the same reason.
    tolerantSelect<UploadRow[]>(
      ['id', 'filename', 'byte_size', 'user_note', 'uploaded_at', 'invite_id', 'uploader_id', 'report_id', 'on_trust'],
      ['uploader_id', 'report_id', 'on_trust'],
      (cols) => sb.from('debug_uploads').select(cols).order('uploaded_at', { ascending: false }).limit(50)
    )
  ]);

  const rows = uploads ?? [];
  const people = [...new Set(rows.flatMap((u) => (u.uploader_id ? [u.uploader_id] : [])))];
  const reports = [...new Set(rows.flatMap((u) => (u.report_id ? [u.report_id] : [])))];
  const [{ data: who }, { data: reps }] = await Promise.all([
    people.length ? sb.from('creators').select('id, handle').in('id', people) : Promise.resolve({ data: [] }),
    reports.length ? sb.from('feedback_reports').select('id, code, repo, issue_number').in('id', reports) : Promise.resolve({ data: [] })
  ]);
  const handleOf = new Map(((who ?? []) as { id: string; handle: string }[]).map((c) => [c.id, c.handle]));
  const reportOf = new Map(((reps ?? []) as { id: string; code: string; repo: string | null; issue_number: number | null }[]).map((r) => [r.id, r]));

  return {
    invites: invites ?? [],
    /** False until 0038 runs: the list then says a link cannot be re-copied rather than pretending. */
    canRecopy: !dropped.includes('token'),
    /** The address links are built from, so the page never has to guess at its own hostname. */
    siteUrl: (await loadSite(sb, url)).url,
    uploads: rows.map((u) => {
      const r = u.report_id ? reportOf.get(u.report_id) : undefined;
      return {
        ...u,
        // Where it came from: a link, an admin's push from a map, or a signed-in explorer (D-118).
        from: u.uploader_id ? '@' + (handleOf.get(u.uploader_id) ?? 'a former explorer') : u.invite_id ? 'a link' : 'pushed from a map',
        report: r ? { code: r.code, url: r.repo && r.issue_number ? `https://github.com/${r.repo}/issues/${r.issue_number}` : null } : null,
        fastTracked: !!u.on_trust
      };
    }),
    retentionDays: gates.debug_retention_days
  };
};

export const actions: Actions = {
  create: async ({ request, platform, locals }) => {
    const env = platform?.env;
    if (!env || locals.viewer?.role !== 'admin') throw error(404, 'Not found');

    const sb = db(env);
    const gates = await loadGates(sb);
    if (!gates.debug_uploads_enabled) return fail(400, { message: 'Debug links are switched off.' });

    const note = String((await request.formData()).get('note') ?? '');
    const invite = await createInvite(sb, locals.viewer.id, note, gates.debug_invite_ttl_hours);
    await audit.record(sb, locals.viewer.id, 'debug.invite.create', 'invite:' + invite.id, note);

    // The plaintext token is returned ONCE and never stored. If it is lost, make another.
    return { created: true, token: invite.token, expiresAt: invite.expiresAt };
  },

  remove: async ({ request, platform, locals }) => {
    const env = platform?.env;
    if (!env || locals.viewer?.role !== 'admin') throw error(404, 'Not found');

    const sb = db(env);
    const id = String((await request.formData()).get('id') ?? '');

    // Delete the BYTES first. A row without an object is a tidy-up; an object without a row is an
    // unredacted campaign nobody can see to delete.
    const { data: row } = await sb.from('debug_uploads').select('storage_key').eq('id', id).maybeSingle();
    if (row?.storage_key) await env.HUB_BUNDLES.delete(row.storage_key);
    await sb.from('debug_uploads').delete().eq('id', id);

    await audit.record(sb, locals.viewer.id, 'debug.upload.delete', 'upload:' + id);
    return { deleted: true };
  }
};
