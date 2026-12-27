// WHAT A PACK KEEPS FOR THE GAME MASTER (D-122). PURE.
//
// SSE4 can mark a postcard, and a thing in one of a pack's groups, `gm_only`: "hide from store" (Alex,
// 26 Dec 2026: "it does not show on exploreers site or to players"). The file still carries it, whole,
// and is served byte for byte; the listing just does not speak of it. Left out of every name, count and
// card the site makes from a manifest:
//   - anything with an id under a by-id key that says `gm_only` itself (a design, a part, a group);
//   - a `gm_only` thing of a group, and a `gm_only` postcard;
//   - a design that only `gm_only` things of the groups put down;
//   - a part that only such designs are built of.
// A design no group puts down, and a part no design uses, are there to be found, so they stay.

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const hid = (v: unknown) => isObj(v) && v.gm_only === true;

/** The entries of a by-id value, written as a list with ids or as a map, each with its id. */
function entries(v: unknown): [string, Obj][] {
  if (Array.isArray(v)) return v.filter(isObj).filter((e) => typeof e.id === 'string').map((e) => [e.id as string, e]);
  return isObj(v) ? Object.entries(v).filter((e): e is [string, Obj] => isObj(e[1])) : [];
}

/** The same value, in the shape it came in, without the entries `drop` names. */
function without(v: unknown, drop: (id: string, e: unknown) => boolean): unknown {
  if (Array.isArray(v)) return v.filter((e) => !drop(isObj(e) && typeof e.id === 'string' ? e.id : '', e));
  return isObj(v) ? Object.fromEntries(Object.entries(v).filter(([id, e]) => !drop(id, e))) : v;
}

/** The parts a design is built of, by id. */
function partsOf(design: Obj): string[] {
  const made = isObj(design.made) ? design.made : {};
  const build = isObj(made.build) ? made.build : {};
  return list(build.parts).flatMap((p) => (isObj(p) && typeof p.part === 'string' ? [p.part] : []));
}

/** A pack's `provides` as the listing may speak of it. The value given is never changed. */
export function toldProvides(provides: Obj): Obj {
  if (!isObj(provides.other)) return provides;
  const other = provides.other;
  const groups = entries(other.groups).map(([, g]) => g);
  const things = groups.flatMap((g) => list(g.things).filter(isObj).map((t) => ({ design: t.design, hidden: hid(g) || hid(t) })));
  const open = new Set(things.filter((t) => !t.hidden).map((t) => t.design));
  const kept = new Set(things.filter((t) => t.hidden && !open.has(t.design)).map((t) => t.design));
  const designs = entries(other.designs);
  const secret = (id: string, e: unknown) => hid(e) || kept.has(id);
  const hiddenDesigns = designs.filter(([id, d]) => secret(id, d));
  const inOpen = new Set(designs.filter(([id, d]) => !secret(id, d)).flatMap(([, d]) => partsOf(d)));
  const onlyHidden = new Set(hiddenDesigns.flatMap(([, d]) => partsOf(d)).filter((p) => !inOpen.has(p)));

  const out: Obj = {};
  for (const [key, v] of Object.entries(other)) {
    if (key === 'designs') out[key] = without(v, secret);
    else if (key === 'palette') {
      // Parts sit in `palette.parts`, or in the palette itself.
      const drop = (id: string, e: unknown) => hid(e) || onlyHidden.has(id);
      out[key] = isObj(v) && Array.isArray(v.parts) ? { ...v, parts: without(v.parts, drop) } : without(v, drop);
    } else if (key === 'postcard_sets') {
      const cards = (e: unknown) => (isObj(e) && Array.isArray(e.cards) ? { ...e, cards: e.cards.filter((c) => !hid(c) && !(isObj(c) && hid(c.bookmark))) } : e);
      const told = without(v, (_, e) => hid(e));
      out[key] = Array.isArray(told) ? told.map(cards) : isObj(told) ? Object.fromEntries(Object.entries(told).map(([id, e]) => [id, cards(e)])) : told;
    } else if (Array.isArray(v) || (isObj(v) && !hid(v))) out[key] = without(v, (_, e) => hid(e));
    else if (!hid(v)) out[key] = v;
  }
  return { ...provides, other: out };
}
