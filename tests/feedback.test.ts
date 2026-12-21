// D-116: reports sent through Explorers, filed on GitHub by Tars with his agent key.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { readReport, reportAllowance, whoMaySend, sendReport, addNote, tarsQueue, tarsUpdate, myReports, CODE_RE, newCode, isTarsOrOwner } from '../src/lib/server/feedback';
import { agentMayUse } from '../src/lib/server/agent';
import { isAppApi } from '../src/lib/server/cors';
import { GATE_FALLBACKS } from '../src/lib/server/config';

type Row = Record<string, any>;
/** A small in-memory stand-in for the Supabase client: enough of the query chain for feedback.ts. */
function fakeDb(tables: Record<string, Row[]>) {
  const unique: Record<string, string[]> = { feedback_reports: ['code'], feedback_notes: ['github_id'] };
  return {
    from(table: string) {
      const rows = (tables[table] ??= []);
      const filters: ((r: Row) => boolean)[] = [];
      let order: [string, boolean] | null = null;
      let lim = Infinity;
      let head = false;
      let patch: Row | null = null;
      const run = () => {
        let out = rows.filter((r) => filters.every((f) => f(r)));
        if (patch) { out.forEach((r) => Object.assign(r, patch)); return { data: out, error: null, count: out.length }; }
        if (order) { const [k, asc] = order; out = [...out].sort((a, b) => (String(a[k]) < String(b[k]) ? -1 : 1) * (asc ? 1 : -1)); }
        out = out.slice(0, lim);
        return { data: head ? null : out, error: null, count: out.length };
      };
      const q: any = {
        select: (_c?: string, o?: { head?: boolean }) => { head = !!o?.head; return q; },
        eq: (k: string, v: unknown) => { filters.push((r) => r[k] === v); return q; },
        gte: (k: string, v: string) => { filters.push((r) => r[k] != null && r[k] >= v); return q; },
        is: (k: string, v: null) => { filters.push((r) => (r[k] ?? null) === v); return q; },
        in: (k: string, v: unknown[]) => { filters.push((r) => v.includes(r[k])); return q; },
        not: (k: string, op: string, v: unknown) => {
          if (op === 'is') filters.push((r) => (r[k] ?? null) !== v);
          else filters.push((r) => !String(v).replace(/[()]/g, '').split(',').includes(r[k]));
          return q;
        },
        order: (k: string, o?: { ascending?: boolean }) => { order = [k, o?.ascending !== false]; return q; },
        limit: (n: number) => { lim = n; return q; },
        update: (p: Row) => { patch = p; return q; },
        maybeSingle: async () => { const r = run(); return { data: (r.data as Row[])[0] ?? null, error: null }; },
        insert: async (row: Row) => {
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

const gates = { ...GATE_FALLBACKS };
const ann = { id: 'u-ann', handle: 'ann', role: 'user' as const, state: 'active' as const };
const bob = { id: 'u-bob', handle: 'bob', role: 'user' as const, state: 'active' as const };
const alex = { id: 'u-alex', handle: 'alex', role: 'admin' as const, state: 'active' as const };
const people = () => [{ id: 'u-ann', handle: 'ann', trusted: false, created_at: '2026-01-01T00:00:00Z' }, { id: 'u-bob', handle: 'bob', trusted: true, created_at: '2026-01-01T00:00:00Z' }];

describe('reading a report', () => {
  it('needs a kind and words, makes a title and a code, defaults to SSE4', () => {
    expect(readReport({ what: 'x' }).ok).toBe(false);
    expect(readReport({ kind: 'broken', what: '' }).ok).toBe(false);
    expect(readReport({ kind: 'broken', what: 'ok', product: 'nope' }).ok).toBe(false);
    const r = readReport({ kind: 'broken', what: 'Rings came in as moons. Then it froze.', code: 'r-7f3k2ab' });
    expect(r.ok && r.report).toMatchObject({ product: 'sse4', title: 'Rings came in as moons.', code: 'r-7f3k2ab', follows: null });
    const s = readReport({ kind: 'idea', what: 'More moons please', code: 'BAD', follows: '1236' });
    expect(s.ok && CODE_RE.test(s.report.code)).toBe(true);
    expect(s.ok && s.report.follows).toBe(1236);
    for (let i = 0; i < 50; i++) expect(newCode()).toMatch(CODE_RE);
  });
  it('3 a day, 10 when trusted (Alex 16 Dec), from the config rows', () => {
    expect(reportAllowance(gates, false)).toBe(3);
    expect(reportAllowance(gates, true)).toBe(10);
    const sql = readFileSync('db/migrations/0054_feedback_reports.sql', 'utf8');
    for (const k of ['feedback_enabled', 'reports_per_user_per_day', 'trusted_reports_per_user_per_day', 'report_notes_per_user_per_day', 'reports_filed_per_day']) {
      expect(sql).toContain(`'${k}'`);
      expect(k in GATE_FALLBACKS).toBe(true);
    }
  });
  it('only an active explorer as themselves may send', () => {
    expect(whoMaySend(null)?.code).toBe('sign-in');
    expect(whoMaySend({ ...ann, state: 'pending' })?.code).toBe('confirm');
    expect(whoMaySend({ ...ann, state: 'suspended' })?.code).toBe('account');
    expect(whoMaySend({ ...alex, agent: { id: 'u-tars', handle: 'tars' } })?.code).toBe('agent-key');
    expect(whoMaySend(ann)).toBeNull();
  });
});

describe('who reaches the routes', () => {
  it("Tars's key reaches the queue and the write-back, nothing else new", () => {
    expect(agentMayUse('GET', '/api/v4/feedback/queue')).toBe(true);
    expect(agentMayUse('POST', '/api/v4/feedback/r-7f3k2ab/tars')).toBe(true);
    expect(agentMayUse('POST', '/api/v4/feedback')).toBe(false);
    expect(agentMayUse('GET', '/api/v4/feedback')).toBe(false);
    expect(agentMayUse('POST', '/api/v4/feedback/r-7f3k2ab/note')).toBe(false);
    expect(agentMayUse('POST', '/api/v4/feedback/queue')).toBe(false);
    expect(isTarsOrOwner(ann)).toBe(false);
    expect(isTarsOrOwner({ ...alex, agent: { id: 'u-tars', handle: 'tars' } })).toBe(true);
  });
  it('the app calls them from its own address with its key', () => {
    expect(isAppApi('/api/v4/feedback')).toBe(true);
    expect(isAppApi('/api/v4/feedback/r-7f3k2ab/note')).toBe(true);
  });
});

describe('the loop', () => {
  it('sends, limits, files, carries answers, copies replies once', async () => {
    const t: Record<string, Row[]> = { creators: people(), feedback_reports: [], feedback_notes: [] };
    const sb = fakeDb(t);
    const one = (what: string) => ({ product: 'sse4' as const, kind: 'broken' as const, title: what, what, expected: '', context: '', code: newCode(), follows: null });
    for (let i = 0; i < 3; i++) expect((await sendReport(sb, gates, ann, one(`thing ${i}`))).ok).toBe(true);
    const fourth = await sendReport(sb, gates, ann, one('thing 4'));
    expect(fourth.ok || fourth.code).toBe('daily-limit');
    for (let i = 0; i < 4; i++) expect((await sendReport(sb, gates, bob, one(`bob ${i}`))).ok).toBe(true);
    // The same code again is the app resending after a lost answer: kept once.
    const code = t.feedback_reports[0].code;
    const again = await sendReport(sb, { ...gates, reports_per_user_per_day: 99 }, ann, { ...one('again'), code });
    expect(again.ok && again.report.code).toBe(code);
    expect(t.feedback_reports.filter((r) => r.code === code)).toHaveLength(1);

    const q = await tarsQueue(sb, gates);
    expect(q.file).toHaveLength(7);
    // Trusted explorers are fast-tracked (D-118): bob's four come first, then ann's, each oldest first.
    expect(q.file.map((r) => r.reporter.handle)).toEqual(['bob', 'bob', 'bob', 'bob', 'ann', 'ann', 'ann']);
    // A priority supporter (Pro, D-119) goes ahead of trusted ones, and counts as trusted.
    t.creators.push({ id: 'u-cy', handle: 'cy', trusted: false, account_tier: 'pro', created_at: '2026-01-01T00:00:00Z' });
    expect((await sendReport(sb, gates, { id: 'u-cy', handle: 'cy', role: 'user', state: 'active' }, one('cy 0'))).ok).toBe(true);
    const q2 = await tarsQueue(sb, gates);
    expect(q2.file[0].reporter).toMatchObject({ handle: 'cy', trusted: true, priority: true });
    expect(q2.file[1].reporter).toMatchObject({ handle: 'bob', trusted: true, priority: false });
    t.feedback_reports.splice(t.feedback_reports.findIndex((r) => r.reporter_id === 'u-cy'), 1);
    expect(q.file[4]).toMatchObject({ repo: 'FrunkQ/star-system-explorer', reporter: { handle: 'ann', trusted: false }, files: [] });
    expect((await tarsQueue(sb, { ...gates, reports_filed_per_day: 0 })).file).toHaveLength(0);

    // An answer before filing waits; someone else's report is "not found".
    expect((await addNote(sb, gates, ann, code, 'More detail')).ok).toBe(true);
    expect((await addNote(sb, gates, bob, code, 'Not mine')).ok).toBe(false);
    expect((await tarsQueue(sb, gates)).carry).toHaveLength(0);

    expect(await tarsUpdate(sb, code, { repo: 'FrunkQ/evil', number: 5 })).toMatchObject({ ok: false, code: 'bad-issue' });
    expect(await tarsUpdate(sb, code, { repo: 'FrunkQ/star-system-explorer', number: 1250 })).toMatchObject({ ok: true, changed: ['filed'] });
    expect(await tarsUpdate(sb, code, { repo: 'FrunkQ/star-system-explorer', number: 1251 })).toMatchObject({ ok: false, code: 'already-filed' });
    const after = await tarsQueue(sb, gates);
    expect(after.file).toHaveLength(6);
    expect(after.carry).toEqual([expect.objectContaining({ code, number: 1250, handle: 'ann', body: 'More detail' })]);
    expect(after.follow).toEqual([expect.objectContaining({ code, number: 1250, state: 'received', tars_ids: [] })]);

    // Tars answers after the explorer's note, whatever today's date is.
    const reply = { id: 901, body: 'Confirmed: your rings arrived as moons.', at: new Date(Date.now() + 60_000).toISOString() };
    expect(await tarsUpdate(sb, code, { state: 'confirmed', replies: [reply], carried: [after.carry[0].id] })).toMatchObject({ ok: true });
    expect(await tarsUpdate(sb, code, { replies: [reply] })).toMatchObject({ ok: true, changed: [] });
    expect(await tarsUpdate(sb, code, { state: 'queued' })).toMatchObject({ ok: false });
    const fin = await tarsQueue(sb, gates);
    expect(fin.carry).toHaveLength(0);
    expect(fin.follow[0].tars_ids).toEqual([901]);

    const mine = await myReports(sb, ann.id);
    const shown = mine.find((r) => r.code === code)!;
    expect(shown).toMatchObject({ state: 'confirmed', number: 1250, url: 'https://github.com/FrunkQ/star-system-explorer/issues/1250' });
    expect(shown.notes.map((n) => [n.from, n.carried])).toEqual([['you', true], ['tars', true]]);
    expect((await myReports(sb, bob.id)).every((r) => r.code !== code)).toBe(true);

    // A released report leaves the follow list.
    await tarsUpdate(sb, code, { state: 'released' });
    expect((await tarsQueue(sb, gates)).follow).toHaveLength(0);
  });
});
