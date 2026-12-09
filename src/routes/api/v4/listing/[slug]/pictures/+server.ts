// THE MAKER CHANGES A LISTING'S PICTURES (D-111): { add: [{ base64, mime, caption?, for?, auto? }],
// remove: [sha256], cover: "<sha256>" | "card", screens?: { "<sha256>"|"card": "night"|"amber"|"mono"|"green"|null } }
// (add items may carry look: "real"|"vector" and screen, D-113). No new version: the listing is not the file. Called
// by SSE4 (bearer, its own origins) and by the listing page (same origin). Answers every picture with
// its state: "shown", or "waiting" for a moderator.
import type { RequestHandler } from './$types';
import { json } from '@sveltejs/kit';
import { db } from '$lib/server/db';
import { whyNotContributing } from '$lib/server/auth';
import { changePictures, type PictureIn } from '$lib/server/pictures';
import { fromBase64 } from '$lib/server/push';
import { MAX_PICTURES, MAX_PICTURE_BYTES } from '$lib/v4/picture';

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

export const POST: RequestHandler = async ({ params, platform, locals, request, url }) => {
  const env = platform?.env;
  if (!env) return json({ ok: false, message: 'not configured' }, { status: 500 });
  const blocked = whyNotContributing(locals.viewer);
  if (blocked) return json({ ok: false, message: blocked }, { status: 401 });
  if (Number(request.headers.get('content-length') ?? 0) > Math.ceil(MAX_PICTURES * MAX_PICTURE_BYTES * 4 / 3) + 65536) {
    return json({ ok: false, message: 'Too many pictures, or too large, in one go.' }, { status: 413 });
  }
  const body = await request.json().catch(() => null);
  if (!isObj(body)) return json({ ok: false, message: 'Send one JSON document.' }, { status: 400 });
  const add: PictureIn[] = [];
  for (const [i, p] of (Array.isArray(body.add) ? body.add : []).slice(0, MAX_PICTURES + 1).entries()) {
    const bytes = isObj(p) ? fromBase64(p.base64) : null;
    if (!bytes || !isObj(p)) return json({ ok: false, message: `Picture ${i + 1} is not base64.` }, { status: 400 });
    add.push({ bytes, mime: p.mime, caption: p.caption, for: p.for, auto: p.auto, look: p.look, screen: p.screen });
  }
  const remove = (Array.isArray(body.remove) ? body.remove : []).filter((s): s is string => typeof s === 'string' && /^[0-9a-f]{64}$/.test(s));
  const cover = typeof body.cover === 'string' && (body.cover === 'card' || /^[0-9a-f]{64}$/.test(body.cover)) ? body.cover : null;
  const screens: Record<string, string | null> = {};
  if (isObj(body.screens)) for (const [k, v] of Object.entries(body.screens).slice(0, MAX_PICTURES + 1)) {
    if ((k === 'card' || /^[0-9a-f]{64}$/.test(k)) && (v === null || typeof v === 'string')) screens[k] = v as string | null;
  }
  const r = await changePictures(env, db(env), locals.viewer!, params.slug, { add, remove, cover, screens }, new URL(url.origin).host);
  if (!r.ok) return json(r, { status: r.status });
  return json(r);
};
