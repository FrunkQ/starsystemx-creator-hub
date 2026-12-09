// TAKE A LISTING OFF THE SHELF, OR PUT IT BACK (design section 11). Its files stay served.
import type { RequestHandler } from './$types';
import { json } from '@sveltejs/kit';
import { db } from '$lib/server/db';
import { whyNotContributing } from '$lib/server/auth';
import { setListingShelf } from '$lib/server/listing';
import * as audit from '$lib/server/audit';

export const POST: RequestHandler = async ({ params, platform, locals, request }) => {
  const env = platform?.env;
  if (!env) return json({ ok: false, message: 'not configured' }, { status: 500 });
  const blocked = whyNotContributing(locals.viewer);
  if (blocked) return json({ ok: false, message: blocked }, { status: 401 });
  const body = (await request.json().catch(() => ({}))) as { on?: unknown };
  const sb = db(env);
  const r = await setListingShelf(sb, locals.viewer!.id, params.slug, body.on === true);
  if (!r.ok) return json({ ok: false, message: r.message }, { status: r.status });
  await audit.record(sb, locals.viewer!.id, body.on === true ? 'v4.listing-return' : 'v4.listing-withdraw', 'v4_listing:' + params.slug);
  return json({ ok: true, state: r.state });
};
