// THE BADGES ON AN ITEM (SP14, store packs design 9.5). One set for the store and, later, the app.
//
// Alex, 27 Nov 2026: "probably need a badge update on the store now we have more types of content."
//
// EVERY BADGE IS WORKED OUT FROM THE ITEM, never typed by its maker: the file's kinds and contents,
// the listing's fan setting, the row's state. One or two words, with a line of plain words behind
// it, in the order of the table. The table is data: SSE4 is to read the same table (from
// `/api/v4`, which returns each item's badges) so the app and the store cannot disagree.
//
// Not the explorer's own badges (`badges.ts`, achievements earned by doing things); these describe
// a thing on a shelf.
//
// WHAT A PACK CARRIES comes from SSE4's own table (`v4/pack-contents.json`, a copy of SSE4
// `crates/sse-pack/pack-contents.json`), so a pack's badges here are the kinds the app shows on its card.
// Real data and Free only come from `about.downloaded_data` (SP3), stored as the `real_data` contents slug.
//
// NOT YET WORKED OUT, and why (each arrives with the package named):
//   a price                needs paid packs switched on (PP); until then everything is Free
//   Update, Yours          the app's own, never the store's
// ============================================================================================

import { whatOfKey } from './v4/packLabel';

export type BadgeGroup = 'app' | 'what' | 'where' | 'money' | 'state';

export interface ItemBadgeDef { id: string; words: string; line: string; group: BadgeGroup; warn?: boolean }

export const ITEM_BADGES: ItemBadgeDef[] = [
  { id: 'v3', words: 'V3', line: 'Made in Star System Explorer 3. SSE4 opens it too.', group: 'app' },
  { id: 'v4', words: 'V4', line: 'Made for Star System Explorer 4.', group: 'app' },
  { id: 'campaign', words: 'Campaign', line: 'A whole campaign or star map to open and play.', group: 'what' },
  { id: 'system', words: 'System', line: 'A single star system to place in a campaign.', group: 'what' },
  { id: 'clip', words: 'Clip', line: 'A piece of a map to drop into your own.', group: 'what' },
  { id: 'setting', words: 'Setting', line: 'Places, factions, templates and the rules that dress worlds. Changes no physics.', group: 'what' },
  { id: 'constructs', words: 'Constructs', line: 'Ships, stations or structures on the ground.', group: 'what' },
  { id: 'parts', words: 'Parts', line: 'What constructs are made of: parts and engines.', group: 'what' },
  { id: 'game-system', words: 'Game system', line: 'Reads game codes off the physics. Never feeds it.', group: 'what' },
  { id: 'physics', words: 'Physics', line: 'Changes physics or reference data. Everything it touches is marked.', group: 'what', warn: true },
  { id: 'looks', words: 'Looks', line: 'Changes how things look or are named. Changes no numbers.', group: 'what' },
  { id: 'fan', words: 'Fan-made', line: 'Unofficial fan work for a setting that belongs to someone else. Always free.', group: 'where' },
  { id: 'fictional', words: 'Fictional physics', line: 'Its results are marked fictional wherever they are used.', group: 'where' },
  { id: 'real-data', words: 'Real data', line: 'Holds values from a real catalogue; its sources are credited.', group: 'where' },
  { id: 'free', words: 'Free', line: 'Free to download and use.', group: 'money' },
  { id: 'free-only', words: 'Free only', line: 'Holds data from catalogues that may not be sold, so it is always free.', group: 'money' },
  { id: 'needs', words: 'Needs packs', line: 'Needs other packs; SSE4 offers to fetch them.', group: 'state' },
  { id: 'withdrawn', words: 'Withdrawn', line: 'Taken off the shelf by its maker. Its address still works.', group: 'state' },
  { id: 'draft', words: 'Draft', line: 'Not published yet. Only its maker sees it.', group: 'state' }
];

const BY_ID = new Map(ITEM_BADGES.map((b) => [b.id, b]));
const ORDER = new Map(ITEM_BADGES.map((b, i) => [b.id, i]));

/** A badge as shown: its words (with a number where it has one), its line, and whether it warns. */
export interface ItemBadge { id: string; words: string; line: string; warn: boolean }

function make(ids: Iterable<string>, needs = 0): ItemBadge[] {
  return [...new Set(ids)].filter((id) => BY_ID.has(id)).sort((a, b) => ORDER.get(a)! - ORDER.get(b)!).map((id) => {
    const d = BY_ID.get(id)!;
    const words = id === 'needs' ? `Needs ${needs} ${needs === 1 ? 'pack' : 'packs'}` : d.words;
    return { id, words, line: d.line, warn: !!d.warn };
  });
}

// The store's contents slugs (`read.ts` `containsSlug`) fold some manifest keys together; these name
// the manifest key SSE4's table knows them by.
const SLUG_KEY: Record<string, string> = {
  unit_schemes: 'units', name_schemes: 'names', class_atlas: 'classes', life: 'life_history'
};

/** The "what it is" badge one contents slug gives, from SSE4's table. */
export function whatOfSlug(slug: string): string | undefined {
  return whatOfKey(slug)?.id ?? (SLUG_KEY[slug] ? whatOfKey(SLUG_KEY[slug])?.id : undefined);
}

export interface V4BadgeInput {
  kind: 'campaign' | 'pack';
  pack_kinds?: string[] | null;
  provides?: Record<string, number> | null;
  requires?: unknown[] | null;
  fan_setting?: string | null;
  fictional?: boolean | null;
  state?: string | null;
}

/**
 * An SSE4 item's badges. A pack shows one "what it is" badge for each thing it carries, so a ship
 * pack that also carries a flow is Constructs AND Physics (design section 3: "it will ALSO be
 * categorised as physics"). Physics comes from the contents as well as the written kind.
 */
export function v4Badges(item: V4BadgeInput): ItemBadge[] {
  const ids: string[] = ['v4', 'free'];
  if (item.kind === 'campaign') ids.push('campaign');
  else {
    const kinds = item.pack_kinds ?? [];
    const carried = new Set(Object.entries(item.provides ?? {}).filter(([, n]) => n).map(([s]) => whatOfSlug(s)).filter((x): x is string => !!x));
    let what = 0;
    const add = (id: string) => { ids.push(id); what++; };
    if (carried.has('constructs')) add('constructs');
    if (carried.has('parts')) add('parts');
    if (carried.has('setting')) add('setting');
    if (carried.has('game-system') || kinds.includes('game-system')) add('game-system');
    if (carried.has('looks') || kinds.includes('presentation') || kinds.includes('suite')) add('looks');
    if (carried.has('physics') || kinds.includes('physics') || kinds.includes('base-physics')) add('physics');
    // A universe pack whose contents name nothing above is still a setting, as its kind says.
    if (kinds.includes('universe') && !ids.some((i) => ['constructs', 'parts', 'setting'].includes(i))) add('setting');
    if (kinds.includes('tag-set') && !what) add('looks');
  }
  if (item.fan_setting) ids.push('fan');
  if (item.fictional) ids.push('fictional');
  if ((item.provides ?? {}).real_data) {
    ids.push('real-data', 'free-only');
    ids.splice(ids.indexOf('free'), 1);
  }
  const needs = (item.requires ?? []).length;
  if (needs) ids.push('needs');
  if (item.state === 'withdrawn') ids.push('withdrawn');
  if (item.state === 'draft') ids.push('draft');
  return make(ids, needs);
}

export interface V3BadgeInput { kind: string; auto_tags?: string[] | null; fan_setting?: string | null }

/** A V3 map's badges: V3, Campaign (a starmap) or System, Constructs if it carries any, Fan-made, Free. */
export function v3Badges(map: V3BadgeInput): ItemBadge[] {
  const ids: string[] = ['v3', 'free', map.kind === 'starmap' ? 'campaign' : 'system'];
  const tags = map.auto_tags ?? [];
  if (['ships', 'stations', 'megastructures', 'habitats'].some((t) => tags.includes(t))) ids.push('constructs');
  if (map.fan_setting) ids.push('fan');
  return make(ids);
}
