// Admin-issued one-shot upload links, for collecting a broken save from a user.
//
// See db/migrations/0013 for why this bypasses the whole pipeline and what bounds it instead.
// The short version: a file that crashes the parser can only be collected by a path that does not
// parse it - so nothing here reads, hashes, indexes or publishes anything. It stores bytes.
import type { Db } from './database.types';
import { sha256Hex } from '$lib/bundle/hash';
import { savedFileName } from '$lib/bundle/contract';
import type { HubEnv } from './db';
import type { Gates } from './config';
import { standingOf, allowanceFor, type Standing } from './standing';
import * as r2 from './r2';

const enc = new TextEncoder();

export const debugKey = (id: string) => 'debug/' + id;

function randomToken(): string {
  const b = crypto.getRandomValues(new Uint8Array(24));
  return [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
}

/**
 * Create a link.
 *
 * THE TOKEN IS STORED AS WELL AS HASHED (0038, D-74), so an admin can copy it again while the link
 * is still live. Lookup is unchanged and still goes through `token_hash`; the plaintext is there to
 * show the person who is about to send it. It is CLEARED the moment the link is spent.
 */
export async function createInvite(
  sb: Db, adminId: string, note: string, ttlHours: number
): Promise<{ id: string; token: string; expiresAt: string }> {
  const token = randomToken();
  const id = crypto.randomUUID();
  const expiresAt = new Date(Date.now() + ttlHours * 3600 * 1000).toISOString();

  const { error } = await sb.from('debug_invites').insert({
    id,
    token_hash: await sha256Hex(enc.encode(token)),
    token,
    created_by: adminId,
    note: note.slice(0, 200) || null,
    expires_at: expiresAt
  });
  if (error) throw new Error('could not create a debug link: ' + error.message);
  return { id, token, expiresAt };
}

/** The invite behind a token, if it is still usable. Null for unknown, expired or already used. */
export async function usableInvite(sb: Db, token: string) {
  if (!/^[0-9a-f]{48}$/.test(token)) return null;
  const { data } = await sb.from('debug_invites')
    .select('id, note, expires_at, used_at')
    .eq('token_hash', await sha256Hex(enc.encode(token)))
    .maybeSingle();

  // Unknown, spent and expired are ONE answer. Distinguishing them tells a guesser when they have
  // found something real, which is the only thing guessing could achieve.
  if (!data || data.used_at || Date.parse(data.expires_at) < Date.now()) return null;
  return data;
}

/**
 * Store the file and spend the link.
 *
 * The bytes are written to R2 under `debug/` and NOTHING else happens to them - no parse, no hash
 * into the asset ledger, no facets, no queue. They are evidence, not content.
 */
export async function acceptUpload(
  env: HubEnv, sb: Db,
  invite: { id: string }, filename: string, note: string, bytes: Uint8Array
): Promise<void> {
  const id = crypto.randomUUID();

  await env.HUB_BUNDLES.put(debugKey(id), bytes as unknown as ArrayBuffer, {
    httpMetadata: { contentType: 'application/octet-stream' }
  });

  const { error } = await sb.from('debug_uploads').insert({
    id,
    invite_id: invite.id,
    filename: filename.slice(0, 200) || 'upload',
    byte_size: bytes.length,
    user_note: note.slice(0, 1000) || null,
    storage_key: debugKey(id)
  });
  if (error) throw new Error('could not record that upload: ' + error.message);

  // Spend the link only AFTER the file is safely stored, or a failed write would burn it and the
  // person would have nothing to try again with.
  // Spent, and the token goes with it (D-74). A dead link that still shows a token invites somebody
  // to try it, and one write does both so the two can never disagree.
  await sb.from('debug_invites')
    .update({ used_at: new Date().toISOString(), token: null }).eq('id', invite.id);
}

/**
 * Push a PUBLISHED map into the debug store for diagnosis (D-81).
 *
 * ============================================================================================
 * The owner: *"Be able to push from 'main site' into Debug if there is a problem with it."*
 *
 * It is the same destination as a one-shot link, reached from the other side. A link is for a file
 * the hub does not have; this is for one it already stores and somebody has just found fault with -
 * usually a map that has been put on hold (D-79), where the next question is "what is actually
 * wrong with it" and the file is right there.
 *
 * NO INVITE ROW. `invite_id` is nullable and stays null: nothing was sent to anybody and no link
 * was spent, so inventing an invite to satisfy a foreign key would put a fiction in the record of
 * how a file arrived. A null there means exactly what it should - this one came from inside.
 *
 * THE BYTES ARE COPIED, NOT REFERENCED. The debug store's whole promise is that what a diagnostician
 * looks at is what arrived, and it is deleted on its own schedule (30 days). Pointing at the live
 * bundle instead would mean the evidence changed the moment the creator uploaded a new version -
 * which is precisely when somebody is most likely to be looking at it.
 * ============================================================================================
 */
export async function pushMapToDebug(
  env: HubEnv, sb: Db, systemId: string, slug: string, note: string
): Promise<{ ok: true; id: string } | { ok: false; message: string }> {
  const stored = await r2.getBundle(env, systemId);
  if (!stored) return { ok: false, message: 'The stored file for that map is missing.' };

  const bytes = new Uint8Array(await stored.arrayBuffer());
  const id = crypto.randomUUID();

  await env.HUB_BUNDLES.put(debugKey(id), bytes as unknown as ArrayBuffer, {
    httpMetadata: { contentType: 'application/octet-stream' }
  });

  const { error } = await sb.from('debug_uploads').insert({
    id,
    invite_id: null,
    // From the bytes, not assumed (D-83): a map saved without pictures is a bare .json.
    filename: savedFileName(slug, bytes),
    byte_size: bytes.length,
    user_note: note.slice(0, 1000) || null,
    storage_key: debugKey(id)
  });
  if (error) return { ok: false, message: 'could not record it: ' + error.message };

  return { ok: true, id };
}

// ============================================================================================
// PRIVATE FILES FROM SIGNED-IN EXPLORERS (D-118, migration 0055).
//
// Alex, 21 Dec 2026: keep the anonymous one-shot link "like now", but "have it availbale to logged in users - 'trusted
// users' is a role on teh site too... so we can fast track those". So a signed-in explorer may send a file into the
// SAME store without a link: from the site's "Send a file privately" page, or from SSE4's Report sheet with the device
// key it already holds, optionally tied to one of their own reports so Tars sees it beside that report.
//
// Everything the store promised still holds: the bytes are not parsed, hashed, indexed or published; only an admin,
// and Tars for a file on a report, can open them; they are kept for debug_retention_days. The explorer can see the
// list of what they sent and delete any of it.
//
// FAST TRACK: a trusted explorer (creators.trusted, 0039) may send more a day and bigger files, and their files are
// marked `on_trust` so they come first for Tars and are marked on the admin page. Limits are config rows (0055).
// ============================================================================================

/**
 * How many private files a day, and how big, for this explorer: ordinary, trusted, or priority (stage-2 trusted, D-119).
 * `true`/`false` is read as trusted or not.
 */
export function fileAllowance(
  gates: Pick<Gates, 'debug_files_per_user_per_day' | 'trusted_debug_files_per_user_per_day' | 'priority_debug_files_per_user_per_day' | 'debug_user_max_bytes' | 'trusted_debug_user_max_bytes'>,
  standing: boolean | Standing
): { perDay: number; maxBytes: number } {
  const s: Standing = typeof standing === 'boolean' ? { trusted: standing, priority: false } : standing;
  return {
    perDay: allowanceFor(s, gates.debug_files_per_user_per_day, gates.trusted_debug_files_per_user_per_day, gates.priority_debug_files_per_user_per_day),
    // 100 MB is a Workers request ceiling, so priority shares the trusted size rather than a bigger one.
    maxBytes: s.trusted ? Math.max(gates.debug_user_max_bytes, gates.trusted_debug_user_max_bytes) : gates.debug_user_max_bytes
  };
}

export type FileRefusal = { status: number; code: string; message: string };

/** A private file as its sender sees it. */
export interface MyFile { id: string; name: string; size: number; sent: string; report: string | null; fastTracked: boolean }

const dayAgo = () => new Date(Date.now() - 24 * 36e5).toISOString();

/** Whether this explorer is trusted (fast-tracked); a priority supporter is stage-2 trusted (D-119). */
export async function isTrusted(sb: Db, viewerId: string): Promise<boolean> {
  return (await standingOf(sb, viewerId)).trusted;
}

/**
 * Keep a private file from a signed-in explorer, after the switch, the daily allowance and the size, and only on a
 * report of their own. Who may send is checked by the caller (feedback.ts `whoMaySend`, the same rule as reports).
 */
export async function sendPrivateFile(
  env: HubEnv, sb: Db, gates: Gates, viewer: { id: string },
  input: { filename: string; note: string; bytes: Uint8Array; code?: string | null }
): Promise<{ ok: true; file: MyFile } | ({ ok: false } & FileRefusal)> {
  if (!gates.debug_uploads_enabled) return { ok: false, status: 503, code: 'off', message: 'Explorers is not taking files just now.' };
  const standing = await standingOf(sb, viewer.id);
  const trusted = standing.trusted;
  const allow = fileAllowance(gates, standing);
  if (!input.bytes.length) return { ok: false, status: 400, code: 'empty', message: 'That file is empty.' };
  if (input.bytes.length > allow.maxBytes) {
    return { ok: false, status: 413, code: 'too-big', message: `That file is larger than the ${Math.round(allow.maxBytes / 1048576)} MB you may send.` };
  }

  const { count, error: countErr } = await sb.from('debug_uploads').select('id', { count: 'exact', head: true })
    .eq('uploader_id', viewer.id).gte('uploaded_at', dayAgo());
  // No uploader_id column: 0055 has not been run yet, so nothing can be tied to anybody. Refuse rather than store a
  // file nobody could later find or delete.
  if (countErr) return { ok: false, status: 503, code: 'not-ready', message: 'Explorers is not taking files from accounts yet.' };
  if ((count ?? 0) >= allow.perDay) {
    return { ok: false, status: 429, code: 'daily-limit', message: `That is today's ${allow.perDay} files from this account. Send the next one tomorrow.` };
  }

  let reportId: string | null = null;
  const code = input.code?.trim() || null;
  if (code) {
    const { data: r } = await sb.from('feedback_reports').select('id, reporter_id').eq('code', code).maybeSingle();
    // Someone else's report and no report are the same answer.
    if (!r || (r as { reporter_id: string }).reporter_id !== viewer.id) {
      return { ok: false, status: 404, code: 'not-found', message: 'No report of yours has that code.' };
    }
    reportId = (r as { id: string }).id;
  }

  const id = crypto.randomUUID();
  await env.HUB_BUNDLES.put(debugKey(id), input.bytes as unknown as ArrayBuffer, {
    httpMetadata: { contentType: 'application/octet-stream' }
  });
  const sent = new Date().toISOString();
  const name = input.filename.slice(0, 200) || 'upload';
  const { error } = await sb.from('debug_uploads').insert({
    id, invite_id: null, filename: name, byte_size: input.bytes.length, user_note: input.note.slice(0, 1000) || null,
    storage_key: debugKey(id), uploaded_at: sent, uploader_id: viewer.id, report_id: reportId, on_trust: trusted
  });
  if (error) {
    // No row, no bytes: an object nobody can list is an unredacted campaign nobody can delete.
    await env.HUB_BUNDLES.delete(debugKey(id));
    return { ok: false, status: 500, code: 'not-kept', message: 'The file could not be kept just now. Try again in a minute.' };
  }
  return { ok: true, file: { id, name, size: input.bytes.length, sent, report: code, fastTracked: trusted } };
}

type FileRow = { id: string; filename: string; byte_size: number; uploaded_at: string; report_id: string | null; on_trust: boolean; user_note?: string | null };

/** The explorer's own private files, newest first. Empty until 0055 runs. */
export async function myFiles(sb: Db, viewerId: string): Promise<MyFile[]> {
  const { data, error } = await sb.from('debug_uploads').select('id, filename, byte_size, uploaded_at, report_id, on_trust')
    .eq('uploader_id', viewerId).order('uploaded_at', { ascending: false }).limit(50);
  if (error || !data) return [];
  const rows = data as unknown as FileRow[];
  const ids = [...new Set(rows.flatMap((r) => (r.report_id ? [r.report_id] : [])))];
  const { data: reps } = ids.length ? await sb.from('feedback_reports').select('id, code').in('id', ids) : { data: [] };
  const codeOf = new Map(((reps ?? []) as { id: string; code: string }[]).map((r) => [r.id, r.code]));
  return rows.map((r) => ({ id: r.id, name: r.filename, size: r.byte_size, sent: r.uploaded_at, report: r.report_id ? codeOf.get(r.report_id) ?? null : null, fastTracked: !!r.on_trust }));
}

/** Delete one of the explorer's own files, bytes first. False when they have no file of that id. */
export async function deleteMyFile(env: HubEnv, sb: Db, viewerId: string, id: string): Promise<boolean> {
  const { data } = await sb.from('debug_uploads').select('storage_key').eq('id', id).eq('uploader_id', viewerId).maybeSingle();
  const key = (data as { storage_key?: string } | null)?.storage_key;
  if (!key) return false;
  await env.HUB_BUNDLES.delete(key);
  await sb.from('debug_uploads').delete().eq('id', id).eq('uploader_id', viewerId);
  return true;
}

/** A private file as Tars sees it beside a report. */
export interface ReportFile { id: string; name: string; size: number; at: string; note: string | null; fast_tracked: boolean }

/** The files on each of these reports, fast-tracked first then oldest first. Empty until 0055 runs. */
export async function filesForReports(sb: Db, reportIds: string[]): Promise<Map<string, ReportFile[]>> {
  const out = new Map<string, ReportFile[]>();
  if (!reportIds.length) return out;
  const { data, error } = await sb.from('debug_uploads').select('id, filename, byte_size, uploaded_at, report_id, on_trust, user_note')
    .in('report_id', reportIds).order('uploaded_at', { ascending: true });
  if (error || !data) return out;
  for (const r of data as unknown as FileRow[]) {
    if (!r.report_id) continue;
    const list = out.get(r.report_id) ?? [];
    list.push({ id: r.id, name: r.filename, size: r.byte_size, at: r.uploaded_at, note: r.user_note ?? null, fast_tracked: !!r.on_trust });
    out.set(r.report_id, list);
  }
  for (const list of out.values()) list.sort((a, b) => Number(b.fast_tracked) - Number(a.fast_tracked) || a.at.localeCompare(b.at));
  return out;
}

/** The R2 keys of every file an explorer sent, so deleting their account deletes the bytes too. */
export async function storageKeysOf(sb: Db, viewerId: string): Promise<string[]> {
  const { data, error } = await sb.from('debug_uploads').select('storage_key').eq('uploader_id', viewerId);
  if (error || !data) return [];
  return (data as { storage_key: string }[]).map((r) => r.storage_key);
}

/**
 * Whether this file may be opened by Tars: only one that belongs to a report (D-118). Everything else in the store
 * (link uploads, admin pushes, files on no report) stays admin only.
 */
export async function fileForTars(sb: Db, id: string): Promise<{ filename: string; storage_key: string } | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const { data, error } = await sb.from('debug_uploads').select('filename, storage_key, report_id').eq('id', id).maybeSingle();
  const row = data as { filename: string; storage_key: string; report_id?: string | null } | null;
  if (error || !row?.report_id) return null;
  return { filename: row.filename, storage_key: row.storage_key };
}

/** A safe download name: the filename came from a stranger, so never trusted into a header. */
export const safeDownloadName = (name: string) => name.replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 100) || 'debug-upload';

/** The headers every download of a debug file carries: never rendered, never cached, never indexed. */
export const downloadHeaders = (name: string): Record<string, string> => ({
  'content-type': 'application/octet-stream',
  'content-disposition': 'attachment; filename="' + safeDownloadName(name) + '"',
  'cache-control': 'no-store, private',
  'x-content-type-options': 'nosniff',
  'x-robots-tag': 'noindex, nofollow'
});
