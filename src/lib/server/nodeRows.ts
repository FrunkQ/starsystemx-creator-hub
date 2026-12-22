// A map's objects (its `bodies` and `constructs` rows), read from Postgres ONCE per reading of the
// file and kept in R2 after that (D-120).
//
// WHY. Every row carries its `snippet`, the whole node as the clipboard needs it, so one view of a
// map page pulled the map's entire contents out of Supabase, whose free plan allows 5 GB a month.
// R2 charges nothing for reading bytes out, and these rows change only when a map is uploaded or
// re-indexed, both of which stamp `systems.reindexed_at`. So the stamp is the copy's validity.
//
// ONE OBJECT PER MAP, overwritten when the stamp moves on, so nothing accumulates and deleting a
// map has one key to delete (accounts.ts).
import type { HubEnv } from './db';
import type { ConstructRow, Db, NodeRow, SystemRow } from './database.types';

export const nodeRowsKey = (systemId: string) => `cache/nodes/${systemId}.json`;

/**
 * An upload stamps the map BEFORE it rewrites the rows, so a view in between sees some or none of
 * them. A copy is kept only once the stamp is this old, by when the rewrite has finished.
 */
export const SETTLE_MS = 5 * 60_000;

type Subject = Pick<SystemRow, 'id' | 'reindexed_at'>;
interface Kept { stamp: string; bodies: NodeRow[]; constructs: ConstructRow[] }

export async function nodeRowsOf(
  env: Pick<HubEnv, 'HUB_BUNDLES'>, sb: Db, system: Subject,
  waitUntil?: (p: Promise<unknown>) => void, now = Date.now()
): Promise<{ bodies: NodeRow[]; constructs: ConstructRow[] }> {
  const key = nodeRowsKey(system.id);
  const stamp = system.reindexed_at;

  if (stamp) {
    try {
      const kept = await (await env.HUB_BUNDLES.get(key))?.json<Kept>();
      if (kept?.stamp === stamp) return { bodies: kept.bodies, constructs: kept.constructs };
    } catch {
      // An unreadable copy is a slower page, not a broken one: the rows are still in Postgres.
    }
  }

  // `*`, deliberately: 0015 added `distance`/`map_x`/`map_y`, and naming a column the database
  // does not have yet fails the whole select. `*` returns whatever exists.
  const [b, c] = await Promise.all([
    sb.from('bodies').select('*').eq('system_id', system.id).order('name'),
    sb.from('constructs').select('*').eq('system_id', system.id).order('name')
  ]);
  const bodies = (b.data ?? []) as NodeRow[];
  const constructs = (c.data ?? []) as ConstructRow[];

  // Never keep a failed read, an empty one, or one taken while the rows may still be being written.
  const settled = !!stamp && now - Date.parse(stamp) >= SETTLE_MS;
  if (stamp && settled && !b.error && !c.error && bodies.length + constructs.length > 0) {
    const put = env.HUB_BUNDLES.put(key, JSON.stringify({ stamp, bodies, constructs } satisfies Kept), {
      httpMetadata: { contentType: 'application/json' }
    }).then(() => undefined, (e) => console.warn('node rows not kept', e));
    if (waitUntil) waitUntil(put); else await put;
  }
  return { bodies, constructs };
}
