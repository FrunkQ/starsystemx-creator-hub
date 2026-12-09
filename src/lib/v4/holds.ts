// WHAT A LISTING HOLDS, IN THINGS A PERSON BROWSING CARES ABOUT (D-113). PURE.
//
// Alex, 9 Dec 2026: the old store named stars, planets, moons and constructs; "1 calendar, 6 credits,
// 8 files, 1285 contents lists" says nothing. SSE4 has the kernel and reads every pack and campaign
// whole, so the app counts and sends `holds` with each pushed file: `{thing: count}`, things from the
// list below. The store keeps it as sent (a maker's claim, shown, never trusted for anything else),
// dropping unknown things. A file with no `holds` (a web upload, or anything published before) falls
// back to the store's own count of a pack's manifest with the plumbing taken out (read.ts PLUMBING).
//
// Names match the V3 maps' "contains" pills (shelves.ts V3_CONTAINS, `-` read as `_`), so one
// "contains" filter finds V3 maps and V4 listings alike.
//
// PROVISIONAL list until SSE4 owns it in a shared table; then this becomes a copy, like push-goes.json.

/** Thing -> [one, many]. Order here is the order a card shows them. */
export const THINGS: Record<string, [string, string]> = {
  galaxies: ['galaxy', 'galaxies'],
  star_systems: ['star system', 'star systems'],
  stars: ['star', 'stars'],
  planets: ['planet', 'planets'],
  dwarf_planets: ['dwarf planet', 'dwarf planets'],
  moons: ['moon', 'moons'],
  belts: ['belt', 'belts'],
  rings: ['ring', 'rings'],
  small_objects: ['small object', 'small objects'],
  megastructures: ['megastructure', 'megastructures'],
  habitats: ['habitat', 'habitats'],
  infrastructure: ['piece of infrastructure', 'pieces of infrastructure'],
  places: ['place', 'places'],
  factions: ['faction', 'factions'],
  species: ['species', 'species'],
  ships: ['ship', 'ships'],
  stations: ['station', 'stations'],
  craft: ['craft', 'craft'],
  constructs: ['construct', 'constructs'],
  designs: ['design', 'designs'],
  parts: ['part', 'parts'],
  engines: ['engine', 'engines'],
  people: ['person', 'people'],
  flight_logs: ['flight log', 'flight logs'],
  launches: ['launch', 'launches'],
  events: ['event', 'events'],
  eras: ['era', 'eras'],
  rules: ['rule', 'rules'],
  tables: ['table', 'tables'],
  templates: ['template', 'templates'],
  calendars: ['calendar', 'calendars'],
  name_schemes: ['name scheme', 'name schemes'],
  symbols: ['symbol', 'symbols'],
  themes: ['theme', 'themes'],
  view_styles: ['view style', 'view styles'],
  tours: ['tour', 'tours'],
  chapters: ['chapter', 'chapters'],
  bookmarks: ['bookmark', 'bookmarks'],
  postcards: ['postcard', 'postcards']
};

const MAX_COUNT = 1e9;

/** `holds` as the app sent it, cleaned: known things, whole counts above zero. Null when nothing is left. */
export function cleanHolds(raw: unknown): Record<string, number> | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (!Object.prototype.hasOwnProperty.call(THINGS, k)) continue;
    if (typeof v !== 'number' || !Number.isInteger(v) || v <= 0 || v > MAX_COUNT) continue;
    out[k] = v;
  }
  return Object.keys(out).length ? out : null;
}

const nf = new Intl.NumberFormat('en-GB');

/** "8 planets, 214 moons, 13 craft", in THINGS order, at most `max` of them. */
export function holdsLine(holds: Record<string, number> | null | undefined, max = 6): string {
  if (!holds) return '';
  const order = Object.keys(THINGS);
  return Object.entries(holds)
    .filter(([k, n]) => order.includes(k) && n > 0)
    .sort(([a], [b]) => order.indexOf(a) - order.indexOf(b))
    .slice(0, max)
    .map(([k, n]) => `${nf.format(n)} ${THINGS[k][n === 1 ? 0 : 1]}`)
    .join(', ');
}
