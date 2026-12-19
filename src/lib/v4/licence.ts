// LICENCE IDS AND THE BUILT-ON LIST (SSE4 push to the store design section 6, accepted by the owner
// 9 Dec 2026, PH4; D-110). PURE: no I/O.
//
// One short list, the same in the app and on the store. A licence written in a file that is not on
// the list is shown as written and treated as "all rights reserved" by every program. The store also
// READS a few licences that are not offered (Apache-2.0, MIT) and SPDX expressions joining known
// licences with AND / OR, so a mixed data-and-code pack shows its real terms (D-117).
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
/** A licence a maker may CHOOSE for a push (the shared list). */
export type LicenceId = (typeof LICENCE_IDS)[number];
export const DEFAULT_LICENCE: LicenceId = (ROWS.find((r) => r.default)?.id as LicenceId) ?? 'CC-BY-4.0';

// LICENCES READ BUT NOT OFFERED (D-117). SSE4's own packs carry code under Apache-2.0 beside data under
// CC BY 4.0 ("CC-BY-4.0 AND Apache-2.0"), and code elsewhere comes under MIT. The store must READ these
// to show a mixed pack's real terms; they are not on the shared list, so the app never offers them for a
// push. When SSE4's push-goes.json lists one of them, its row there wins and the entry here is unused.
const READ_ONLY_ROWS: LicenceRow[] = [
  { id: 'Apache-2.0', words: 'Apache 2.0', may: 'use, copy and change, with credit', copy: true, share_alike: false, non_commercial: false },
  { id: 'MIT', words: 'MIT', may: 'use, copy and change, with credit', copy: true, share_alike: false, non_commercial: false }
];
const ALL_ROWS: LicenceRow[] = [...ROWS, ...READ_ONLY_ROWS.filter((r) => !ROWS.some((x) => x.id === r.id))];
/** Every single licence id the store understands: the shared list plus the read-only ones. */
export type KnownLicence = LicenceId | 'Apache-2.0' | 'MIT';
export const KNOWN_LICENCES = ALL_ROWS.map((r) => r.id) as KnownLicence[];

/**
 * A licence as the store keeps it: one known id, or an SPDX expression built only of known ids joined
 * by AND / OR, written canonically ("CC-BY-4.0 AND Apache-2.0"). Kept in v4_items/v4_listings.licence_id.
 */
export type LicenceTerms = string;

interface Rules { copy: boolean; share_alike: boolean; non_commercial: boolean; credit: boolean }
const rulesOfRow = (r: LicenceRow): Rules =>
  ({ copy: r.copy, share_alike: r.share_alike, non_commercial: r.non_commercial, credit: r.copy && r.id !== 'CC0-1.0' && r.id !== 'all-rights-reserved' });
const ROW_BY_ID = new Map(ALL_ROWS.map((r) => [r.id, r]));

export const LICENCE_RULES: Record<LicenceId, { copy: boolean; share_alike: boolean; non_commercial: boolean }> =
  Object.fromEntries(ROWS.map((r) => [r.id, { copy: r.copy, share_alike: r.share_alike, non_commercial: r.non_commercial }])) as never;

const URLS: Record<KnownLicence, string | null> = {
  'CC-BY-4.0': 'https://creativecommons.org/licenses/by/4.0/',
  'CC-BY-SA-4.0': 'https://creativecommons.org/licenses/by-sa/4.0/',
  'CC-BY-NC-4.0': 'https://creativecommons.org/licenses/by-nc/4.0/',
  'CC0-1.0': 'https://creativecommons.org/publicdomain/zero/1.0/',
  'Apache-2.0': 'https://www.apache.org/licenses/LICENSE-2.0',
  'MIT': 'https://opensource.org/license/mit',
  'all-rights-reserved': null
};
export const LICENCE_WORDS: Record<KnownLicence, { label: string; may: string; url: string | null }> =
  Object.fromEntries(ALL_ROWS.map((r) => [r.id, { label: r.words, may: r.may, url: URLS[r.id as KnownLicence] ?? null }])) as never;

// The usual spellings of each single licence, after lower-casing and turning spaces into hyphens.
const SPELLINGS: Record<string, KnownLicence> = {
  'cc-by-4.0': 'CC-BY-4.0', 'cc-by-4': 'CC-BY-4.0', 'cc-by': 'CC-BY-4.0',
  'cc-by-sa-4.0': 'CC-BY-SA-4.0', 'cc-by-sa-4': 'CC-BY-SA-4.0', 'cc-by-sa': 'CC-BY-SA-4.0',
  'cc-by-nc-4.0': 'CC-BY-NC-4.0', 'cc-by-nc-4': 'CC-BY-NC-4.0', 'cc-by-nc': 'CC-BY-NC-4.0',
  'cc0-1.0': 'CC0-1.0', 'cc0': 'CC0-1.0', 'cc-zero': 'CC0-1.0', 'public-domain': 'CC0-1.0',
  'apache-2.0': 'Apache-2.0', 'apache-2': 'Apache-2.0', 'apache-license-2.0': 'Apache-2.0', 'apache-license-version-2.0': 'Apache-2.0',
  'mit': 'MIT', 'mit-license': 'MIT',
  'all-rights-reserved': 'all-rights-reserved'
};
function singleOf(phrase: string): KnownLicence | null {
  const k = phrase.trim().toLowerCase().replace(/[\s_]+/g, '-').replace(/^creative-commons-/, 'cc-');
  return k ? SPELLINGS[k] ?? null : null;
}

// THE EXPRESSION TREE. SPDX precedence: WITH binds tightest, then AND, then OR; brackets group.
type Node = { op: 'id'; id: KnownLicence } | { op: 'and' | 'or'; of: Node[] };
export type LicenceReading = { ok: true; terms: LicenceTerms; node: Node } | { ok: false; why: string };

/**
 * Read a written licence: one licence in any usual spelling, or an SPDX expression of known licences
 * joined by AND / OR (brackets allowed). Anything else is not understood, and says why: an unknown
 * licence anywhere in it, or an exception (WITH), which the store does not judge.
 */
export function readLicence(raw: unknown): LicenceReading {
  if (typeof raw !== 'string' || !raw.trim()) return { ok: false, why: 'it names no licence' };
  const toks = raw.replace(/([()])/g, ' $1 ').trim().split(/\s+/);
  let i = 0;
  const isOp = (t: string | undefined, op: string) => !!t && t.toUpperCase() === op;
  const fail = (why: string): never => { throw new Error(why); };
  const atom = (): Node => {
    if (toks[i] === '(') {
      i++;
      const n = orExpr();
      if (toks[i] !== ')') fail('its brackets do not close');
      i++;
      return n;
    }
    const words: string[] = [];
    while (i < toks.length && toks[i] !== '(' && toks[i] !== ')' && !isOp(toks[i], 'AND') && !isOp(toks[i], 'OR') && !isOp(toks[i], 'WITH')) words.push(toks[i++]);
    if (!words.length) fail('a licence is missing beside AND or OR');
    const phrase = words.join(' ');
    const id = singleOf(phrase);
    if (!id) fail(`"${phrase}" is not a licence the store knows (${KNOWN_LICENCES.join(', ')})`);
    if (isOp(toks[i], 'WITH')) fail(`licence exceptions ("WITH ${toks[i + 1] ?? ''}") are not judged here`);
    return { op: 'id', id: id! };
  };
  const join = (op: 'and' | 'or', parts: Node[]): Node => {
    const flat: Node[] = [];
    for (const p of parts) for (const q of p.op === op ? p.of : [p]) if (!flat.some((f) => termsOf(f) === termsOf(q))) flat.push(q);
    return flat.length === 1 ? flat[0] : { op, of: flat };
  };
  const andExpr = (): Node => {
    const parts = [atom()];
    while (isOp(toks[i], 'AND')) { i++; parts.push(atom()); }
    return join('and', parts);
  };
  const orExpr = (): Node => {
    const parts = [andExpr()];
    while (isOp(toks[i], 'OR')) { i++; parts.push(andExpr()); }
    return join('or', parts);
  };
  try {
    const node = orExpr();
    if (i < toks.length) fail(`"${toks.slice(i).join(' ')}" was not understood`);
    return { ok: true, terms: termsOf(node), node };
  } catch (e) {
    return { ok: false, why: (e as Error).message };
  }
}

function termsOf(n: Node, inside = false): string {
  if (n.op === 'id') return n.id;
  const s = n.of.map((p) => termsOf(p, true)).join(n.op === 'and' ? ' AND ' : ' OR ');
  return inside && n.op === 'or' ? `(${s})` : s;
}

// What a tree allows. AND: every part's terms apply at once (copy only if all allow it; share-alike or
// non-commercial if any part is). OR: whoever uses it picks one, so the most open choice is the one
// that counts: copying beats not, then not non-commercial, then not share-alike, then no credit.
interface Allowed extends Rules { carry: KnownLicence[]; ids: KnownLicence[] }
function allowedOf(n: Node): Allowed {
  if (n.op === 'id') {
    const r = rulesOfRow(ROW_BY_ID.get(n.id)!);
    return { ...r, carry: r.share_alike ? [n.id] : [], ids: [n.id] };
  }
  const parts = n.of.map(allowedOf);
  if (n.op === 'and') {
    const copy = parts.every((p) => p.copy);
    return {
      copy, share_alike: copy && parts.some((p) => p.share_alike), non_commercial: copy && parts.some((p) => p.non_commercial),
      credit: copy && parts.some((p) => p.credit), carry: copy ? parts.flatMap((p) => p.carry) : [], ids: parts.flatMap((p) => p.ids)
    };
  }
  const score = (p: Allowed) => (p.copy ? 8 : 0) + (p.non_commercial ? 0 : 4) + (p.share_alike ? 0 : 2) + (p.credit ? 0 : 1);
  return parts.reduce((best, p) => (score(p) > score(best) ? p : best));
}

/**
 * The licence terms a written licence names, canonical ("CC-BY-4.0", "CC-BY-4.0 AND Apache-2.0"), or
 * null when it is not understood (then it is shown as written and treated as all rights reserved).
 */
export function licenceIdOf(raw: unknown): LicenceTerms | null {
  const r = readLicence(raw);
  return r.ok ? r.terms : null;
}

/** Why a written licence is not understood, in words; null when it is. */
export function licenceProblem(raw: unknown): string | null {
  const r = readLicence(raw);
  return r.ok ? null : r.why;
}

/** What every program treats a licence as: its terms, or all rights reserved when they are not understood. */
export const effectiveLicence = (raw: unknown): LicenceTerms => licenceIdOf(raw) ?? 'all-rights-reserved';

/** The rules of a licence's terms (one id or an expression); not understood counts as all rights reserved. */
export function licenceRules(terms: LicenceTerms | null): Allowed {
  const r = readLicence(terms ?? '');
  return allowedOf(r.ok ? r.node : { op: 'id', id: 'all-rights-reserved' });
}

/** Whether others may copy and change work under these terms. */
export const allowsCopy = (terms: LicenceTerms) => licenceRules(terms).copy;

/**
 * How a licence reads on a page: its label ("CC BY 4.0 and Apache 2.0"), what others may do, and each
 * licence in it with its link. Terms that are not understood show the words as written, as all rights
 * reserved.
 */
export function licenceWords(terms: LicenceTerms | null, asWritten?: string | null):
  { label: string; may: string; url: string | null; parts: { id: KnownLicence; label: string; url: string | null }[]; pieces: { text: string; url: string | null }[] } {
  const r = readLicence(terms ?? '');
  if (!r.ok) {
    const arr = LICENCE_WORDS['all-rights-reserved'];
    return { label: asWritten || arr.label, may: arr.may, url: null, parts: [], pieces: [{ text: asWritten || arr.label, url: null }] };
  }
  const n = r.node;
  if (n.op === 'id') return { ...LICENCE_WORDS[n.id], parts: [{ id: n.id, ...LICENCE_WORDS[n.id] }], pieces: [{ text: LICENCE_WORDS[n.id].label, url: LICENCE_WORDS[n.id].url }] };
  // The label as pieces, each licence with its own link, so a page can link every part of "A and B".
  const pieces = (m: Node, inside = false): { text: string; url: string | null }[] => {
    if (m.op === 'id') return [{ text: LICENCE_WORDS[m.id].label, url: LICENCE_WORDS[m.id].url }];
    const out: { text: string; url: string | null }[] = [];
    m.of.forEach((p, k) => { if (k) out.push({ text: m.op === 'and' ? ' and ' : ' or ', url: null }); out.push(...pieces(p, true)); });
    return inside && m.op === 'or' ? [{ text: '(', url: null }, ...out, { text: ')', url: null }] : out;
  };
  const labelPieces = pieces(n);
  const a = allowedOf(n);
  let may: string;
  if (!a.copy) may = LICENCE_WORDS['all-rights-reserved'].may;
  else if (!a.credit && !a.share_alike && !a.non_commercial) may = 'anything';
  else {
    may = 'use, copy and change' + (a.credit ? ', with credit' : '');
    if (a.share_alike) may += `; copies carry ${[...new Set(a.carry)].map((c) => LICENCE_WORDS[c].label).join(' and ')}`;
    if (a.non_commercial) may += '; never for sale';
  }
  if (n.op === 'or') may = `pick one licence; with the most open, ${may}`;
  const parts = [...new Set(allIds(n))].map((id) => ({ id, ...LICENCE_WORDS[id] }));
  return { label: labelPieces.map((p) => p.text).join(''), may, url: null, parts, pieces: labelPieces };
}
function allIds(n: Node): KnownLicence[] { return n.op === 'id' ? [n.id] : n.of.flatMap(allIds); }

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
 * copy (not all rights reserved, not paid); a copy of share-alike work carries that share-alike licence;
 * a copy of non-commercial work is never priced. Licences may be expressions (D-117): every part of an
 * AND applies, and an OR counts as its most open choice. Entries naming packs not on this store are the
 * app's word and pass unchecked. Answers problems in words, empty when it passes.
 */
export function checkBuiltOn(
  list: BuiltOn[], served: Map<string, ServedSource | null>, own: { licence: LicenceTerms; priced: boolean }
): string[] {
  const problems: string[] = [];
  const ownIds = new Set(licenceRules(own.licence).ids);
  for (const e of flatBuiltOn(list)) {
    const src = served.get(`${e.pack}@${e.version}`);
    if (!src) continue;
    const theirs = src.licence_id ?? effectiveLicence(src.licence);
    const rules = licenceRules(theirs);
    const name = `"${src.title}" (${e.pack} ${e.version})`;
    const missing = rules.carry.filter((c) => !ownIds.has(c));
    if (src.priced) problems.push(`it is built on ${name}, a paid pack, which may not be copied into other work`);
    else if (!rules.copy) problems.push(`it is built on ${name}, whose licence (all rights reserved) does not allow copies`);
    else if (rules.share_alike && missing.length) problems.push(`it is built on ${name}, which is share-alike: a copy must carry ${missing.map((c) => LICENCE_WORDS[c].label).join(' and ')} too`);
    else if (rules.non_commercial && own.priced) problems.push(`it is built on ${name}, which is non-commercial: it can never be sold`);
  }
  return problems;
}
