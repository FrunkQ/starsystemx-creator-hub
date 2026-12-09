// PUBLISH AN SSE4 CAMPAIGN OR PACK (D-98). One JSON file: a campaign save or a pack manifest.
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
import { publishV4 } from '$lib/server/v4';
import { stagePush, releasePush } from '$lib/server/push';
import { ATTESTATION_TEXT_VERSION } from '$lib/attestation';
import { cleanSetting } from '$lib/fanWork';
import { loadSite } from '$lib/server/site';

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
  const siteUrl = (await loadSite(sb, url)).url;
  // ONE PATH FOR EVERY PUBLISH (D-110): the web upload is a push of one file, staged and released at
  // once, so it lands on a listing like a push from the app. Before 0048 runs it publishes the old way.
  const staged = await stagePush(env, sb, viewer!, {
    files: [{ name: file.name, bytes, fingerprint: (form.get('fingerprint') as string | null)?.trim() || null }], pictures: [],
    listing: { title: form.get('title'), summary: form.get('summary'), fanSetting: form.get('fanSetting') },
    maxBytes: gates.max_bundle_bytes, attestationVersion: ATTESTATION_TEXT_VERSION, siteUrl
  });
  if (staged.ok) {
    const released = await releasePush(env, sb, viewer!, staged.push.id, siteUrl);
    if (!released.ok) return json({ ok: false, code: released.code, message: released.message }, { status: released.status });
    const first = released.items[0];
    return json({ ok: true, slug: first?.slug, listing: first?.listing, kind: staged.items[0]?.kind });
  }
  if (staged.code !== 'not-ready') {
    const problems = staged.items[0]?.problems ?? staged.problems;
    return json({ ok: false, code: staged.code, message: problems.length === 1 ? problems[0] : staged.message + ' ' + problems.join(' '), problems }, { status: staged.status });
  }

  const result = await publishV4(env, sb, viewer!, bytes, {
    maxBytes: gates.max_bundle_bytes,
    fanSetting: cleanSetting(form.get('fanSetting')),
    attestationVersion: ATTESTATION_TEXT_VERSION,
    title: form.get('title') as string | null,
    summary: form.get('summary') as string | null,
    siteUrl,
    fingerprint: form.get('fingerprint') as string | null
  });
  if (!result.ok) {
    const { status, ...body } = result;
    return json(body, { status });
  }
  return json(result);
};
