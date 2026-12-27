// THE CONTENTS INDEX OF A PACK (SSE4 push to the store design 12.5, PH3; D-110). PURE.
//
// Every thing a pack defines under a by-id key of the shared key table (pack-contents.json), with its
// name, plus the figures "as published" for designs and parts, which the app writes at
// `about.figures` keyed "<key>/<id>" (agreed with "Build the push to the store", 9 Dec 2026). A set's
// page shows its ships from this, and a search can find one ship inside a set.
import contentsTable from './pack-contents.json';
import { thingsOf } from './read';
import { toldProvides } from './hidden';

export interface ContentRow { key: string; thing_id: string; name: string | null; figures: Record<string, number> | null }

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const byIdKeys = new Set((contentsTable as { keys: { key: string; rule: string }[] }).keys.filter((k) => k.rule === 'by_id').map((k) => k.key));
const FIGURE_KEYS = new Set(['designs', 'palette']);
const MAX_ROWS = 5000;

function entryAt(family: unknown, path: string, id: string): unknown {
  const sub = path.includes('/') ? (isObj(family) ? family[path.slice(path.indexOf('/') + 1)] : undefined) : family;
  if (Array.isArray(sub)) return sub.find((e) => isObj(e) && e.id === id);
  return isObj(sub) ? sub[id] : undefined;
}

function nameOf(e: unknown): string | null {
  if (!isObj(e)) return null;
  for (const k of ['name', 'title', 'label']) if (typeof e[k] === 'string' && (e[k] as string).trim()) return (e[k] as string).trim().slice(0, 120);
  return null;
}

function figuresOf(raw: unknown): Record<string, number> | null {
  if (!isObj(raw)) return null;
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(raw).slice(0, 40)) if (typeof v === 'number' && Number.isFinite(v) && /^[a-z0-9_.-]{1,60}$/i.test(k)) out[k] = v;
  return Object.keys(out).length ? out : null;
}

/** The contents index rows of a pack manifest, once per key and id, capped. What the pack keeps for the game master is not in it. */
export function contentsOf(d: Record<string, unknown>): ContentRow[] {
  const provides = isObj(d.provides) ? toldProvides(d.provides) : {};
  const other = isObj(provides.other) ? provides.other : {};
  const about = isObj(d.about) ? d.about : {};
  const figures = isObj(about.figures) ? about.figures : {};
  const rows: ContentRow[] = [];
  const seen = new Set<string>();
  for (const key of Object.keys(other).sort()) {
    if (!byIdKeys.has(key)) continue;
    for (const [path, id] of thingsOf(key, other[key])) {
      const k = `${key}\u0000${id}`;
      if (seen.has(k) || rows.length >= MAX_ROWS) continue;
      seen.add(k);
      rows.push({
        key, thing_id: id.slice(0, 200), name: nameOf(entryAt(other[key], path, id)),
        figures: FIGURE_KEYS.has(key) ? figuresOf(figures[`${key}/${id}`]) : null
      });
    }
  }
  return rows;
}
