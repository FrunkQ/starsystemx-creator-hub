// D-115: agent accounts. An agent's key is its sponsor publishing, stamped with the agent, and it reaches
// the push and its release and nothing else. The SQL (0052) was run against Postgres 16 when written
// (see the PR): the key's hash matches the hub's sha256 of the key, and the public API cannot call it.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { agentMayUse, agentPushProblems, viewerForKeyHolder, readKeyHolder } from '../src/lib/server/agent';
import { stagePush, releasePush } from '../src/lib/server/push';
import { isScraper } from '../src/lib/server/guard';

type Row = Record<string, any>;
function fakeEnv(tables: Record<string, Row[]>, failSelect?: (cols: string) => boolean) {
  const inserted: Record<string, Row[]> = {};
  let rpcCalled = false;
  const sb = {
    rpc: async () => { rpcCalled = true; return { data: [], error: null }; },
    from(table: string) {
      const filters: ((r: Row) => boolean)[] = [];
      let lim = Infinity;
      let cols = '';
      const res = () => (failSelect?.(cols)
        ? { data: null, error: { code: '42703', message: 'column does not exist' } }
        : { data: (tables[table] ?? []).filter((r) => filters.every((f) => f(r))).slice(0, lim), error: null });
      const q: any = {
        select: (c: string) => { cols = c ?? ''; return q; }, order: () => q,
        eq: (k: string, v: unknown) => { filters.push((r) => r[k] === v); return q; },
        in: (k: string, v: unknown[]) => { filters.push((r) => v.includes(r[k])); return q; },
        limit: (n: number) => { lim = n; return q; },
        maybeSingle: async () => { const r = res(); return r.error ? r : { data: (r.data as Row[])[0] ?? null, error: null }; },
        insert: async (row: Row) => { (inserted[table] ??= []).push(row); return { error: null }; },
        then: (ok: (v: unknown) => unknown, bad?: (e: unknown) => unknown) => Promise.resolve(res()).then(ok, bad)
      };
      return q;
    }
  } as never;
  const objects = new Map<string, Uint8Array>();
  const bucket = { head: async (k: string) => (objects.has(k) ? {} : null), put: async (k: string, v: Uint8Array) => { objects.set(k, v); } };
  return { sb, env: { HUB_BUNDLES: bucket, HUB_ASSETS: bucket } as never, inserted, rpc: () => rpcCalled };
}

const enc = (o: unknown) => new TextEncoder().encode(JSON.stringify(o));
const pack = (version = '0.9.0') => ({
  format: 'sse.pack/2', id: 'sse.sol-today', version, kind: ['universe'], licence: 'CC-BY-4.0',
  about: { title: 'History of spaceflight', summary: 'Craft and missions' }, provides: { other: { designs: { 'sse.soyuz': { name: 'Soyuz' } } } }
});
const alex = { id: 'alex', handle: 'frunkq', role: 'admin' as const, state: 'active' as const };
const asAgent = { ...alex, agent: { id: 'bot', handle: 'tars' } };
const input = (bytes: Uint8Array) => ({ files: [{ name: 'sol.json', bytes, fingerprint: null }], listing: {}, pictures: [], maxBytes: 50e6, attestationVersion: 1, siteUrl: 'https://explorers.test' });

describe('what an agent key may reach (D-115)', () => {
  it('the push, reading a push back and its release; nothing else', () => {
    const id = '0b6f4c1e-2a3b-4c5d-8e9f-a0b1c2d3e4f5';
    expect(agentMayUse('POST', '/api/v4/push')).toBe(true);
    expect(agentMayUse('GET', `/api/v4/push/${id}`)).toBe(true);
    expect(agentMayUse('POST', `/api/v4/push/${id}/release`)).toBe(true);
    for (const [m, p] of [
      ['GET', '/api/v4/push'], ['DELETE', `/api/v4/push/${id}`], ['POST', `/api/v4/push/${id}`],
      ['POST', '/api/v4/listing/sse.sol-today/removal'], ['POST', '/api/v4/listing/sse.sol-today/shelf'],
      ['POST', '/api/v4/listing/sse.sol-today/pictures'], ['POST', '/api/v4/upload'], ['GET', '/account'],
      ['POST', '/manage/x?/withdraw'], ['GET', '/admin'], ['POST', '/api/admin/v4'], ['POST', '/api/device/start'],
      ['POST', '/api/v4/push/../listing/x/removal']
    ]) expect(agentMayUse(m, p), `${m} ${p}`).toBe(false);
  });

  it('a push may not choose a cover or a card screen', () => {
    expect(agentPushProblems({ files: [], listing: { title: 'x' }, pictures: [{ caption: 'a' }] })).toEqual([]);
    expect(agentPushProblems({ listing: { screen: 'green' } }).join()).toMatch(/card screen/);
    expect(agentPushProblems({ pictures: [{ cover: true }] }).join()).toMatch(/cover/);
  });

  it("the push script's agent string is not refused as a crawler", () => {
    expect(isScraper('sse4-agent-push/1')).toBe(false);
  });
});

describe('an agent key is its sponsor publishing (D-115)', () => {
  const creators = [
    { id: 'alex', handle: 'frunkq', role: 'admin', state: 'active', agent_for: null },
    { id: 'bot', handle: 'tars', role: 'user', state: 'active', agent_for: 'alex' },
    { id: 'off', handle: 'old-agent', role: 'user', state: 'suspended', agent_for: 'alex' }
  ];
  it('resolves to the sponsor with the agent named, and a plain key to its own account', async () => {
    const { sb } = fakeEnv({ creators });
    const v = await viewerForKeyHolder(sb, await readKeyHolder(sb, 'bot'));
    expect(v).toMatchObject({ id: 'alex', role: 'admin', agent: { id: 'bot', handle: 'tars' } });
    const own = await viewerForKeyHolder(sb, await readKeyHolder(sb, 'alex'));
    expect(own).toMatchObject({ id: 'alex' });
    expect(own).not.toHaveProperty('agent');
  });
  it('a suspended agent, or an agent whose sponsor is not active, is nobody', async () => {
    const { sb } = fakeEnv({ creators });
    expect(await viewerForKeyHolder(sb, await readKeyHolder(sb, 'off'))).toBeNull();
    const s2 = fakeEnv({ creators: creators.map((c) => (c.id === 'alex' ? { ...c, state: 'banned' } : c)) });
    expect(await viewerForKeyHolder(s2.sb, await readKeyHolder(s2.sb, 'bot'))).toBeNull();
  });
  it('before 0052 runs, an app key still reads its account (no agent_for column)', async () => {
    const { sb } = fakeEnv({ creators }, (cols) => cols.includes('agent_for'));
    expect(await readKeyHolder(sb, 'alex')).toMatchObject({ id: 'alex' });
  });

  it("stages a new version of the sponsor's own sse.* pack, stamped with the agent", async () => {
    const { sb, env, inserted } = fakeEnv({
      v4_pushes: [], v4_items: [], v4_pack_versions: [{ pack_id: 'sse.sol-today', pack_version: '0.8.0' }],
      v4_pack_ids: [{ pack_id: 'sse.sol-today', creator_id: 'alex' }],
      v4_listings: [{ id: 'L1', kind: 'pack', key: 'sse.sol-today', slug: 'sse.sol-today', creator_id: 'alex' }]
    });
    const r = await stagePush(env, sb, asAgent, input(enc(pack())));
    expect(r.problems).toEqual([]);
    const push = inserted.v4_pushes[0];
    expect(push).toMatchObject({ creator_id: 'alex', pushed_by: 'bot' });
    expect(push.files[0].row).toMatchObject({ creator_id: 'alex', pushed_by: 'bot', slug: 'sse.sol-today-0.9.0' });
    expect(push.files[0].listing.id).toBe('L1');
    // A version already published is refused, never replaced.
    const again = await stagePush(env, sb, asAgent, input(enc(pack('0.8.0'))));
    expect(again.ok).toBe(false);
    expect(again.problems.join()).toMatch(/already published/);
  });

  it("a maker's own push carries no stamp", async () => {
    const { sb, env, inserted } = fakeEnv({ v4_pushes: [], v4_items: [], v4_pack_versions: [], v4_pack_ids: [], v4_listings: [] });
    await stagePush(env, sb, alex, input(enc(pack())));
    expect(inserted.v4_pushes[0]).not.toHaveProperty('pushed_by');
    expect(inserted.v4_pushes[0].files[0].row).not.toHaveProperty('pushed_by');
  });

  it('releases only a push the agent staged itself, never one its sponsor left waiting', async () => {
    const id = '0b6f4c1e-2a3b-4c5d-8e9f-a0b1c2d3e4f5';
    const e = fakeEnv({ v4_pushes: [{ id, creator_id: 'alex', pushed_by: null }] });
    const r = await releasePush(e.env, e.sb, asAgent, id, 'https://explorers.test');
    expect(r).toMatchObject({ ok: false, status: 409, code: 'not-staged' });
    expect(e.rpc()).toBe(false);
  });
});

describe('0052, as the code assumes it', () => {
  const sql = readFileSync('db/migrations/0052_agent_accounts.sql', 'utf8');
  it('adds the columns the code reads and writes, and keeps the owner tools off the public API', () => {
    expect(sql).toMatch(/alter table creators add column if not exists agent_for uuid/);
    expect(sql).toMatch(/alter table v4_pushes add column if not exists pushed_by uuid/);
    expect(sql).toMatch(/alter table v4_items add column if not exists pushed_by uuid/);
    expect(sql).toMatch(/revoke execute on function v4_agent_key\(text, text\) from public, anon, authenticated/);
    expect(sql).toMatch(/revoke execute on function v4_agent_revoke\(text\) from public, anon, authenticated/);
    expect(sql).not.toMatch(/\b(delete from|drop table|truncate)\b/i);
  });
});

describe('0053, the agent is Tars', () => {
  const sql = readFileSync('db/migrations/0053_agent_is_tars.sql', 'utf8');
  it('renames an existing claude-agent in place only when tars is free, and names new agents by handle', () => {
    expect(sql).toMatch(/update creators set handle = 'tars', display_name = 'Tars'\s+where handle = 'claude-agent' and agent_for is not null\s+and not exists \(select 1 from creators where handle = 'tars'\)/);
    expect(sql).toMatch(/initcap\(replace\(p_agent, '-', ' '\)\)/);
    expect(sql).toMatch(/revoke execute on function v4_agent_key\(text, text\) from public, anon, authenticated/);
    expect(sql).not.toMatch(/\b(delete from|drop table|truncate)\b/i);
  });
});

