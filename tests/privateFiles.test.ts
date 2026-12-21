// D-118: signed-in explorers send private files into the debug store without a link; trusted ones are fast-tracked.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  fileAllowance, sendPrivateFile, myFiles, deleteMyFile, filesForReports, fileForTars, storageKeysOf, downloadHeaders
} from '../src/lib/server/debugUploads';
import { sendReport, tarsQueue, myReports, newCode } from '../src/lib/server/feedback';
import { agentMayUse } from '../src/lib/server/agent';
import { isAppApi } from '../src/lib/server/cors';
import { GATE_FALLBACKS } from '../src/lib/server/config';

type Row = Record<string, any>;
/** The in-memory Supabase stand-in from feedback.test.ts, plus delete, and a table that can lack 0055's columns. */
function fakeDb(tables: Record<string, Row[]>, opts: { before0055?: boolean } = {}) {
  const unique: Record<string, string[]> = { feedback_reports: ['code'], feedback_notes: ['github_id'] };
  return {
    from(table: string) {
      const rows = (tables[table] ??= []);
      const filters: ((r: Row) => boolean)[] = [];
      let order: [string, boolean] | null = null;
      let lim = Infinity;
      let head = false;
      let patch: Row | null = null;
      let del = false;
      let cols = '';
      const run = () => {
        if (opts.before0055 && table === 'debug_uploads' && /uploader_id|report_id|on_trust/.test(cols + filters.length)) {
          return { data: null, error: { code: '42703', message: 'column debug_uploads.uploader_id does not exist' }, count: null };
        }
        let out = rows.filter((r) => filters.every((f) => f(r)));
        if (del) { for (const r of out) rows.splice(rows.indexOf(r), 1); return { data: out, error: null, count: out.length }; }
        if (patch) { out.forEach((r) => Object.assign(r, patch)); return { data: out, error: null, count: out.length }; }
        if (order) { const [k, asc] = order; out = [...out].sort((a, b) => (String(a[k]) < String(b[k]) ? -1 : 1) * (asc ? 1 : -1)); }
        out = out.slice(0, lim);
        return { data: head ? null : out, error: null, count: out.length };
      };
      const q: any = {
        select: (c?: string, o?: { head?: boolean }) => { cols = c ?? ''; head = !!o?.head; return q; },
        eq: (k: string, v: unknown) => { cols += ' ' + k; filters.push((r) => r[k] === v); return q; },
        gte: (k: string, v: string) => { filters.push((r) => r[k] != null && r[k] >= v); return q; },
        is: (k: string, v: null) => { filters.push((r) => (r[k] ?? null) === v); return q; },
        in: (k: string, v: unknown[]) => { cols += ' ' + k; filters.push((r) => v.includes(r[k])); return q; },
        not: (k: string, op: string, v: unknown) => {
          if (op === 'is') filters.push((r) => (r[k] ?? null) !== v);
          else filters.push((r) => !String(v).replace(/[()]/g, '').split(',').includes(r[k]));
          return q;
        },
        order: (k: string, o?: { ascending?: boolean }) => { order = [k, o?.ascending !== false]; return q; },
        limit: (n: number) => { lim = n; return q; },
        update: (p: Row) => { patch = p; return q; },
        delete: () => { del = true; return q; },
        maybeSingle: async () => { const r = run(); return { data: (r.data as Row[] | null)?.[0] ?? null, error: r.error ?? null }; },
        insert: async (row: Row) => {
          if (opts.before0055 && table === 'debug_uploads' && 'uploader_id' in row) return { error: { code: 'PGRST204', message: "Could not find the 'uploader_id' column" } };
          for (const k of unique[table] ?? []) if (row[k] != null && rows.some((r) => r[k] === row[k])) return { error: { code: '23505', message: 'duplicate' } };
          rows.push({ ...row });
          return { error: null };
        },
        then: (ok: (v: unknown) => unknown, bad?: (e: unknown) => unknown) => Promise.resolve(run()).then(ok, bad)
      };
      return q;
    }
  } as never;
}

function fakeR2() {
  const store = new Map<string, Uint8Array>();
  return {
    store,
    env: {
      HUB_BUNDLES: {
        put: async (k: string, v: Uint8Array) => { store.set(k, v); },
        get: async (k: string) => (store.has(k) ? { body: store.get(k) } : null),
        delete: async (k: string) => { store.delete(k); }
      }
    } as never
  };
}

const gates = { ...GATE_FALLBACKS };
const ann = { id: 'u-ann', handle: 'ann', role: 'user' as const, state: 'active' as const };
const bob = { id: 'u-bob', handle: 'bob', role: 'user' as const, state: 'active' as const };
const people = () => [{ id: 'u-ann', handle: 'ann', trusted: false, created_at: '2026-01-01T00:00:00Z' }, { id: 'u-bob', handle: 'bob', trusted: true, created_at: '2026-01-01T00:00:00Z' }];
const bytes = (n: number) => new Uint8Array(n).fill(7);
const report = (what: string) => ({ product: 'sse4' as const, kind: 'broken' as const, title: what, what, expected: '', context: '', code: newCode(), follows: null });

describe('allowances (0055)', () => {
  it('3 files of 25 MB a day; trusted explorers 10 of 100 MB, from config rows', () => {
    expect(fileAllowance(gates, false)).toEqual({ perDay: 3, maxBytes: 25 * 1024 * 1024 });
    expect(fileAllowance(gates, true)).toEqual({ perDay: 10, maxBytes: 100 * 1024 * 1024 });
    const sql = readFileSync('db/migrations/0055_private_files.sql', 'utf8');
    for (const k of ['debug_files_per_user_per_day', 'trusted_debug_files_per_user_per_day', 'debug_user_max_bytes', 'trusted_debug_user_max_bytes']) {
      expect(sql).toContain(`'${k}'`);
      expect(k in GATE_FALLBACKS).toBe(true);
    }
    for (const c of ['uploader_id', 'report_id', 'on_trust']) expect(sql).toContain(`add column if not exists ${c}`);
  });
});

describe('sending a private file', () => {
  it('keeps the bytes under debug/, tied to the sender, inside the daily allowance and size', async () => {
    const t: Record<string, Row[]> = { creators: people(), feedback_reports: [], debug_uploads: [] };
    const sb = fakeDb(t);
    const { env, store } = fakeR2();
    for (let i = 0; i < 3; i++) {
      const out = await sendPrivateFile(env, sb, gates, ann, { filename: `save-${i}.sse`, note: 'froze', bytes: bytes(10) });
      expect(out.ok).toBe(true);
    }
    expect(t.debug_uploads).toHaveLength(3);
    expect(t.debug_uploads[0]).toMatchObject({ uploader_id: 'u-ann', invite_id: null, on_trust: false, report_id: null, user_note: 'froze' });
    expect(store.has(t.debug_uploads[0].storage_key)).toBe(true);
    expect(t.debug_uploads[0].storage_key).toMatch(/^debug\//);
    const fourth = await sendPrivateFile(env, sb, gates, ann, { filename: 'x', note: '', bytes: bytes(10) });
    expect(fourth.ok || fourth.code).toBe('daily-limit');
    const big = await sendPrivateFile(env, sb, { ...gates, debug_user_max_bytes: 5 }, bob, { filename: 'x', note: '', bytes: bytes(10) });
    expect(big.ok).toBe(true); // bob is trusted: the bigger of the two limits
    const tooBig = await sendPrivateFile(env, sb, { ...gates, debug_files_per_user_per_day: 99, debug_user_max_bytes: 5 }, ann, { filename: 'x', note: '', bytes: bytes(10) });
    expect(tooBig.ok || tooBig.code).toBe('too-big');
    const empty = await sendPrivateFile(env, sb, gates, bob, { filename: 'x', note: '', bytes: bytes(0) });
    expect(empty.ok || empty.code).toBe('empty');
    const off = await sendPrivateFile(env, sb, { ...gates, debug_uploads_enabled: false }, bob, { filename: 'x', note: '', bytes: bytes(1) });
    expect(off.ok || off.code).toBe('off');
  });

  it('marks a trusted explorer\'s file as fast-tracked and lets them send more', async () => {
    const t: Record<string, Row[]> = { creators: people(), feedback_reports: [], debug_uploads: [] };
    const sb = fakeDb(t);
    const { env } = fakeR2();
    for (let i = 0; i < 10; i++) expect((await sendPrivateFile(env, sb, gates, bob, { filename: 'f', note: '', bytes: bytes(1) })).ok).toBe(true);
    expect((await sendPrivateFile(env, sb, gates, bob, { filename: 'f', note: '', bytes: bytes(1) })).ok).toBe(false);
    expect(t.debug_uploads.every((r) => r.on_trust === true)).toBe(true);
  });

  it('goes on a report of the sender\'s own only', async () => {
    const t: Record<string, Row[]> = { creators: people(), feedback_reports: [], feedback_notes: [], debug_uploads: [] };
    const sb = fakeDb(t);
    const { env } = fakeR2();
    const sent = await sendReport(sb, gates, ann, report('Rings came in as moons'));
    const code = sent.ok ? sent.report.code : '';
    const theirs = await sendPrivateFile(env, sb, gates, bob, { filename: 'f', note: '', bytes: bytes(1), code });
    expect(theirs.ok || theirs.code).toBe('not-found');
    expect(t.debug_uploads).toHaveLength(0);
    const mine = await sendPrivateFile(env, sb, gates, ann, { filename: 'rings.sse', note: '', bytes: bytes(3), code });
    expect(mine.ok && mine.file.report).toBe(code);
    expect(t.debug_uploads[0].report_id).toBe(t.feedback_reports[0].id);
    // The sender sees its name on the report, and in their own list with the report's code.
    expect((await myReports(sb, ann.id))[0].files).toEqual([expect.objectContaining({ name: 'rings.sse', size: 3 })]);
    expect((await myFiles(sb, ann.id))[0]).toMatchObject({ name: 'rings.sse', report: code, fastTracked: false });
    expect(await myFiles(sb, bob.id)).toEqual([]);
  });

  it('refuses, and keeps no bytes, before migration 0055 has run', async () => {
    const t: Record<string, Row[]> = { creators: people(), debug_uploads: [] };
    const { env, store } = fakeR2();
    const out = await sendPrivateFile(env, fakeDb(t, { before0055: true }), gates, ann, { filename: 'f', note: '', bytes: bytes(1) });
    expect(out.ok || out.code).toBe('not-ready');
    expect(store.size).toBe(0);
    expect(await myFiles(fakeDb(t, { before0055: true }), ann.id)).toEqual([]);
  });
});

describe('deleting and reading back', () => {
  it('the sender deletes their own file, bytes first; never someone else\'s', async () => {
    const t: Record<string, Row[]> = { creators: people(), debug_uploads: [] };
    const sb = fakeDb(t);
    const { env, store } = fakeR2();
    const out = await sendPrivateFile(env, sb, gates, ann, { filename: 'f', note: '', bytes: bytes(1) });
    const id = out.ok ? out.file.id : '';
    expect(await storageKeysOf(sb, ann.id)).toEqual(['debug/' + id]);
    expect(await deleteMyFile(env, sb, bob.id, id)).toBe(false);
    expect(store.size).toBe(1);
    expect(await deleteMyFile(env, sb, ann.id, id)).toBe(true);
    expect(store.size).toBe(0);
    expect(t.debug_uploads).toHaveLength(0);
  });

  it('Tars sees a report\'s files, fast-tracked first, and opens only files on a report', async () => {
    const t: Record<string, Row[]> = { creators: people(), feedback_reports: [], feedback_notes: [], debug_uploads: [] };
    const sb = fakeDb(t);
    const { env } = fakeR2();
    const sent = await sendReport(sb, gates, ann, report('Crash'));
    const r = sent.ok ? sent.report : null;
    await sendPrivateFile(env, sb, gates, ann, { filename: 'a.sse', note: 'first', bytes: bytes(1), code: r!.code });
    const loose = await sendPrivateFile(env, sb, gates, ann, { filename: 'loose.sse', note: '', bytes: bytes(1) });
    // A trusted file on the same report (as if from a co-GM), sent later, still comes first.
    t.debug_uploads.push({ id: '00000000-0000-4000-8000-000000000001', filename: 'b.sse', byte_size: 1, uploaded_at: '2099-01-01T00:00:00Z', report_id: t.feedback_reports[0].id, on_trust: true, storage_key: 'debug/b' });
    const files = (await filesForReports(sb, [t.feedback_reports[0].id])).get(t.feedback_reports[0].id)!;
    expect(files.map((f) => f.name)).toEqual(['b.sse', 'a.sse']);
    expect(files[1]).toMatchObject({ note: 'first', fast_tracked: false });
    const q = await tarsQueue(sb, gates);
    expect(q.file[0].files.map((f) => f.name)).toEqual(['b.sse', 'a.sse']);
    expect(await fileForTars(sb, files[1].id)).toMatchObject({ filename: 'a.sse' });
    expect(await fileForTars(sb, loose.ok ? loose.file.id : '')).toBeNull();
    expect(await fileForTars(sb, 'not-an-id')).toBeNull();
  });
});

describe('routes and keys', () => {
  it('an agent key may open a file on a report, and nothing else in the store', () => {
    const id = '0f8c2a1e-3b4d-4e5f-8a9b-0c1d2e3f4a5b';
    expect(agentMayUse('GET', `/api/v4/feedback/file/${id}`)).toBe(true);
    expect(agentMayUse('POST', `/api/v4/feedback/file/${id}`)).toBe(false);
    expect(agentMayUse('POST', '/api/v4/feedback/file')).toBe(false);
    expect(agentMayUse('GET', '/api/v4/feedback/file')).toBe(false);
    expect(agentMayUse('GET', `/admin/debug/${id}`)).toBe(false);
  });
  it('SSE4 sends files with its device key, as an app route', () => {
    expect(isAppApi('/api/v4/feedback/file')).toBe(true);
  });
  it('a download is never rendered and its name is scrubbed', () => {
    const h = downloadHeaders('evil"\r\nset-cookie: x.sse');
    expect(h['content-type']).toBe('application/octet-stream');
    expect(h['content-disposition']).toBe('attachment; filename="evil___set-cookie__x.sse"');
    expect(h['x-content-type-options']).toBe('nosniff');
  });
});
