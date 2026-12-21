// AGENT ACCOUNTS (D-115, Alex 17 Dec 2026: "a way for YOU to easily add new files and versions without
// me doing it by hand... give yourself a special account... live at once").
//
// An agent account is a `creators` row with `agent_for` set (migration 0052). Nobody can sign in as
// one: it has no Supabase user, only an app key minted by the owner in the SQL editor
// (`v4_agent_key`) and revoked there (`v4_agent_revoke`), or switched off by suspending the account.
//
// IT PUBLISHES FOR ITS SPONSOR. A request carrying an agent's key is the SPONSOR as viewer (so their
// pack ids, their `sse.*` right and their listings apply, and the owner keeps every control over what
// lands), with `viewer.agent` naming the agent. Every push and item it makes is stamped `pushed_by`.
//
// ADD-ONLY, by a short allow list: the push, reading a push back, and releasing one. Every other route
// (withdraw, removal, shelf, listing pictures, account, admin, manage, comments) answers 403 before it
// runs, so the sponsor's own powers never leak through the key. Within a push it may not change a
// listing's cover or card screen; a new version updating the listing's title and summary is what any
// new version does.
import type { Db } from './database.types';
import type { Viewer } from './auth';

/** What an agent's key may reach: the push, reading a push back, its release, and the report queue (D-116). Nothing else. */
export function agentMayUse(method: string, pathname: string): boolean {
  const m = method.toUpperCase();
  if (pathname === '/api/v4/push') return m === 'POST' || m === 'OPTIONS';
  if (/^\/api\/v4\/push\/[0-9a-f-]{36}$/i.test(pathname)) return m === 'GET' || m === 'OPTIONS';
  if (/^\/api\/v4\/push\/[0-9a-f-]{36}\/release$/i.test(pathname)) return m === 'POST' || m === 'OPTIONS';
  // Tars files reports sent through Explorers on GitHub and writes back (D-116, server/feedback.ts).
  if (pathname === '/api/v4/feedback/queue') return m === 'GET' || m === 'OPTIONS';
  if (/^\/api\/v4\/feedback\/r-[0-9a-z]{7}\/tars$/.test(pathname)) return m === 'POST' || m === 'OPTIONS';
  // ...and opens a private file sent on a report, to diagnose it (D-118). Read only; never the upload.
  if (/^\/api\/v4\/feedback\/file\/[0-9a-f-]{36}$/i.test(pathname)) return m === 'GET' || m === 'OPTIONS';
  return false;
}

export const AGENT_REFUSED = 'An agent key may only publish (POST /api/v4/push and its release) and file reports (the report queue and the files on reports). Everything else needs the owner.';

/**
 * Things a push from an agent may not do, in words, or [] when it may go. The push itself is add-only
 * already (a published version never changes, 0046); these are the two listing settings a push can
 * otherwise change on an existing listing.
 */
export function agentPushProblems(body: Record<string, unknown>): string[] {
  const out: string[] = [];
  const listing = body.listing && typeof body.listing === 'object' ? body.listing as Record<string, unknown> : {};
  if (listing.screen !== undefined && listing.screen !== null) out.push('An agent may not change a listing\'s card screen; leave listing.screen out.');
  const pictures = Array.isArray(body.pictures) ? body.pictures : [];
  if (pictures.some((p) => p && typeof p === 'object' && (p as Record<string, unknown>).cover === true)) {
    out.push('An agent may not choose a listing\'s cover; send pictures without cover: true.');
  }
  return out;
}

export type KeyHolder = { id: string; handle: string; role: Viewer['role']; state: Viewer['state']; comments_seen_at?: string | null; agent_for?: string | null };

/**
 * The viewer for a creator found by an app key. A plain account is itself. An agent account is its
 * sponsor, carrying `agent`; null when either is not active (suspending the agent switches its key off).
 */
export async function viewerForKeyHolder(sb: Db, row: KeyHolder | null): Promise<Viewer | null> {
  if (!row) return null;
  const { agent_for, ...self } = row;
  if (!agent_for) return self as Viewer;
  if (row.state !== 'active') return null;
  const { data: sponsor } = await sb.from('creators')
    .select('id, handle, role, state, comments_seen_at').eq('id', agent_for).maybeSingle();
  if (!sponsor || (sponsor as KeyHolder).state !== 'active') return null;
  return { ...(sponsor as Viewer), agent: { id: row.id, handle: row.handle } };
}

/**
 * The creator an app key belongs to. `agent_for` arrives with 0052; before it runs the column is
 * missing, so the plain read stands and SSE4's own keys keep working whichever is deployed first.
 */
export async function readKeyHolder(sb: Db, creatorId: string): Promise<KeyHolder | null> {
  const withAgent = await sb.from('creators')
    .select('id, handle, role, state, comments_seen_at, agent_for').eq('id', creatorId).maybeSingle();
  if (!withAgent.error) return (withAgent.data as KeyHolder | null) ?? null;
  const plain = await sb.from('creators')
    .select('id, handle, role, state, comments_seen_at').eq('id', creatorId).maybeSingle();
  return (plain.data as KeyHolder | null) ?? null;
}
