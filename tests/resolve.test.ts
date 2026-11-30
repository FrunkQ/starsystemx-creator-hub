// SP4: the "this needs" plan, and version ranges read as SSE4's kernel (Cargo's rules) reads them.
import { describe, it, expect } from 'vitest';
import { satisfies, highestFitting } from '../src/lib/v4/semver';
import { parseNeeds, plan, PLAN_MAX_DEPTH, type VersionRow } from '../src/lib/v4/resolve';

describe('version ranges (Cargo rules)', () => {
  it.each([
    ['1.4.0', '^1.2', true], ['2.0.0', '^1.2', false], ['1.1.9', '^1.2', false],
    ['0.1.7', '^0.1', true], ['0.2.0', '^0.1', false], ['0.0.3', '^0.0.3', true], ['0.0.4', '^0.0.3', false],
    ['1.2.9', '~1.2', true], ['1.3.0', '~1.2', false], ['1.9.0', '1.2', true],
    ['1.2.3', '=1.2.3', true], ['1.2.4', '=1.2.3', false], ['1.5.0', '>=1.0, <2', true], ['2.0.0', '>=1.0, <2', false],
    ['9.9.9', '*', true], ['1.0.0-beta', '^1', false], ['1.0.0-beta.2', '^1.0.0-beta', true]
  ])('%s fits %s: %s', (v, r, want) => expect(satisfies(v, r)).toBe(want));
  it('picks the highest that fits', () => {
    expect(highestFitting(['1.0.0', '1.3.0', '1.2.5', '2.0.0'], '^1.2')).toBe('1.3.0');
    expect(highestFitting(['2.0.0'], '^1')).toBeNull();
  });
});

const row = (id: string, version: string, requires: { id: string; range: string }[] = [], state = 'public'): VersionRow => ({
  pack_id: id, pack_version: version, slug: `${id}-${version}`, sha256: 'a'.repeat(64), byte_size: 1000, licence: 'CC-BY-4.0',
  requires, state, maker: { name: 'Acme', handle: 'acme' }
});
const store = (rows: VersionRow[]) => async (id: string) => rows.filter((r) => r.pack_id === id);

describe('the plan (SP4)', () => {
  it('a ship pack brings its parts pack, parts first', async () => {
    const p = await plan([{ id: 'acme.yards', range: '^1' }], store([
      row('acme.yards', '1.0.0', [{ id: 'acme.parts', range: '^1.2' }]),
      row('acme.parts', '1.2.0'), row('acme.parts', '1.4.1'), row('acme.parts', '2.0.0')
    ]));
    expect(p.packs.map((x) => `${x.id}@${x.version}`)).toEqual(['acme.parts@1.4.1', 'acme.yards@1.0.0']);
    expect(p.packs[0]!.neededBy).toEqual(['acme.yards@^1']);
    expect(p.totalBytes).toBe(2000);
    expect(p.missing).toEqual([]);
  });
  it('a need nobody published is named, and the rest still planned', async () => {
    const p = await plan([{ id: 'acme.yards', range: '^1' }], store([row('acme.yards', '1.0.0', [{ id: 'zed.drives', range: '^3' }])]));
    expect(p.packs.map((x) => x.id)).toEqual(['acme.yards']);
    expect(p.missing).toEqual([{ id: 'zed.drives', range: '^3', why: 'nobody has published it on Explorers', neededBy: 'acme.yards@^1' }]);
  });
  it('withdrawn is still served and says so; held is not served', async () => {
    const p = await plan([{ id: 'a.w', range: '*' }, { id: 'a.h', range: '*' }], store([row('a.w', '1.0.0', [], 'withdrawn'), row('a.h', '1.0.0', [], 'held')]));
    expect(p.packs.map((x) => [x.id, x.listed])).toEqual([['a.w', false]]);
    expect(p.missing[0]!.why).toBe('it is not available on Explorers just now');
  });
  it('a wrong range says what there is', async () => {
    const p = await plan([{ id: 'a.b', range: '^2' }], store([row('a.b', '1.0.0')]));
    expect(p.missing[0]!.why).toBe('no published version fits ^2 (there is 1.0.0)');
  });
  it('a loop of needs ends, and the depth limit cuts the plan', async () => {
    const loop = await plan([{ id: 'a.x', range: '*' }], store([row('a.x', '1.0.0', [{ id: 'a.y', range: '*' }]), row('a.y', '1.0.0', [{ id: 'a.x', range: '*' }])]));
    expect(loop.packs.map((x) => x.id)).toEqual(['a.y', 'a.x']);
    const chain = Array.from({ length: PLAN_MAX_DEPTH + 3 }, (_, i) => row(`c.p${i}`, '1.0.0', [{ id: `c.p${i + 1}`, range: '*' }]));
    const deep = await plan([{ id: 'c.p0', range: '*' }], store(chain));
    expect(deep.cut).toBe(true);
    expect(deep.packs.length).toBe(PLAN_MAX_DEPTH);
  });
  it('reads needs from a query string, ranges with commas included', () => {
    expect(parseNeeds('acme.parts@^1.2,sse.base-parts@>=1.0, <2')).toEqual({
      needs: [{ id: 'acme.parts', range: '^1.2' }, { id: 'sse.base-parts', range: '>=1.0, <2' }], bad: []
    });
    expect(parseNeeds('Not An Id@^1').bad.length).toBe(1);
  });
});
