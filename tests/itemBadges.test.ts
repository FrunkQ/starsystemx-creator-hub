// SP14: an item's badges, worked out from the item and never typed by its maker.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { v4Badges, v3Badges, ITEM_BADGES } from '../src/lib/itemBadges';
import { readV4 } from '../src/lib/v4/read';

const ids = (b: { id: string }[]) => b.map((x) => x.id);

describe('SSE4 item badges (SP14)', () => {
  it('a ship pack carrying a flow shows Constructs, Parts and Physics, physics as the warning', () => {
    const b = v4Badges({ kind: 'pack', pack_kinds: ['universe'], provides: { ship_designs: 3, parts: 12, flows: 1 }, requires: [] });
    expect(ids(b)).toEqual(['v4', 'constructs', 'parts', 'physics', 'free']);
    expect(b.filter((x) => x.warn).map((x) => x.id)).toEqual(['physics']);
  });
  it('a physics kind is Physics even with nothing listed', () => {
    expect(ids(v4Badges({ kind: 'pack', pack_kinds: ['physics'], provides: {} }))).toContain('physics');
  });

  it('reads the keys SSE4 has added since: postcards are looks, faster-than-light rules are physics (D-123)', () => {
    const of = (provides: Record<string, number>) => ids(v4Badges({ kind: 'pack', pack_kinds: ['universe'], provides }));
    expect(of({ postcard_sets: 2 })).toContain('looks');
    expect(of({ faces: 1 })).toContain('looks');
    expect(of({ ftl_rules: 1 })).toContain('physics');
    expect(of({ groups: 1 })).toContain('constructs');
    expect(of({ scenarios: 3 })).toContain('setting');
    expect(of({ pages: 1, walks: 1, introduction: 1 })).toEqual(['v4', 'setting', 'free']);
  });
  it('a universe pack with nothing named is a Setting', () => {
    expect(ids(v4Badges({ kind: 'pack', pack_kinds: ['universe'], provides: { other_thing: 1 } }))).toEqual(['v4', 'setting', 'free']);
  });
  it('a campaign, fan-made, needing packs, off the shelf', () => {
    const b = v4Badges({ kind: 'campaign', fan_setting: 'Traveller', requires: [{}, {}], state: 'withdrawn' });
    expect(ids(b)).toEqual(['v4', 'campaign', 'fan', 'free', 'needs', 'withdrawn']);
    expect(b.find((x) => x.id === 'needs')?.words).toBe('Needs 2 packs');
  });
  it('fictional physics is marked', () => {
    expect(ids(v4Badges({ kind: 'pack', pack_kinds: ['physics'], fictional: true }))).toContain('fictional');
  });
  it('reads a real SSE4 pack fixture', () => {
    const read = readV4(readFileSync('tests/fixtures/v4/dressing-toy-official.json'), 50 * 1024 * 1024);
    expect(read.ok).toBe(true);
    if (!read.ok || read.item.kind !== 'pack') return;
    const b = v4Badges({ kind: 'pack', pack_kinds: read.item.kinds, provides: read.item.provides, requires: read.item.requires });
    expect(ids(b)[0]).toBe('v4');
    expect(ids(b)).toContain('free');
    expect(ids(b).length).toBeGreaterThan(2);
  });
});

describe('V3 map badges (SP14)', () => {
  it('every V3 map shows V3, Free and what it is', () => {
    expect(ids(v3Badges({ kind: 'starmap' }))).toEqual(['v3', 'campaign', 'free']);
    expect(ids(v3Badges({ kind: 'system', auto_tags: ['ships'], fan_setting: 'Elite' }))).toEqual(['v3', 'system', 'constructs', 'fan', 'free']);
  });
});

describe('the table', () => {
  it('every badge has words and a line, ids once', () => {
    expect(new Set(ITEM_BADGES.map((b) => b.id)).size).toBe(ITEM_BADGES.length);
    for (const b of ITEM_BADGES) { expect(b.words.split(' ').length).toBeLessThanOrEqual(2); expect(b.line.length).toBeGreaterThan(10); }
  });
  it('only Physics warns', () => {
    expect(ITEM_BADGES.filter((b) => b.warn).map((b) => b.id)).toEqual(['physics']);
  });
});

describe("SSE4's own table (SP1 and SP3, store side)", () => {
  it('passes the shared cases SSE4 runs in its kernel and app', async () => {
    const { labelFrom } = await import('../src/lib/v4/packLabel');
    const { cases } = JSON.parse(readFileSync('tests/fixtures/v4/pack-kind-cases.json', 'utf8'));
    expect(cases.length).toBeGreaterThanOrEqual(9);
    for (const c of cases) {
      const l = labelFrom(c.written, c.keys, c.shelf);
      expect(l.kinds, c.name).toEqual(c.kinds);
      expect(l.what, c.name).toEqual(c.what);
      expect(l.shelves, c.name).toEqual(c.shelves);
    }
  });
  it('a game system carrying gas mixes shows Physics too', () => {
    expect(ids(v4Badges({ kind: 'pack', pack_kinds: ['game-system'], provides: { code_sheets: 1, gas_mixes: 4 } }))).toContain('physics');
  });
  it('a pack holding catalogue data is Real data and Free only, never plain Free', () => {
    const b = ids(v4Badges({ kind: 'pack', pack_kinds: ['universe'], provides: { crews: 3, real_data: 1 } }));
    expect(b).toContain('real-data');
    expect(b).toContain('free-only');
    expect(b).not.toContain('free');
  });
  it('reads an older pack title from `about.label`, summary from `text`, and downloaded data', () => {
    const pack = {
      format: 'sse.pack/2', id: 'acme.craft', version: '0.1.0', kind: ['universe'], kernel_range: '^0.1', licence: 'CC-BY-4.0',
      about: { downloaded_data: ['gcat'] },
      provides: { other: { about: { label: 'Acme craft', text: 'Real craft.' }, crews: [1, 2] } }
    };
    const read = readV4(new TextEncoder().encode(JSON.stringify(pack)), 50 * 1024 * 1024);
    expect(read.ok).toBe(true);
    if (!read.ok || read.item.kind !== 'pack') return;
    expect(read.item.title).toBe('Acme craft');
    expect(read.item.summary).toBe('Real craft.');
    expect(read.item.provides.real_data).toBe(1);
  });
});
