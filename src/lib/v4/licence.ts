// LICENCE IDS AND THE BUILT-ON LIST (SSE4 push to the store design section 6, accepted by the owner
// 9 Dec 2026, PH4; D-110). PURE: no I/O.
//
// One short list, the same in the app and on the store. A licence written in a file that is not on
// the list is shown as written and treated as "all rights reserved" by every program.
//
// `built_on` is the credit a copy carries by itself: the pack id, version and maker it came from, its
// licence, and that source's own list. It only grows. The store checks each entry that names a pack
// it serves: the pack exists, its licence allowed the copy, and the new licence honours it.
import goesTable from './push-goes.json';

// THE LIST AND ITS RULES are read from SSE4's goes table (push-goes.json `licences`, copied whole), so
// the app and the store judge a built-on chain the same way.
interface LicenceRow { id: string; words: string; may: string; copy: boolean; share_alike: boolean; non_commercial: boolean; default?: boolean }
const ROWS = (goesTable as unknown as { licences: LicenceRow[] }).licences;

export const LICENCE_IDS = ['CC-BY-4.0', 'CC-BY-SA-4.0', 'CC-BY-NC-4.0', 'CC0-1.0', 'all-rights-reserved'] as const;
export type LicenceId = (typeof LICENCE_IDS)[number];
export const DEFAULT_LICENCE: LicenceId = (ROWS.find((r) => r.default)?.id as LicenceId) ?? 'CC-BY-4.0';
export const LICENCE_RULES: Record<LicenceId, { copy: boolean; share_alike: boolean; non_commercial: boolean }> =
  Object.fromEntries(ROWS.map((r) => [r.id, { copy: r.copy, share_alike: r.share_alike, non_commercial: r.non_commercial }])) as never;

const URLS: Record<LicenceId, string | null> = {
  'CC-BY-4.0': 'https://creativecommons.org/licenses/by/4.0/',
  'CC-BY-SA-4.0': 'https://creativecommons.org/licenses/by-sa/4.0/',
  'CC-BY-NC-4.0': 'https://creativecommons.org/licenses/by-nc/4.0/',
  'CC0-1.0': 'https://creativecommons.org/publicdomain/zero/1.0/',
  'all-rights-reserved': null
};
export const LICENCE_WORDS: Record<LicenceId, { label: string; may: string; url: string | null }> =
  Object.fromEntries(ROWS.map((r) => [r.id, { label: r.words, may: r.may, url: URLS[r.id as LicenceId] ?? null }])) as never;

/**
 * The licence id a written licence names, or null when it names none from the list (then it is shown
 * as written and treated as all rights reserved). Reads the ids themselves and the usual spellings
 * ("CC BY 4.0", "cc-by-sa-4.0", "CC0").
 */
export function licenceIdOf(raw: unknown): LicenceId | null {
  if (typeof raw !== 'string') return null;
  // An SPDX expression of several ("CC-BY-4.0 AND Apache-2.0", the official spaceflight packs: data under CC BY,
  // code under Apache): AND is held to the strictest of its parts, OR to the freest; any part not on the list
  // makes the whole unknown (shown as written, all rights reserved).
  const and = raw.split(/\s+AND\s+/);
  const or = raw.split(/\s+OR\s+/);
  if (and.length > 1 || or.length > 1) {
    const ids = (and.length > 1 ? and : or).map((p) => licenceIdOf(p.replace(/^\(|\)$/g, '')));
    if (ids.some((x) => x === null)) return null;
    const rank = (x: LicenceId) => STRICTNESS.indexOf(x);
    return (ids as LicenceId[]).reduce((a, b) => ((and.length > 1 ? rank(b) > rank(a) : rank(b) < rank(a)) ? b : a));
  }
  const k = raw.trim().toLowerCase().replace(/[\s_]+/g, '-').replace(/^creative-commons-/, 'cc-');
  if (!k) return null;
  const table: Record<string, LicenceId> = {
    'cc-by-4.0': 'CC-BY-4.0', 'cc-by-4': 'CC-BY-4.0', 'cc-by': 'CC-BY-4.0',
    'cc-by-sa-4.0': 'CC-BY-SA-4.0', 'cc-by-sa-4': 'CC-BY-SA-4.0', 'cc-by-sa': 'CC-BY-SA-4.0',
    'cc-by-nc-4.0': 'CC-BY-NC-4.0', 'cc-by-nc-4': 'CC-BY-NC-4.0', 'cc-by-nc': 'CC-BY-NC-4.0',
    'cc0-1.0': 'CC0-1.0', 'cc0': 'CC0-1.0', 'cc-zero': 'CC0-1.0', 'public-domain': 'CC0-1.0',
    'all-rights-reserved': 'all-rights-reserved',
    // Permissive software licences ask for credit and allow copying and change: the same rules as CC BY.
    'apache-2.0': 'CC-BY-4.0', 'mit': 'CC-BY-4.0', 'bsd-2-clause': 'CC-BY-4.0', 'bsd-3-clause': 'CC-BY-4.0', 'isc': 'CC-BY-4.0'
  };
  return table[k] ?? null;
}

/** Freest first: the order an SPDX AND or OR of licences is judged by. */
const STRICTNESS: LicenceId[] = ['CC0-1.0', 'CC-BY-4.0', 'CC-BY-SA-4.0', 'CC-BY-NC-4.0', 'all-rights-reserved'];

/** What every program treats a licence as: its id, or all rights reserved when it names none from the list. */
export const effectiveLicence = (raw: unknown): LicenceId => licenceIdOf(raw) ?? 'all-rights-reserved';

/** Whether others may copy and change work under this licence. */
export const allowsCopy = (id: LicenceId) => LICENCE_RULES[id]?.copy ?? false;

export interface BuiltOn {
  pack: string;
  version: string;
  maker: string | null;
  licence: string | null;
  built_on: BuiltOn[];
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const s = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

/**
 * A file's `built_on` list read as written (pack `about.built_on`, campaign top-level `built_on`).
 * Entries without a pack id and version are reported, not dropped silently. Nesting is capped so a
 * hand-built file cannot make the reading deep.
 */
export function readBuiltOn(v: unknown, depth = 0): { list: BuiltOn[]; problems: string[] } {
  const problems: string[] = [];
  if (v === undefined || v === null) return { list: [], problems };
  if (!Array.isArray(v)) return { list: [], problems: ['its built-on list is not a list'] };
  if (depth > 8) return { list: [], problems: ['its built-on list is nested too deep'] };
  const list: BuiltOn[] = [];
  for (const e of v.slice(0, 200)) {
    if (!isObj(e) || !s(e.pack, 120) || !s(e.version, 60)) { problems.push('an entry in its built-on list names no pack and version'); continue; }
    const inner = readBuiltOn(e.built_on, depth + 1);
    problems.push(...inner.problems);
    list.push({ pack: s(e.pack, 120), version: s(e.version, 60), maker: s(e.maker, 120) || null, licence: s(e.licence, 120) || null, built_on: inner.list });
  }
  return { list, problems };
}

/** Every entry of a built-on list, the nested ones too, once each by pack and version. */
export function flatBuiltOn(list: BuiltOn[]): BuiltOn[] {
  const seen = new Set<string>();
  const out: BuiltOn[] = [];
  const walk = (l: BuiltOn[]) => {
    for (const e of l) {
      const k = `${e.pack}@${e.version}`;
      if (!seen.has(k)) { seen.add(k); out.push(e); }
      walk(e.built_on);
    }
  };
  walk(list);
  return out;
}

/** What the store knows of a pack version it serves, for the check. Null when it serves none. */
export interface ServedSource { title: string; licence: string; licence_id: string | null; priced: boolean }

/**
 * THE BUILT-ON CHECK (design 6.2). Each entry naming a pack this store serves: its licence allowed the
 * copy (not all rights reserved, not paid); a copy of share-alike work is share-alike; a copy of
 * non-commercial work is never priced. Entries naming packs not on this store are the app's word and
 * pass unchecked. Answers problems in words, empty when it passes.
 */
export function checkBuiltOn(
  list: BuiltOn[], served: Map<string, ServedSource | null>, own: { licence: LicenceId; priced: boolean }
): string[] {
  const problems: string[] = [];
  for (const e of flatBuiltOn(list)) {
    const src = served.get(`${e.pack}@${e.version}`);
    if (!src) continue;
    const theirs = (src.licence_id as LicenceId | null) ?? effectiveLicence(src.licence);
    const name = `"${src.title}" (${e.pack} ${e.version})`;
    if (src.priced) problems.push(`it is built on ${name}, a paid pack, which may not be copied into other work`);
    else if (!allowsCopy(theirs)) problems.push(`it is built on ${name}, whose licence (all rights reserved) does not allow copies`);
    else if (LICENCE_RULES[theirs]?.share_alike && own.licence !== theirs) problems.push(`it is built on ${name}, which is share-alike: a copy must carry ${LICENCE_WORDS[theirs].label} too`);
    else if (LICENCE_RULES[theirs]?.non_commercial && own.priced) problems.push(`it is built on ${name}, which is non-commercial: it can never be sold`);
  }
  return problems;
}
