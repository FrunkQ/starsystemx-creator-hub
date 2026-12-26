// WHAT A PACK REQUIRES, AS A VISITOR READS IT (D-121): each pack it needs, and each pack those need, with
// where it is available, what it is and its licence. PURE: the caller supplies the store's rows. The choice
// of version is the same plan SSE4 is given (resolve.ts), so the page and the app never disagree.
import { plan, type Need, type VersionRow } from './resolve';
import { licenceIdOf, licenceWords } from './licence';
import { BUILT_IN_PACKS } from './builtInPacks';

/** A stored version with the words a page shows. */
export interface DescribedRow extends VersionRow {
  title: string;
  summary: string | null;
}

export interface RequiredPack {
  id: string;
  range: string;
  title: string;
  /** What it is, in a line; null when nobody here knows. */
  what: string | null;
  maker: string | null;
  licence: { text: string; url: string | null }[] | null;
  /** On Explorers; always in SSE4; shipped with SSE4 but added by hand; or not available here, and why. */
  where: 'explorers' | 'sse4' | 'sse4-add' | 'missing';
  why: string | null;
  /** Its page, and the version SSE4 would fetch, when it is on Explorers. */
  url: string | null;
  version: string | null;
  versionUrl: string | null;
  /** The pack that brings it in, when it is not this one directly. */
  via: string | null;
}

export interface Requires { packs: RequiredPack[]; cut: boolean }

export async function describeRequires(needs: Need[], rowsOf: (id: string) => Promise<DescribedRow[]>): Promise<Requires> {
  const rows = new Map<string, DescribedRow>();
  const p = await plan(needs, async (id) => {
    if (BUILT_IN_PACKS.has(id)) return []; // comes with the app: never looked up
    const found = await rowsOf(id);
    for (const r of found) rows.set(r.slug, r);
    return found;
  });
  const titles = new Map(p.packs.map((x) => [x.id, rows.get(x.slug)?.title ?? x.id]));
  /** null when this pack needs it itself, else the title of the first pack that does. */
  const viaOf = (id: string, by: string[]) =>
    needs.some((n) => n.id === id) || !by.length ? null : titles.get(by[0]!.split('@')[0]!) ?? by[0]!.split('@')[0]!;
  const words = (raw: string | null) => licenceWords(licenceIdOf(raw), raw).pieces;

  const onStore: RequiredPack[] = p.packs.map((x) => {
    const r = rows.get(x.slug)!;
    const from = needs.find((n) => n.id === x.id) ?? p.packs.flatMap((q) => q.needs).find((n) => n.id === x.id);
    return {
      id: x.id, range: from?.range ?? '*', title: r.title, what: r.summary,
      maker: x.maker?.name ?? null, licence: words(x.licence), where: 'explorers', why: null,
      url: `/l/${x.id}`, version: x.version, versionUrl: `/v/${x.slug}`, via: viaOf(x.id, x.neededBy)
    };
  });
  const rest: RequiredPack[] = [];
  for (const m of p.missing) {
    if (rest.some((x) => x.id === m.id)) continue; // two packs needing the same one: said once
    const b = BUILT_IN_PACKS.get(m.id);
    rest.push({
      id: m.id, range: m.range, title: b?.title ?? m.id, what: b?.what ?? null, maker: null,
      licence: b ? words(b.licence) : null, where: b ? (b.how === 'always' ? 'sse4' : 'sse4-add') : 'missing', why: b ? null : m.why,
      url: null, version: null, versionUrl: null, via: viaOf(m.id, [m.neededBy])
    });
  }
  // What this pack names itself first, in its own order; then what those bring in.
  const at = (x: RequiredPack) => { const i = needs.findIndex((n) => n.id === x.id); return i < 0 ? needs.length : i; };
  return { packs: [...onStore.reverse(), ...rest].sort((a, b) => at(a) - at(b)), cut: p.cut };
}
