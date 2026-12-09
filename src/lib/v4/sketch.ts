// A CAMPAIGN'S SKETCH OF ITS SYSTEM, sent by the app with a push (D-113), so the store's Diagram cover
// draws the real orbits the way V3 covers do (cover/generate.ts). PURE. A maker's claim, drawn only.
//
// { star: {name, kind}, companions?: [{name, kind}], bodies: [{name, kind, a_au, radius_km?, mass_kg?, parent?}] }
// `kind` on the star is its class ("G2V"); on a body one of BODY_KINDS (anything else is a planet).
// `parent` names another body; without one a body orbits the star. At most 200 bodies.
import type { CoverNode } from '$lib/cover/generate';

export const MAX_SKETCH_BODIES = 200;
const BODY_KINDS = ['planet', 'dwarf', 'moon', 'belt', 'ring', 'comet', 'station', 'construct'] as const;
type BodyKind = (typeof BODY_KINDS)[number];

export interface Sketch {
  star: { name: string; kind: string | null };
  companions: { name: string; kind: string | null }[];
  bodies: { name: string; kind: BodyKind; a_au: number | null; radius_km: number | null; mass_kg: number | null; parent: string | null }[];
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const name = (v: unknown) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, 60) : '');
const num = (v: unknown, max: number) => (typeof v === 'number' && Number.isFinite(v) && v > 0 && v < max ? v : null);

/** The sketch as sent, cleaned; null when there is no star to draw round. */
export function cleanSketch(raw: unknown): Sketch | null {
  if (!isObj(raw) || !isObj(raw.star)) return null;
  const star = { name: name(raw.star.name) || 'Star', kind: name(raw.star.kind) || null };
  const companions = (Array.isArray(raw.companions) ? raw.companions : []).filter(isObj).slice(0, 4)
    .map((c) => ({ name: name(c.name) || 'Companion', kind: name(c.kind) || null }));
  const bodies = (Array.isArray(raw.bodies) ? raw.bodies : []).filter(isObj).slice(0, MAX_SKETCH_BODIES).map((b) => ({
    name: name(b.name),
    kind: ((BODY_KINDS as readonly string[]).includes(b.kind as string) ? b.kind : 'planet') as BodyKind,
    a_au: num(b.a_au, 1e7), radius_km: num(b.radius_km, 1e7), mass_kg: num(b.mass_kg, 1e33), parent: name(b.parent) || null
  }));
  return { star, companions, bodies };
}

/** The sketch as V3 cover nodes: the same drawing code, the same look. */
export function sketchNodes(s: Sketch): CoverNode[] {
  const nodes: CoverNode[] = [{ node_id: 'star', parent_id: null, name: s.star.name, kind: 'star', role_hint: 'star', star_class: s.star.kind, mass_kg: 2 }];
  s.companions.forEach((c, i) => nodes.push({ node_id: `c${i}`, parent_id: null, name: c.name, kind: 'star', role_hint: 'star', star_class: c.kind, mass_kg: 1 }));
  const idOf = new Map<string, string>();
  s.bodies.forEach((b, i) => { if (b.name && !idOf.has(b.name)) idOf.set(b.name, `b${i}`); });
  s.bodies.forEach((b, i) => {
    const parent = b.parent && idOf.get(b.parent) !== `b${i}` ? idOf.get(b.parent) ?? 'star' : 'star';
    const role = b.kind === 'moon' ? 'moon' : b.kind === 'belt' ? 'belt' : b.kind === 'ring' ? 'ring'
      : b.kind === 'comet' ? 'small object' : b.kind === 'station' || b.kind === 'construct' ? null : 'planet';
    nodes.push({ node_id: `b${i}`, parent_id: parent, name: b.name, kind: b.kind, role_hint: role, distance: b.a_au, radius_km: b.radius_km, mass_kg: b.mass_kg });
  });
  return nodes;
}

/** How many bodies and constructs, for the card's counts. */
export function sketchCounts(s: Sketch): { bodies: number; constructs: number } {
  const constructs = s.bodies.filter((b) => b.kind === 'station' || b.kind === 'construct').length;
  return { bodies: s.bodies.length - constructs + 1 + s.companions.length, constructs };
}
