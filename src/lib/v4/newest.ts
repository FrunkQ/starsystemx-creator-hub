// THE NEWEST OF EACH PACK, for SSE4's "See what is new" (D-130). The app asks for the whole list and
// compares it on the person's own device, so the store is never told which packs they have.
import { compare, parseVersion } from './semver';

/** The newest public version of each pack, and the packs whose every version left is off the shelf. */
export function newestOfEach<R extends { pack_id: string | null; pack_version: string | null; state: string }>(rows: readonly R[]): { newest: R[]; withdrawn: string[] } {
  const best = new Map<string, R>();
  const off = new Set<string>();
  for (const r of rows) {
    if (!r.pack_id) continue;
    if (r.state === 'withdrawn') off.add(r.pack_id);
    const v = parseVersion(r.pack_version ?? '');
    if (r.state !== 'public' || !v) continue;
    const had = best.get(r.pack_id);
    if (!had || compare(v, parseVersion(had.pack_version!)!) > 0) best.set(r.pack_id, r);
  }
  return {
    newest: [...best.values()].sort((a, b) => a.pack_id!.localeCompare(b.pack_id!)),
    withdrawn: [...off].filter((id) => !best.has(id)).sort()
  };
}
