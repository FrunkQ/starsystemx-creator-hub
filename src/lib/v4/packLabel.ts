// What a pack is, said truthfully (store packs design sections 3, 4 and 9.5; SP1 and SP3). The store's copy of SSE4's
// `packages/ui-contract/src/pack-label.ts` (and the kernel's `crates/sse-pack/src/label.rs`), reading a copy of the same
// table (`pack-contents.json`, from SSE4 `crates/sse-pack/pack-contents.json`) and passing the same shared cases
// (`tests/fixtures/v4/pack-kind-cases.json`), so the app and the store cannot disagree. Change the table in SSE4 first
// and copy it here; never edit only this copy.
//
// Kind is a label read from the contents, never a permission (Alex, 27 Nov 2026 12:05 UTC: "sneaking physics in is
// fine - it will ALSO be categorised as physics"). Nothing here refuses a pack.
import table from "./pack-contents.json";

/** A pack manifest as read from its file: only the fields this reads. */
export interface PackDoc {
  kind?: string[];
  about?: unknown;
  replaces?: unknown[];
  provides?: { other?: unknown; [k: string]: unknown };
  [k: string]: unknown;
}

export interface PackAbout {
  title?: string;
  summary?: string;
  maker?: { name: string; handle?: string };
  shelf?: string;
  credits: { text: string; url?: string; licence?: string }[];
  notice?: { text: string; source?: string };
  fan_setting?: string;
  downloaded_data: string[];
  changes?: string;
}

export interface PackLabel {
  /** Every kind it is: written and worked out, physics first. */
  kinds: string[];
  /** Kinds the contents give that its author did not write; the card says so. */
  added: string[];
  /** Badge ids of what it carries (`physics`, `constructs`, `parts`, `setting`, `game-system`, `looks`). */
  what: string[];
  /** The card's line of words for each kind, in order. */
  lines: string[];
  /** Main shelf first, then every other shelf its contents give it. */
  shelves: string[];
  /** The contents that made it physics, so the card can name them. */
  physics_from: string[];
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const text = (v: unknown): string | undefined => (typeof v === "string" && v.trim() ? v.trim() : undefined);

function credit(v: unknown): PackAbout["credits"][number] | undefined {
  if (typeof v === "string") return text(v) ? { text: text(v)! } : undefined;
  if (!isObj(v) || !text(v.text)) return undefined;
  const c: PackAbout["credits"][number] = { text: text(v.text)! };
  if (text(v.url)) c.url = text(v.url);
  if (text(v.licence)) c.licence = text(v.licence);
  return c;
}
const credits = (v: unknown) => (Array.isArray(v) ? v : v === undefined ? [] : [v]).map(credit).filter((c) => !!c) as PackAbout["credits"];
function notice(v: unknown): PackAbout["notice"] {
  if (!isObj(v) || !text(v.text)) return undefined;
  return text(v.source) ? { text: text(v.text)!, source: text(v.source)! } : { text: text(v.text)! };
}

/** A pack's `about`, from the top-level block and every older spelling; the top-level block wins field by field. */
export function aboutOf(p: PackDoc): PackAbout {
  const top = isObj(p.about) ? p.about : {};
  const other = isObj(p.provides?.other) ? (p.provides!.other as Obj) : {};
  const oldRaw = other.about;
  const old = isObj(oldRaw) ? oldRaw : {};
  const pick = (k: string) => text(top[k]) ?? text(old[k]);
  const makerOf = (m: unknown): PackAbout["maker"] =>
    typeof m === "string" && text(m) ? { name: text(m)! } : isObj(m) && text(m.name) ? (text(m.handle) ? { name: text(m.name)!, handle: text(m.handle)! } : { name: text(m.name)! }) : undefined;
  const list = (v: unknown) => (Array.isArray(v) ? v.map(text).filter((x): x is string => !!x) : []);
  const a: PackAbout = {
    credits: credits(top.credits).length ? credits(top.credits) : [...credits(old.credits), ...credits(other.credits), ...credits(other.credit)],
    downloaded_data: list(top.downloaded_data).length ? list(top.downloaded_data) : list(old.downloaded_data),
  };
  const title = text(top.title) ?? text(old.title) ?? text(old.label);
  const summary = text(top.summary) ?? text(old.summary) ?? text(old.text) ?? text(oldRaw);
  const maker = makerOf(top.maker) ?? makerOf(old.maker);
  const n = notice(top.notice) ?? notice(old.notice) ?? notice(other.notice);
  if (title) a.title = title;
  if (summary) a.summary = summary;
  if (maker) a.maker = maker;
  if (n) a.notice = n;
  for (const k of ["shelf", "fan_setting", "changes"] as const) {
    const v = pick(k);
    if (v) a[k] = v;
  }
  return a;
}

/** The keys a pack carries: non-empty parts of `provides`, every key of `provides.other`, and `replaces`. */
export function contentsKeys(p: PackDoc): string[] {
  const v = (p.provides ?? {}) as Obj;
  const has = (x: unknown) => (Array.isArray(x) ? x.length > 0 : isObj(x) ? Object.keys(x).length > 0 : false);
  const keys = ["quantity_kinds", "units", "flows", "boxes", "reference", "blocks"].filter((k) => has(v[k]));
  if (has(p.replaces)) keys.push("replaces");
  if (isObj(v.other)) keys.push(...Object.keys(v.other).sort());
  return keys;
}

export function whatOfKey(key: string): { id: string; kind: string } | undefined {
  const w = table.what.find((w) => w.keys.includes(key) || (w as { prefixes?: string[] }).prefixes?.some((x) => key.startsWith(x)));
  return w ? { id: w.id, kind: w.kind } : undefined;
}
export const isNeutralKey = (key: string) => table.neutral.includes(key);

/** The same as the kernel's `label_from`: from written kinds, contents keys and the author's shelf. */
export function labelFrom(written: readonly string[], keys: readonly string[], shelf?: string | null): PackLabel {
  const whatIds = new Set<string>();
  const worked = new Set<string>();
  const physics_from: string[] = [];
  for (const k of keys) {
    const w = whatOfKey(k);
    if (!w) continue;
    whatIds.add(w.id);
    worked.add(w.kind);
    if (w.kind === "physics") physics_from.push(k);
  }
  const writtenSet = new Set(written);
  const base = writtenSet.has("base-physics");
  const order = (k: string) => {
    const i = table.kinds.findIndex((r) => r.kind === k);
    return i < 0 ? Number.MAX_SAFE_INTEGER : i;
  };
  const kinds = [...new Set([...writtenSet, ...worked])].filter((k) => !(base && k === "physics")).sort((a, b) => order(a) - order(b) || (a < b ? -1 : a > b ? 1 : 0));
  const added = kinds.filter((k) => !writtenSet.has(k));
  const what = table.what.filter((w) => whatIds.has(w.id)).map((w) => w.id);
  const lines: string[] = [];
  for (const k of kinds) {
    const r = table.kinds.find((r) => r.kind === k);
    if (r && !lines.includes(r.words)) lines.push(r.words);
  }
  const given: string[] = [];
  for (const w of table.what) if (whatIds.has(w.id) && !given.includes(w.shelf)) given.push(w.shelf);
  const kindShelf = table.kind_shelf as Record<string, string>;
  for (const k of kinds) {
    if (table.what.some((w) => w.kind === k && whatIds.has(w.id))) continue;
    const s = kindShelf[k];
    if (s && !given.includes(s)) given.push(s);
  }
  const rank = (s: string) => {
    const i = table.shelves.findIndex((r) => r.id === s);
    return i < 0 ? Number.MAX_SAFE_INTEGER : i;
  };
  // Stable sort by rank, as the kernel's.
  const shelves = given.map((s, i) => [s, i] as const).sort((a, b) => rank(a[0]) - rank(b[0]) || a[1] - b[1]).map(([s]) => s);
  if (shelf && shelves.includes(shelf)) shelves.splice(shelves.indexOf(shelf), 1), shelves.unshift(shelf);
  return { kinds, added, what, lines, shelves, physics_from };
}

/** A pack's label from its contents (SP1). Never refuses. */
export function labelOf(p: PackDoc): PackLabel {
  return labelFrom(p.kind ?? [], contentsKeys(p), aboutOf(p).shelf);
}

/** A shelf's words for people. */
export function shelfWords(id: string): string {
  return table.shelves.find((s) => s.id === id)?.words ?? id;
}
