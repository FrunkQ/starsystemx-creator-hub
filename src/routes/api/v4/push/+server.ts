// PUSH FROM THE APP (SSE4 push to the store design 12.1 and 12.2, PH2; D-110). JSON, because SvelteKit's
// cross-site check refuses a multipart form from another origin, and the app calls from its own address
// (cors.ts, hooks.server.ts) with its device pairing token. The same gates as the web upload: account
// state, the new-account wait, the daily allowance (one push counts once, at release) and size.
//
// Body: { files: [{ name, base64, fingerprint?, holds?, sketch? }], listing?: { title?, summary?, licence?, fanSetting?, screen?,
// whatChanged? }, pictures?: [{ base64, mime, for?, caption?, cover?, file? }], attest: true, release?: true }
// Answer: { ok, push: { id, expiresAt, state } | null, items, problems }. With release: true and no
// problems it is released in the same call.
import type { RequestHandler } from './$types';
import { json } from '@sveltejs/kit';
import { db } from '$lib/server/db';
import { loadGates } from '$lib/server/config';
import { checkPreflight } from '$lib/server/gates';
import { whyNotContributing } from '$lib/server/auth';
import { gatesForTier } from '$lib/server/entitlements';
import { stagePush, releasePush, fromBase64, MAX_PUSH_BYTES, MAX_PUSH_FILES, type PushFileIn, type PushPictureIn } from '$lib/server/push';
import { MAX_PICTURES, MAX_PICTURE_BYTES } from '$lib/v4/picture';
import { ATTESTATION_TEXT_VERSION } from '$lib/attestation';
import { loadSite } from '$lib/server/site';
import { agentPushProblems } from '$lib/server/agent';

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const bad = (status: number, code: string, message: string) => json({ ok: false, code, message, push: null, items: [], problems: [message] }, { status });

export const POST: RequestHandler = async ({ request, platform, locals, url }) => {
  const env = platform?.env;
  if (!env) return bad(500, 'not-configured', 'not configured');
  const viewer = locals.viewer;
  const blocked = whyNotContributing(viewer);
  if (blocked) return bad(401, 'sign-in', blocked);

  // Base64 is four bytes for three: room for the files, the pictures and the JSON around them.
  const limit = Math.ceil((MAX_PUSH_BYTES + MAX_PICTURES * MAX_PICTURE_BYTES) * 4 / 3) + 1024 * 1024;
  if (Number(request.headers.get('content-length') ?? 0) > limit) return bad(413, 'too-big', 'That push is larger than one push may be.');
  const body = await request.json().catch(() => null);
  if (!isObj(body)) return bad(400, 'not-json', 'A push is one JSON document.');
  if (body.attest !== true) return bad(400, 'attest', 'Please confirm the rights statement first (attest: true).');
  // An agent's key (D-115) adds files and versions; it never changes a listing's cover or card screen.
  if (viewer!.agent) {
    const refused = agentPushProblems(body);
    if (refused.length) return json({ ok: false, code: 'agent', message: refused[0], push: null, items: [], problems: refused }, { status: 400 });
  }

  const filesRaw = Array.isArray(body.files) ? body.files : [];
  if (!filesRaw.length) return bad(400, 'no-file', 'A push needs at least one file.');
  if (filesRaw.length > MAX_PUSH_FILES) return bad(400, 'too-many', `A push holds up to ${MAX_PUSH_FILES} files.`);
  const files: PushFileIn[] = [];
  for (const [i, f] of filesRaw.entries()) {
    const bytes = isObj(f) ? fromBase64(f.base64) : null;
    if (!bytes) return bad(400, 'bad-file', `File ${i + 1} is not base64.`);
    files.push({ name: isObj(f) && typeof f.name === 'string' ? f.name : `file ${i + 1}`, bytes, fingerprint: isObj(f) && typeof f.fingerprint === 'string' ? f.fingerprint : null, holds: isObj(f) ? f.holds : undefined, sketch: isObj(f) ? f.sketch : undefined });
  }
  const picturesRaw = Array.isArray(body.pictures) ? body.pictures : [];
  const pictures: PushPictureIn[] = [];
  for (const [i, p] of picturesRaw.slice(0, MAX_PICTURES + 1).entries()) {
    const bytes = isObj(p) ? fromBase64(p.base64) : null;
    if (!bytes || !isObj(p)) return bad(400, 'bad-picture', `Picture ${i + 1} is not base64.`);
    pictures.push({ bytes, mime: p.mime, for: p.for, caption: p.caption, cover: p.cover, file: p.file, auto: p.auto, look: p.look, screen: p.screen });
  }

  const sb = db(env);
  const { data: me } = await sb.from('creators').select('account_tier').eq('id', viewer!.id).maybeSingle();
  const gates = gatesForTier(await loadGates(sb), (me?.account_tier as 'free' | 'pro') ?? 'free');
  const refusal = await checkPreflight(sb, gates, viewer!, Math.max(...files.map((f) => f.bytes.length)), false);
  if (refusal) return bad(429, refusal.code, refusal.message);

  const siteUrl = (await loadSite(sb, url)).url;
  const staged = await stagePush(env, sb, viewer!, {
    files, pictures, listing: isObj(body.listing) ? body.listing : {}, maxBytes: gates.max_bundle_bytes,
    attestationVersion: ATTESTATION_TEXT_VERSION, siteUrl
  });
  if (!staged.ok) {
    const { status, ...rest } = staged;
    return json(rest, { status });
  }
  if (body.release !== true) return json(staged);

  const released = await releasePush(env, sb, viewer!, staged.push.id, siteUrl);
  if (!released.ok) {
    const { status, ...rest } = released;
    return json({ ...rest, push: staged.push, items: staged.items, problems: [rest.message] }, { status });
  }
  return json({ ok: true, push: released.push, items: staged.items, released: released.items, problems: [] });
};
