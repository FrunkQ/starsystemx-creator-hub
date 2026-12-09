// "ASK FOR REMOVAL" (PH5, design section 11): the maker files a request to the owner, who alone removes.
import type { RequestHandler } from './$types';
import { json } from '@sveltejs/kit';
import { db } from '$lib/server/db';
import { whyNotContributing } from '$lib/server/auth';
import { askForRemoval } from '$lib/server/listing';
import * as audit from '$lib/server/audit';

export const POST: RequestHandler = async ({ params, platform, locals, request }) => {
  const env = platform?.env;
  if (!env) return json({ ok: false, message: 'not configured' }, { status: 500 });
  const blocked = whyNotContributing(locals.viewer);
  if (blocked) return json({ ok: false, message: blocked }, { status: 401 });
  const body = (await request.json().catch(() => ({}))) as { reason?: unknown; item?: unknown };
  const sb = db(env);
  const r = await askForRemoval(sb, locals.viewer!.id, params.slug, String(body.reason ?? ''), typeof body.item === 'string' ? body.item : null);
  if (!r.ok) return json({ ok: false, message: r.message }, { status: r.status });
  await audit.record(sb, locals.viewer!.id, 'v4.ask-removal', 'v4_listing:' + params.slug);
  return json({ ok: true, message: 'Sent to the owner. The listing stays as it is until they act.' });
};
