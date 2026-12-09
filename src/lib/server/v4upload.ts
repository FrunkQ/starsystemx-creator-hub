// AN SSE4 FILE THROUGH THE ONE WEB UPLOADER (D-114, Alex 9 Dec 2026: "a single uploader - sse3 is
// spotted and rerouted... if those fail it could pass to SSE4"). The share page posts every file to
// /api/upload; a file that carries SSE4's own markers comes here, everything else goes through the V3
// ingest exactly as before. The web upload is a push of one file, staged and released at once
// (D-110), so it lands on a listing like a push from the app. Before 0048 it publishes the old way.
import type { Db } from './database.types';
import type { HubEnv } from './db';
import type { Viewer } from './auth';
import type { Gates } from './config';
import { publishV4 } from './v4';
import { stagePush, releasePush } from './push';
import { ATTESTATION_TEXT_VERSION } from '$lib/attestation';
import { cleanSetting } from '$lib/fanWork';

export interface V4WebFields { fanSetting: unknown; title?: unknown; summary?: unknown; fingerprint?: unknown }

/** Whether SSE4 things show on the site's pages for this viewer (D-114): the switch, or an admin. */
export const v4Shown = (gates: Pick<Gates, 'v4_shown'>, viewer: { role?: string } | null | undefined) =>
  gates.v4_shown === true || viewer?.role === 'admin';

export async function publishV4Web(env: HubEnv, sb: Db, viewer: Viewer, gates: Gates, bytes: Uint8Array, name: string,
  f: V4WebFields, siteUrl: string): Promise<{ status: number; body: Record<string, unknown> }> {
  const s = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
  const staged = await stagePush(env, sb, viewer, {
    files: [{ name, bytes, fingerprint: s(f.fingerprint) || null }], pictures: [],
    listing: { title: s(f.title) || undefined, summary: s(f.summary) || undefined, fanSetting: f.fanSetting },
    maxBytes: gates.max_bundle_bytes, attestationVersion: ATTESTATION_TEXT_VERSION, siteUrl
  });
  if (staged.ok) {
    const released = await releasePush(env, sb, viewer, staged.push.id, siteUrl);
    if (!released.ok) return { status: released.status, body: { ok: false, code: released.code, message: released.message } };
    const first = released.items[0];
    return { status: 200, body: { ok: true, v4: true, slug: first?.slug, listing: first?.listing, kind: staged.items[0]?.kind } };
  }
  if (staged.code !== 'not-ready') {
    const problems = staged.items[0]?.problems ?? staged.problems;
    return { status: staged.status, body: { ok: false, v4: true, code: staged.code, message: problems.length === 1 ? problems[0] : staged.message + ' ' + problems.join(' '), problems } };
  }
  const result = await publishV4(env, sb, viewer, bytes, {
    maxBytes: gates.max_bundle_bytes, fanSetting: cleanSetting(f.fanSetting), attestationVersion: ATTESTATION_TEXT_VERSION,
    title: s(f.title) || null, summary: s(f.summary) || null, siteUrl, fingerprint: s(f.fingerprint) || null
  });
  if (!result.ok) { const { status, ...body } = result; return { status, body: { ...body, v4: true } }; }
  return { status: 200, body: { ...result, v4: true } };
}
