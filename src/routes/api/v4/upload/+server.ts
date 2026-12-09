// PUBLISH AN SSE4 CAMPAIGN OR PACK (D-98). Older route: the share page now posts every file to
// /api/upload, which sends SSE4 files to the same publish (D-114). One JSON file: a campaign save or a pack manifest.
//
// The same gates as a V3 upload (account state, size, the new-account wait, the daily allowance) and
// the same attestation; a pack for a named setting carries the same fan-work statement (D-61).
import type { RequestHandler } from './$types';
import { json, error } from '@sveltejs/kit';
import { db } from '$lib/server/db';
import { loadGates } from '$lib/server/config';
import { checkPreflight } from '$lib/server/gates';
import { whyNotContributing } from '$lib/server/auth';
import { gatesForTier } from '$lib/server/entitlements';
import { loadSite } from '$lib/server/site';
import { publishV4Web, v4Shown } from '$lib/server/v4upload';

export const POST: RequestHandler = async ({ request, platform, locals, url }) => {
  const env = platform?.env;
  if (!env) throw error(500, 'not configured');
  const viewer = locals.viewer;
  const blocked = whyNotContributing(viewer);
  if (blocked) return json({ ok: false, code: 'sign-in', message: blocked }, { status: 401 });

  const sb = db(env);
  const { data: me } = await sb.from('creators').select('account_tier').eq('id', viewer!.id).maybeSingle();
  const gates = gatesForTier(await loadGates(sb), (me?.account_tier as 'free' | 'pro') ?? 'free');

  const form = await request.formData();
  const file = form.get('file');
  if (!(file instanceof File)) return json({ ok: false, code: 'no-file', message: 'Choose a campaign save or a pack to upload.' }, { status: 400 });
  if (form.get('attest') !== 'on') {
    return json({ ok: false, code: 'attest', message: 'Please confirm the statement above the button first.' }, { status: 400 });
  }
  const refusal = await checkPreflight(sb, gates, viewer!, file.size, false);
  if (refusal) return json({ ok: false, ...refusal }, { status: 429 });

  const bytes = new Uint8Array(await file.arrayBuffer());
  // The same publish the one uploader uses (D-114); this route stays for older callers.
  if (!v4Shown(gates, viewer)) return json({ ok: false, code: 'v4-hidden', message: 'Sharing Star System Explorer 4 files opens soon.' }, { status: 403 });
  const siteUrl = (await loadSite(sb, url)).url;
  const r = await publishV4Web(env, sb, viewer!, gates, bytes, file.name, {
    fanSetting: form.get('fanSetting'), title: form.get('title'), summary: form.get('summary'), fingerprint: form.get('fingerprint')
  }, siteUrl);
  return json(r.body, { status: r.status });
};
