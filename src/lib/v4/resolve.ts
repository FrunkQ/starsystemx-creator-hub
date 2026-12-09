// THE "THIS NEEDS" PLAN (store packs design section 5, SP4). SSE4 sends what a pack (or a campaign's
// pin list) requires; the store answers, before anything is fetched, with the highest public version
// of each need that fits its range, its fingerprint, size, licence, maker and price, and its own
// needs followed all the way down. A need nobody has published is named. Suggest, never refuse: a
// missing need does not stop the plan, it is listed.
//
// PURE: the caller supplies `versionsOf(id)`, the store's rows for one pack id. Limits from design
// section 6.7: at most 32 packs and 8 levels of needs in one plan.

import { highestFitting, parseRange } from './semver';

export const PLAN_MAX_PACKS = 32;
export const PLAN_MAX_DEPTH = 8;

export interface Need { id: string; range: string }

/** One stored version, as the plan needs it. */
export interface VersionRow {
  pack_id: string;
  pack_version: string;
  slug: string;
  sha256: string;
  /** `pack_fingerprint` (0047); absent before it runs. */
  fingerprint?: string | null;
  byte_size: number;
  licence: string | null;
  requires: Need[] | null;
  state: string;
  maker: { name: string; handle: string | null } | null;
}

export interface PlannedPack {
  id: string;
  version: string;
  slug: string;
  sha256: string;
  /** SSE4's fingerprint as reported at publish, or null (0047). */
  fingerprint: string | null;
  byteSize: number;
  licence: string | null;
  maker: VersionRow['maker'];
  /** Every pack is free until paid packs are switched on (PP). */
  price: 'free';
  /** `withdrawn`: taken off the shelf by its maker, still served. */
  listed: boolean;
  /** What this one needs, as asked. */
  needs: Need[];
  /** Which needs brought it in ("id@range"). */
  neededBy: string[];
  depth: number;
}

export interface Missing { id: string; range: string; why: string; neededBy: string }

export interface Plan {
  /** Bottom first: every pack after the packs it needs, so the app can stack them in this order. */
  packs: PlannedPack[];
  missing: Missing[];
  totalBytes: number;
  /** True when a limit stopped the plan before it was complete. */
  cut: boolean;
  limits: { packs: number; depth: number };
}

/** `id@range,id@range` from a query string; a malformed one is named, not dropped. */
export function parseNeeds(raw: string): { needs: Need[]; bad: string[] } {
  const needs: Need[] = [];
  const bad: string[] = [];
  for (const part of raw.split(/;|,(?=\s*[a-z0-9_-]+\.[a-z0-9_.-]+@)/).map((s) => s.trim()).filter(Boolean)) {
    const at = part.indexOf('@');
    const id = at < 0 ? part : part.slice(0, at);
    const range = at < 0 ? '*' : part.slice(at + 1);
    if (!/^[a-z0-9_-]+(\.[a-z0-9_-]+)+$/.test(id) || !parseRange(range)) bad.push(part);
    else needs.push({ id, range });
  }
  return { needs, bad };
}

const SERVED = new Set(['public', 'withdrawn']);

export async function plan(top: Need[], versionsOf: (id: string) => Promise<VersionRow[]>): Promise<Plan> {
  const chosen = new Map<string, PlannedPack>();
  const order: string[] = [];
  const missing: Missing[] = [];
  const rows = new Map<string, VersionRow[]>();
  let cut = false;

  async function visit(n: Need, by: string, depth: number, path: string[]): Promise<void> {
    const key = `${n.id}@${n.range}`;
    const have = chosen.get(n.id);
    if (have) {
      if (!have.neededBy.includes(by)) have.neededBy.push(by);
      return;
    }
    if (path.includes(n.id)) return; // a loop of needs: the first visit places it
    if (depth > PLAN_MAX_DEPTH || chosen.size >= PLAN_MAX_PACKS) { cut = true; return; }
    if (!rows.has(n.id)) rows.set(n.id, await versionsOf(n.id));
    const all = rows.get(n.id)!;
    const served = all.filter((r) => SERVED.has(r.state));
    const v = highestFitting(served.map((r) => r.pack_version), n.range);
    if (!v) {
      const why = !all.length ? 'nobody has published it on Explorers'
        : !served.length ? 'it is not available on Explorers just now'
        : `no published version fits ${n.range} (there is ${served.map((r) => r.pack_version).join(', ')})`;
      missing.push({ id: n.id, range: n.range, why, neededBy: by });
      return;
    }
    const r = served.find((x) => x.pack_version === v)!;
    const needs = (r.requires ?? []).filter((x) => x && typeof x.id === 'string' && typeof x.range === 'string');
    const p: PlannedPack = {
      id: r.pack_id, version: v, slug: r.slug, sha256: r.sha256, fingerprint: r.fingerprint ?? null, byteSize: r.byte_size, licence: r.licence,
      maker: r.maker, price: 'free', listed: r.state === 'public', needs, neededBy: [by], depth
    };
    chosen.set(n.id, p);
    for (const x of needs) await visit(x, key, depth + 1, [...path, n.id]);
    order.push(n.id); // after its needs: bottom first
  }

  for (const n of top) await visit(n, 'you', 1, []);
  const packs = order.map((id) => chosen.get(id)!);
  return { packs, missing, totalBytes: packs.reduce((s, p) => s + p.byteSize, 0), cut, limits: { packs: PLAN_MAX_PACKS, depth: PLAN_MAX_DEPTH } };
}
