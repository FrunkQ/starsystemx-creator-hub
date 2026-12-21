// PRIVATE FILES FROM SIGNED-IN EXPLORERS (D-118, server/debugUploads.ts). SSE4's Report sheet calls this from its own
// address with its device pairing key (cors.ts app routes), like the report itself.
//
// POST  ?name=<file name>&code=<report code, optional>&note=<optional>, body = the file's raw bytes
//       (application/octet-stream: a cross-origin multipart POST would be refused by SvelteKit's form check)
//       ->  { ok, file: { id, name, size, sent, report, fastTracked } }
// GET   ->  { ok, files: [...] }  (the sender's own)
//
// The bytes are kept, not read: no parse, no hash, nothing published. Only an admin, and Tars for a file on a report,
// can open them.
import type { RequestHandler } from './$types';
import { json } from '@sveltejs/kit';
import { db } from '$lib/server/db';
import { loadGates } from '$lib/server/config';
import { whoMaySend } from '$lib/server/feedback';
import { sendPrivateFile, myFiles, fileAllowance } from '$lib/server/debugUploads';
import { standingOf } from '$lib/server/standing';

const noStore = { 'cache-control': 'no-store' };

export const POST: RequestHandler = async ({ request, platform, locals, url }) => {
  const env = platform?.env;
  if (!env) return json({ ok: false, code: 'not-configured', message: 'not configured' }, { status: 500 });
  const refused = whoMaySend(locals.viewer);
  if (refused) return json({ ok: false, ...refused }, { status: refused.status, headers: noStore });
  const sb = db(env);
  const gates = await loadGates(sb);
  // Refuse an oversized file before reading it, when the client says how big it is.
  const { maxBytes } = fileAllowance(gates, await standingOf(sb, locals.viewer!.id));
  if (Number(request.headers.get('content-length') ?? 0) > maxBytes) {
    return json({ ok: false, code: 'too-big', message: `That file is larger than the ${Math.round(maxBytes / 1048576)} MB you may send.` }, { status: 413, headers: noStore });
  }
  const bytes = new Uint8Array(await request.arrayBuffer());
  const sent = await sendPrivateFile(env, sb, gates, locals.viewer!, {
    filename: url.searchParams.get('name') ?? 'upload',
    note: url.searchParams.get('note') ?? '',
    code: url.searchParams.get('code'),
    bytes
  });
  if (!sent.ok) return json(sent, { status: sent.status, headers: noStore });
  return json(sent, { headers: noStore });
};

export const GET: RequestHandler = async ({ platform, locals }) => {
  const env = platform?.env;
  if (!env) return json({ ok: false, code: 'not-configured', message: 'not configured' }, { status: 500 });
  const refused = whoMaySend(locals.viewer);
  if (refused && (refused.code === 'sign-in' || refused.code === 'agent-key')) return json({ ok: false, ...refused }, { status: refused.status, headers: noStore });
  return json({ ok: true, files: await myFiles(db(env), locals.viewer!.id) }, { headers: noStore });
};
