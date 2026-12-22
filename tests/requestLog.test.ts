// Who read what from the database (D-120), and what a crawler gets instead of a filtered list.
import { describe, it, expect } from 'vitest';
import { withTally, counted, logLine, safePath } from '../src/lib/server/requestLog';
import { crawlerListHtml, readCrawlerList } from '../src/lib/server/crawlerList';

describe('the tally', () => {
  it('belongs to the request that made the call, when two overlap', async () => {
    const a = { calls: 0, bytes: 0 }, b = { calls: 0, bytes: 0 };
    const read = async (n: number) => { await new Promise((r) => setTimeout(r, 5)); return (await counted(new Response('x'.repeat(n)))).text(); };
    const [ta] = await Promise.all([withTally(a, () => read(10)), withTally(b, () => read(700))]);
    expect(ta).toBe('x'.repeat(10));
    expect(a).toEqual({ calls: 1, bytes: 10 });
    expect(b).toEqual({ calls: 1, bytes: 700 });
  });
  it('passes a bodiless answer and its headers through', async () => {
    const res = await withTally({ calls: 0, bytes: 0 }, () => counted(new Response(null, { status: 204, headers: { 'content-range': '*/7' } })));
    expect(res.status).toBe(204);
    expect(res.headers.get('content-range')).toBe('*/7');
  });
});

describe('the line', () => {
  it('names the parameters, never their values, and carries no address or cookie', () => {
    const url = new URL('https://h.test/browse?q=private+words&tag=ice&tag=life');
    const r = new Request(url, { headers: { 'user-agent': 'bingbot/2.0', 'cf-connecting-ip': '203.0.113.9', cookie: 'sb-access-token=secret' } });
    const line = JSON.stringify(logLine(r, url, 200, 12, { calls: 3, bytes: 4000 }));
    expect(line).toContain('"params":"q,tag"');
    expect(line).toContain('"dbBytes":4000');
    for (const no of ['private', '203.0.113.9', 'secret']) expect(line).not.toContain(no);
  });
});

describe('the path', () => {
  it('hides tokens, handles, codes and private ids, and keeps public names', () => {
    for (const [from, to] of [['/debug/tok3n', '/debug/*'], ['/api/debug/tok3n', '/api/debug/*'], ['/debug/tok3n/__data.json', '/debug/*/__data.json'],
      ['/admin/debug/7/inspect', '/admin/debug/*/inspect'], ['/admin/explorers/ann', '/admin/explorers/*'], ['/manage/12', '/manage/*'],
      ['/api/v4/feedback/AB12/note', '/api/v4/feedback/*/note'], ['/api/v4/feedback/file/9', '/api/v4/feedback/file/*'], ['/api/v4/push/9/release', '/api/v4/push/*/release']])
      expect(safePath(from), from).toBe(to);
    for (const same of ['/s/sol', '/debug', '/debug/__data.json', '/api/v4/feedback/queue', '/api/v4/feedback/file', '/api/maps/sol', '/browse'])
      expect(safePath(same), same).toBe(same);
  });
});

describe('the crawler list', () => {
  it('names each map with its description and has no filters to follow', () => {
    const html = crawlerListHtml([{ slug: 'sol', title: 'Sol <1>', kind: 'system', blurb: 'Home & away' }], 'https://h.test');
    expect(html).toContain('href="https://h.test/s/sol">Sol &lt;1&gt;</a> (system): Home &amp; away');
    expect(html).not.toContain('?');
  });
  it('is not an empty library when the read fails', async () => {
    const q: any = { select: () => q, eq: () => q, order: () => q, limit: async () => ({ data: null, error: { message: 'timeout' } }) };
    expect(await readCrawlerList({ from: () => q } as never, 'https://h.test')).toBeNull();
  });
});
