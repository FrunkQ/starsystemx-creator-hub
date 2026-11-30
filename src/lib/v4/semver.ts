// VERSION RANGES, read the way SSE4's kernel reads them (the Rust `semver` crate, Cargo's rules), so the
// store's resolve plan picks a version the app's stack check will accept (SP4).
//
//   "^1.2"  >=1.2.0 <2.0.0      "^0.1" >=0.1.0 <0.2.0      "^0.0.3" =0.0.3
//   "~1.2"  >=1.2.0 <1.3.0      "1.2"  same as "^1.2"      "=1.2.3", ">=1.0, <2", "*"
// A pre-release version (1.0.0-beta) is chosen only by a range that names a pre-release of the same
// major.minor.patch, as Cargo does.

export type Ver = [number, number, number, string];

export function parseVersion(s: string): Ver | null {
  const m = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/.exec(s.trim());
  return m ? [Number(m[1]), Number(m[2]), Number(m[3]), m[4] ?? ''] : null;
}

function cmpPre(a: string, b: string): number {
  if (a === b) return 0;
  if (!a) return 1;
  if (!b) return -1;
  const x = a.split('.'), y = b.split('.');
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    if (x[i] === undefined) return -1;
    if (y[i] === undefined) return 1;
    const nx = /^\d+$/.test(x[i]!), ny = /^\d+$/.test(y[i]!);
    if (nx && ny) { const d = Number(x[i]) - Number(y[i]); if (d) return Math.sign(d); }
    else if (nx !== ny) return nx ? -1 : 1;
    else if (x[i] !== y[i]) return x[i]! < y[i]! ? -1 : 1;
  }
  return 0;
}

export function compare(a: Ver, b: Ver): number {
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return Math.sign((a[i] as number) - (b[i] as number));
  return cmpPre(a[3], b[3]);
}

interface Comparator { op: string; v: Ver; parts: number; pre: string }

function comparator(raw: string): Comparator[] | null {
  const m = /^(\^|~|=|>=|<=|>|<)?\s*(\d+|\*)(?:\.(\d+|\*))?(?:\.(\d+|\*))?(?:-([0-9A-Za-z.-]+))?$/.exec(raw.trim());
  if (!m) return null;
  const nums = [m[2], m[3], m[4]].filter((x) => x !== undefined && x !== '*') as string[];
  if (m[2] === '*') return [];
  const parts = nums.length;
  const v: Ver = [Number(nums[0] ?? 0), Number(nums[1] ?? 0), Number(nums[2] ?? 0), m[5] ?? ''];
  return [{ op: m[1] ?? '^', v, parts, pre: m[5] ?? '' }];
}

/** A range's comparators, or null when it is not a range. */
export function parseRange(range: string): Comparator[] | null {
  const out: Comparator[] = [];
  for (const piece of range.split(',')) {
    const c = comparator(piece);
    if (!c) return null;
    out.push(...c);
  }
  return out;
}

function one(c: Comparator, v: Ver): boolean {
  const [M, m, p] = c.v;
  const lo: Ver = [M, m, p, c.pre];
  const ge = compare(v, lo) >= 0;
  const below = (x: Ver) => compare(v, x) < 0;
  switch (c.op) {
    case '=':
      if (c.parts === 3) return compare(v, lo) === 0;
      return c.parts === 2 ? v[0] === M && v[1] === m : v[0] === M;
    case '>': return c.parts === 3 ? compare(v, lo) > 0 : c.parts === 2 ? !below([M, m + 1, 0, '']) : !below([M + 1, 0, 0, '']);
    case '>=': return ge;
    case '<': return below(lo);
    case '<=': return c.parts === 3 ? compare(v, lo) <= 0 : c.parts === 2 ? below([M, m + 1, 0, '']) : below([M + 1, 0, 0, '']);
    case '~': return ge && (c.parts === 1 ? below([M + 1, 0, 0, '']) : below([M, m + 1, 0, '']));
    default: // caret
      if (!ge) return false;
      if (M > 0 || c.parts === 1) return below([M + 1, 0, 0, '']);
      if (m > 0 || c.parts === 2) return below([0, m + 1, 0, '']);
      return below([0, 0, p + 1, '']);
  }
}

/** Does `version` fit `range`? A version or range that cannot be read fits nothing. */
export function satisfies(version: string, range: string): boolean {
  const v = parseVersion(version);
  const cs = parseRange(range);
  if (!v || !cs) return false;
  if (v[3] && !cs.some((c) => c.pre && c.v[0] === v[0] && c.v[1] === v[1] && c.v[2] === v[2])) return false;
  return cs.every((c) => one(c, v));
}

/** The highest of `versions` that fits `range`, or null. */
export function highestFitting(versions: string[], range: string): string | null {
  let best: { s: string; v: Ver } | null = null;
  for (const s of versions) {
    const v = parseVersion(s);
    if (v && satisfies(s, range) && (!best || compare(v, best.v) > 0)) best = { s, v };
  }
  return best?.s ?? null;
}
