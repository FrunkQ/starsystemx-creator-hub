// D-121: the Requires list on a pack's pages.
import { describe, it, expect } from 'vitest';
import { describeRequires, type DescribedRow } from '../src/lib/v4/requires';
import { loadRequires } from '../src/lib/server/requires';

const row = (id: string, title: string, requires: { id: string; range: string }[] = [], more: Partial<DescribedRow> = {}): DescribedRow => ({
  pack_id: id, pack_version: '0.1.0', slug: `${id}-0.1.0`, sha256: 'a'.repeat(64), byte_size: 1000, licence: 'CC-BY-4.0',
  requires, state: 'public', maker: { name: 'Alex', handle: 'alex' }, title, summary: `${title}, in a line.`, ...more
});
const store = (rows: DescribedRow[], asked: string[] = []) => async (id: string) => { asked.push(id); return rows.filter((r) => r.pack_id === id); };
const ships = row('fan.mothership-ships', 'Mothership ships', [{ id: 'sse.starship-parts', range: '^0.1' }]);
const parts = row('sse.starship-parts', 'Starship parts');

describe('what a pack requires', () => {
  it('names each pack with its link, words and licence, and what those need in turn', async () => {
    const r = await describeRequires([{ id: 'fan.mothership-ships', range: '^0.1' }], store([ships, parts]));
    expect(r.packs.map((p) => [p.title, p.url, p.where, p.via])).toEqual([
      ['Mothership ships', '/l/fan.mothership-ships', 'explorers', null],
      ['Starship parts', '/l/sse.starship-parts', 'explorers', 'Mothership ships']
    ]);
    expect(r.packs[0]).toMatchObject({ what: 'Mothership ships, in a line.', maker: 'Alex', version: '0.1.0', versionUrl: '/v/fan.mothership-ships-0.1.0' });
    expect(r.packs[0]!.licence).toEqual([{ text: 'CC BY 4.0', url: 'https://creativecommons.org/licenses/by/4.0/' }]);
  });
  it('says when a pack comes with SSE4, without asking the store', async () => {
    const asked: string[] = [];
    const r = await describeRequires([{ id: 'sse.base-sol', range: '^0.1' }, { id: 'sse.traveller', range: '^0.1' }], store([], asked));
    expect(r.packs.map((p) => [p.title, p.where, p.url])).toEqual([['The Solar System', 'sse4', null], ['Traveller', 'sse4-add', null]]);
    expect(asked).toEqual([]);
  });
  it('keeps the pack\'s own order, direct needs first', async () => {
    const r = await describeRequires([{ id: 'sse.base-sol', range: '^0.1' }, { id: 'fan.mothership-ships', range: '^0.1' }], store([ships, parts]));
    expect(r.packs.map((p) => p.id)).toEqual(['sse.base-sol', 'fan.mothership-ships', 'sse.starship-parts']);
  });
  it('a pack needed directly and by another is not said to be needed by the other', async () => {
    const r = await describeRequires([{ id: 'fan.mothership-ships', range: '^0.1' }, { id: 'sse.starship-parts', range: '^0.1' }], store([ships, parts]));
    expect(r.packs.map((p) => p.via)).toEqual([null, null]);
  });
  it('names what nobody has published once, with why, and offers no link to a held pack', async () => {
    const r = await describeRequires([{ id: 'a.one', range: '^1' }, { id: 'a.two', range: '^0.1' }, { id: 'a.held', range: '^0.1' }],
      store([row('a.two', 'Two', [{ id: 'a.one', range: '^1' }]), row('a.held', 'Secret title', [], { state: 'held' })]));
    expect(r.packs.filter((p) => p.id === 'a.one')).toHaveLength(1);
    expect(r.packs.find((p) => p.id === 'a.one')).toMatchObject({ where: 'missing', url: null, why: 'nobody has published it on Explorers' });
    const held = r.packs.find((p) => p.id === 'a.held')!;
    expect(held).toMatchObject({ where: 'missing', url: null, title: 'a.held' });
    expect(JSON.stringify(r)).not.toContain('Secret title');
  });
  it('a store that cannot be read gives null, never a broken page', async () => {
    const chain = { select: () => chain, eq: () => chain, then: (ok: (v: unknown) => void) => ok({ data: null, error: { message: 'down' } }) };
    expect(await loadRequires({ from: () => chain } as never, [{ id: 'a.one', range: '^1' }])).toBeNull();
    expect(await loadRequires({ from: () => chain } as never, [])).toBeNull();
  });
});
