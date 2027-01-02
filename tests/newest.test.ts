// D-130: the newest of each pack in one answer, what its maker said changed, and nothing about who asks.
import { describe, it, expect } from 'vitest';
import { newestOfEach } from '../src/lib/v4/newest';
import { packRow } from '../src/lib/server/v4';

const row = (pack_id: string, pack_version: string, state = 'public') => ({ pack_id, pack_version, state });

describe('the newest of each pack', () => {
  it('goes by the version, not by the order they came in', () => {
    const r = newestOfEach([row('a.parts', '0.1.9'), row('a.parts', '0.1.10'), row('b.film', '1.0.0'), row('a.parts', '0.1.2')]);
    expect(r.newest.map((x) => `${x.pack_id} ${x.pack_version}`)).toEqual(['a.parts 0.1.10', 'b.film 1.0.0']);
    expect(r.withdrawn).toEqual([]);
  });
  it('names a pack as withdrawn only when nothing of it is left on the shelf', () => {
    const r = newestOfEach([row('a.parts', '0.2.0', 'withdrawn'), row('a.parts', '0.1.0'), row('b.film', '1.0.0', 'withdrawn')]);
    expect(r.newest.map((x) => x.pack_version)).toEqual(['0.1.0']);
    expect(r.withdrawn).toEqual(['b.film']);
  });
  it('leaves out held, removed and draft versions altogether', () => {
    const r = newestOfEach([row('a.one', '1.0.0', 'held'), row('a.two', '1.0.0', 'removed'), row('a.three', '1.0.0', 'draft'), row('a.four', 'rubbish')]);
    expect(r).toEqual({ newest: [], withdrawn: [] });
  });
});

describe('what changed', () => {
  it('is not in the row unless it was said, so a row goes in before 0058 as it does today', () => {
    const p = { packId: 'a.parts', version: '1.0.0', kinds: [], fictional: false, licence: 'MIT', kernelRange: '^0.1', requires: [], provides: {} };
    expect('what_changed' in packRow(p as never, {} as never, 's')).toBe(false);
  });
});
