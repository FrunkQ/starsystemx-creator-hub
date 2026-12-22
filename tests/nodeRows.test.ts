// A map's objects come out of Postgres once per reading of the file (D-120).
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { nodeRowsOf, nodeRowsKey, SETTLE_MS } from '../src/lib/server/nodeRows';

const T0 = Date.parse('2026-12-01T00:00:00Z');
const at = (ms: number) => new Date(T0 + ms).toISOString();
const LATER = T0 + SETTLE_MS * 10;

function world(rows: unknown[] = [{ node_id: 'a', name: 'Sol', snippet: { massKg: 1 } }], error: unknown = null) {
  let reads = 0;
  const store = new Map<string, string>();
  const query = { select: () => query, eq: () => query, order: async () => { reads++; return { data: error ? null : rows, error }; } };
  return {
    sb: { from: () => query } as never,
    env: { HUB_BUNDLES: {
      get: async (k: string) => (store.has(k) ? { json: async () => JSON.parse(store.get(k)!) } : null),
      put: async (k: string, v: string) => { store.set(k, v); }
    } } as never,
    store, reads: () => reads
  };
}

describe('nodeRowsOf', () => {
  it('reads Postgres once, then serves the same rows from R2', async () => {
    const w = world();
    const first = await nodeRowsOf(w.env, w.sb, { id: 'm', reindexed_at: at(0) }, undefined, LATER);
    expect(w.reads()).toBe(2); // bodies and constructs
    const again = await nodeRowsOf(w.env, w.sb, { id: 'm', reindexed_at: at(0) }, undefined, LATER);
    expect(w.reads()).toBe(2);
    expect(again).toEqual(first);
  });
  it('reads again when the map has been uploaded or re-indexed, over the same key', async () => {
    const w = world();
    await nodeRowsOf(w.env, w.sb, { id: 'm', reindexed_at: at(0) }, undefined, LATER);
    await nodeRowsOf(w.env, w.sb, { id: 'm', reindexed_at: at(1000) }, undefined, LATER);
    expect(w.reads()).toBe(4);
    expect([...w.store.keys()]).toEqual([nodeRowsKey('m')]);
  });
  it('keeps nothing while an upload may still be writing, nor an empty, failed or unstamped read', async () => {
    const fresh = world();
    await nodeRowsOf(fresh.env, fresh.sb, { id: 'm', reindexed_at: at(0) }, undefined, T0 + 1000);
    expect(fresh.store.size).toBe(0);
    for (const w of [world([]), world([], { message: 'timeout' })]) {
      await nodeRowsOf(w.env, w.sb, { id: 'm', reindexed_at: at(0) }, undefined, LATER);
      expect(w.store.size).toBe(0);
    }
    const never = world();
    await nodeRowsOf(never.env, never.sb, { id: 'm', reindexed_at: null }, undefined, LATER);
    expect(never.store.size).toBe(0);
  });
  it('the map page reads its objects this way, and deleting a map or an account deletes the copy', () => {
    const page = readFileSync('src/routes/s/[slug]/+page.server.ts', 'utf8');
    expect(page).toContain('nodeRowsOf(env, sb, system');
    expect(page).not.toMatch(/from\('(bodies|constructs)'\)/);
    expect(readFileSync('src/lib/server/accounts.ts', 'utf8').match(/delete\(nodeRowsKey\(/g)).toHaveLength(2);
  });
});
