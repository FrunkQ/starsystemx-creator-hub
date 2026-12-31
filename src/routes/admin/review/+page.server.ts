import type { PageServerLoad } from './$types';
import { error } from '@sveltejs/kit';
import { db } from '$lib/server/db';
import * as ledger from '$lib/server/ledger';
import { isStaff, isAdmin } from '$lib/server/auth';
import { loadGates } from '$lib/server/config';
import { usesOf } from '$lib/server/pictureUses';
import { trialSummary } from '$lib/server/pictureCheck';

export const load: PageServerLoad = async ({ platform, locals }) => {
  const env = platform?.env;
  if (!env) throw error(500, 'not configured');
  if (!isStaff(locals.viewer)) throw error(404, 'Not found');

  const sb = db(env);
  // TWO LISTS, ONE PAGE (D-78). What is waiting, and what went out on trust without anybody
  // looking - the owner's condition for pre-approval was that he still sees it and can still
  // withdraw it, so it is on the same page rather than tucked somewhere else.
  // And a third since D-129: what Tars let out, with the same power to take it down.
  const [all, pre, passed, gates] = await Promise.all([ledger.queue(sb, 60), ledger.preApproved(sb, 30), ledger.passedByTars(sb, 30), loadGates(sb)]);
  const tars = await trialSummary(env, sb, gates);
  const owner = isAdmin(locals.viewer);
  // A LOCKED picture never becomes a card: no preview, no thumbnail, no name (D-129).
  const queue = all.filter((q) => !q.locked_at);
  const locks = all.filter((q) => q.locked_at);
  if (!all.length && !pre.length && !passed.length) return { cards: [], preApproved: [], passed: [], locked: [], tars, owner };

  // The claims and uses are looked up for BOTH lists in one read each: two round trips whatever the
  // length, rather than two per card.
  const hashes = [...all, ...pre, ...passed].map((q) => q.sha256 as string);

  // THE REVIEW CARD SHOWS THE IMAGE BESIDE THE CREATOR'S OWN LICENCE CLAIM (design 6.4), which
  // lets one pass judge two things at once: is this acceptable content, and is that attribution
  // plausible? A stock photo credited "my own work, CC0" is a different problem from an
  // uncredited one, and only this view makes it visible.
  const [{ data: claims }, { data: uses }, where] = await Promise.all([
    sb.from('asset_claims').select('sha256, title, credit, license, source_url, no_provenance, cc_by_breach')
      .in('sha256', hashes),
    sb.from('system_assets').select('sha256, system_id, bundle_path, systems(slug, title, creator_id)')
      .in('sha256', hashes),
    // SSE4 listings and map screenshots, which `system_assets` does not hold.
    usesOf(sb, hashes)
  ]);

  const claimsBy = new Map<string, any[]>();
  for (const c of claims ?? []) {
    if (!claimsBy.has(c.sha256)) claimsBy.set(c.sha256, []);
    claimsBy.get(c.sha256)!.push(c);
  }
  // ============================================================================================
  // WHO UPLOADED IT (owner, 2026-09-10: *"Images review page need user details on it so we know WHO
  // is doing it."*).
  //
  // It is not on the asset - an asset is BYTES, and the same bytes can arrive on four maps from
  // four people, which is the whole reason the ledger keys on the hash. So the person is reached
  // through the maps that use it, and a card can honestly name more than one.
  //
  // ONE BATCHED READ. A card is one query for the queue, one for the claims, one for the uses and
  // one for the people - not one per card, which at sixty cards is sixty round trips inside a 10ms
  // budget (D-53).
  // ============================================================================================
  const creatorIds = [...new Set([...where.values()].flat().map((u) => u.creatorId))];
  const { data: people } = creatorIds.length
    ? await sb.from('creators').select('id, handle, display_name, role, state').in('id', creatorIds)
    : { data: [] as any[] };
  const personBy = new Map((people ?? []).map((p: any) => [p.id, p]));

  const placesOf = (hash: string) => (where.get(hash) ?? []).map((u) => ({
    where: u.where, title: u.title, href: u.href, caption: u.caption,
    // The uploader, beside the page it is on, because "who" and "where" are one question here.
    uploader: personBy.get(u.creatorId) ?? null
  }));

  // NAMED EXPLICITLY rather than generic. A generic parameter looked tidier and the spread through
  // it came out as `{claims, uses, filename}` on the far side - every field of the row silently
  // dropped, because the load's inferred return type does not carry the type variable across.
  // Writing the shape down is duller and survives the round trip to the page.
  const decorate = (q: ledger.QueueRow) => ({
    ...q,
    claims: claimsBy.get(q.sha256) ?? [],
    uses: placesOf(q.sha256),
    /** The path inside the bundle - which is the closest thing an asset has to a filename. */
    filename: ((uses ?? []).find((u: any) => u.sha256 === q.sha256)?.bundle_path as string | undefined) ?? null
  });

  return {
    cards: queue.map(decorate),
    /** Already usable, nobody has looked. Withdrawing one is an ordinary ban. */
    preApproved: pre.map(decorate),
    /** Out on Tars's word (D-129). */
    passed: passed.map(decorate),
    /** Locked: who and where only. */
    locked: locks.map((q) => ({ sha256: q.sha256, locked_at: q.locked_at, uses: placesOf(q.sha256).map((u) => ({ ...u, caption: null })) })),
    tars,
    owner
  };
};
