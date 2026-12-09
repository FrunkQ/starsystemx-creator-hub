import type { PageServerLoad, Actions } from './$types';
import { error, fail } from '@sveltejs/kit';
import { db } from '$lib/server/db';
import type { Db } from '$lib/server/database.types';
import { loadGates } from '$lib/server/config';
import * as accounts from '$lib/server/accounts';
import * as audit from '$lib/server/audit';
import { isStaff, isAdmin } from '$lib/server/auth';
import { setV4State } from '$lib/server/v4';

// Reports, and what to do about them (D-33). A picture report is settled in the review queue;
// a map report by taking the map down or dismissing it; a comment report by removing the
// comment or dismissing it. Every action closes the report, so the queue empties.
export const load: PageServerLoad = async ({ platform, locals }) => {
  const env = platform?.env;
  if (!env) throw error(500, 'not configured');
  if (!isStaff(locals.viewer)) throw error(404, 'Not found');

  const sb = db(env);
  // Reasons drive triage order, and report velocity against one creator or one hash is itself a
  // signal (design 6.5 / 6.6).
  const { data: open } = await sb.from('reports')
    .select('id, target, reason, detail, created_at, sha256, comment_id, systems(slug, title), comments(body, creator_id, removed_at)')
    .eq('state', 'open').order('created_at', { ascending: false }).limit(100);

  const ids = [...new Set((open ?? []).flatMap((r) => (r.comments?.creator_id ? [r.comments.creator_id] : [])))];
  const { data: people } = ids.length
    ? await sb.from('creators').select('id, handle').in('id', ids)
    : { data: [] as { id: string; handle: string }[] };
  const handle = new Map((people ?? []).map((p) => [p.id, p.handle]));

  // V4 ITEMS' REPORTS (D-98), settled on the item's own page, where hold and restore are. Read
  // tolerantly: before migration 0044 runs the table does not exist, and this page must still load.
  const { data: v4open } = await sb.from('v4_reports')
    .select('id, reason, detail, created_at, v4_items(slug, title)')
    .eq('state', 'open').order('created_at', { ascending: false }).limit(100);

  // "ASK FOR REMOVAL" (D-110): makers' requests to the owner, who alone removes. Before 0048 there is
  // no table, and the page loads without them.
  const { data: asks } = await sb.from('v4_removal_requests')
    .select('id, reason, created_at, listing_id, item_id, creator_id').eq('state', 'open').order('created_at', { ascending: true }).limit(100);
  const askListingIds = [...new Set((asks ?? []).map((a) => a.listing_id).filter((x): x is string => !!x))];
  const askItemIds = [...new Set((asks ?? []).map((a) => a.item_id).filter((x): x is string => !!x))];
  const [{ data: askListings }, { data: askItems }] = await Promise.all([
    askListingIds.length ? sb.from('v4_listings').select('id, slug, title, state').in('id', askListingIds) : Promise.resolve({ data: [] as { id: string; slug: string; title: string; state: string }[] }),
    askItemIds.length ? sb.from('v4_items').select('id, slug, pack_version, revision').in('id', askItemIds) : Promise.resolve({ data: [] as { id: string; slug: string; pack_version: string | null; revision?: number | null }[] })
  ]);
  const lmap = new Map((askListings ?? []).map((l) => [l.id, l]));
  const imap = new Map((askItems ?? []).map((i) => [i.id, i]));

  return {
    owner: isAdmin(locals.viewer),
    removals: (asks ?? []).map((a) => ({
      id: a.id, reason: a.reason, created_at: a.created_at,
      listing: a.listing_id ? lmap.get(a.listing_id) ?? null : null,
      item: a.item_id ? imap.get(a.item_id) ?? null : null
    })),
    v4reports: (v4open ?? []).map((r) => ({ id: r.id, reason: r.reason, detail: r.detail, created_at: r.created_at,
      item: r.v4_items ? { slug: r.v4_items.slug, title: r.v4_items.title } : null })),
    reports: (open ?? []).map((r) => ({
      id: r.id, target: r.target, reason: r.reason, detail: r.detail, created_at: r.created_at, sha256: r.sha256,
      map: r.systems ? { slug: r.systems.slug, title: r.systems.title } : null,
      comment: r.comments
        ? { body: r.comments.body, by: r.comments.creator_id ? handle.get(r.comments.creator_id) ?? null : null, removed: !!r.comments.removed_at }
        : null
    }))
  };
};

async function admin(platform: App.Platform | undefined, locals: App.Locals) {
  const env = platform?.env;
  if (!env || !isStaff(locals.viewer)) throw error(404, 'Not found');
  return { env, sb: db(env), me: locals.viewer };
}

async function openReport(sb: Db, id: string) {
  if (!/^[0-9a-f-]{36}$/.test(id)) throw error(400, 'bad id');
  const { data } = await sb.from('reports').select('id, target, system_id, comment_id').eq('id', id).eq('state', 'open').maybeSingle();
  if (!data) throw error(404, 'Not found');
  return data;
}

const settle = (sb: Db, id: string, state: 'actioned' | 'dismissed') =>
  sb.from('reports').update({ state }).eq('id', id);

async function openRemoval(sb: Db, id: string) {
  if (!/^[0-9a-f-]{36}$/.test(id)) throw error(400, 'bad id');
  const { data } = await sb.from('v4_removal_requests').select('id, listing_id, item_id').eq('id', id).eq('state', 'open').maybeSingle();
  if (!data) throw error(404, 'Not found');
  return data;
}

export const actions: Actions = {
  // THE OWNER ACTS ON "ASK FOR REMOVAL" (D-110). Removed is a state: no row and no file is deleted,
  // and the pack ids and versions stay reserved (0046).
  removeAsked: async ({ request, platform, locals }) => {
    const { sb, me } = await admin(platform, locals);
    if (!isAdmin(me)) return fail(403, { message: 'Only the owner removes.' });
    const form = await request.formData();
    const ask = await openRemoval(sb, String(form.get('id') ?? ''));
    const note = String(form.get('note') ?? '').trim().slice(0, 500) || 'asked by its maker';
    const { data: items } = ask.item_id
      ? await sb.from('v4_items').select('id, slug, state').eq('id', ask.item_id)
      : await sb.from('v4_items').select('id, slug, state').eq('listing_id', ask.listing_id ?? '');
    for (const it of items ?? []) if (it.state !== 'removed') await setV4State(sb, me.id, it, 'remove', note);
    if (!ask.item_id && ask.listing_id) await sb.from('v4_listings').update({ state: 'removed', updated_at: new Date().toISOString() }).eq('id', ask.listing_id);
    await sb.from('v4_removal_requests').update({ state: 'done', closed_at: new Date().toISOString(), closed_by: me.id, note }).eq('id', ask.id);
    await audit.record(sb, me.id, 'v4.removal-done', 'v4_removal:' + ask.id, note);
    return { done: 'Removed. Nothing was deleted: the files are no longer served and the ids stay reserved.' };
  },

  declineAsked: async ({ request, platform, locals }) => {
    const { sb, me } = await admin(platform, locals);
    if (!isAdmin(me)) return fail(403, { message: 'Only the owner decides removals.' });
    const form = await request.formData();
    const ask = await openRemoval(sb, String(form.get('id') ?? ''));
    const note = String(form.get('note') ?? '').trim().slice(0, 500) || null;
    await sb.from('v4_removal_requests').update({ state: 'declined', closed_at: new Date().toISOString(), closed_by: me.id, note }).eq('id', ask.id);
    await audit.record(sb, me.id, 'v4.removal-declined', 'v4_removal:' + ask.id, note ?? undefined);
    return { done: 'Declined. The listing stays as it is.' };
  },

  dismiss: async ({ request, platform, locals }) => {
    const { sb, me } = await admin(platform, locals);
    const report = await openReport(sb, String((await request.formData()).get('id') ?? ''));
    await settle(sb, report.id, 'dismissed');
    await audit.record(sb, me.id, 'report.dismiss', 'report:' + report.id);
    return { done: 'Dismissed.' };
  },

  takedown: async ({ request, platform, locals }) => {
    const { sb, me } = await admin(platform, locals);
    const form = await request.formData();
    const report = await openReport(sb, String(form.get('id') ?? ''));
    if (!report.system_id) return fail(400, { message: 'That report is not about a map.' });
    const { data: map } = await sb.from('systems').select('id, creator_id').eq('id', report.system_id).maybeSingle();
    if (!map) return fail(404, { message: 'The map is gone.' });
    const note = String(form.get('note') ?? '').trim().slice(0, 500) || null;
    try { await accounts.takeDownSystem(sb, await loadGates(sb), me.id, map, note); }
    catch (e) { return fail(500, { message: (e as Error).message }); }
    await settle(sb, report.id, 'actioned');
    return { done: 'Map taken down.' };
  },

  removeComment: async ({ request, platform, locals }) => {
    const { sb, me } = await admin(platform, locals);
    const report = await openReport(sb, String((await request.formData()).get('id') ?? ''));
    if (!report.comment_id) return fail(400, { message: 'That report is not about a comment.' });
    const { error: e } = await sb.from('comments')
      .update({ removed_at: new Date().toISOString(), removed_by: me.id, removed_reason: 'admin' })
      .eq('id', report.comment_id).is('removed_at', null);
    if (e) return fail(500, { message: e.message });
    await audit.record(sb, me.id, 'comment.remove', report.comment_id, 'reported');
    await settle(sb, report.id, 'actioned');
    return { done: 'Comment removed.' };
  }
};
