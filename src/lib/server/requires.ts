// READING THE STORE FOR A PAGE'S "REQUIRES" LIST (D-121). The words are made in $lib/v4/requires.ts.
import type { Db } from './database.types';
import { describeRequires, type DescribedRow, type Requires } from '$lib/v4/requires';
import type { Need } from '$lib/v4/resolve';

// Only what the list shows: a version's row also carries its sketch and its stack, which are not needed here.
const COLUMNS = 'pack_id, pack_version, slug, sha256, byte_size, licence, requires, state, creator_id, title, summary';

/** The packs a pack requires, or null when it requires none or the store could not be read (the page then names the ids alone). */
export async function loadRequires(sb: Db, needs: Need[] | null | undefined): Promise<Requires | null> {
  if (!needs?.length) return null;
  const makers = new Map<string, DescribedRow['maker']>();
  try {
    return await describeRequires(needs, async (id) => {
      const { data, error } = await sb.from('v4_items').select(COLUMNS).eq('kind', 'pack').eq('pack_id', id);
      if (error) throw new Error(error.message);
      const rows = data ?? [];
      const unknown = [...new Set(rows.map((r) => r.creator_id))].filter((c) => !makers.has(c));
      if (unknown.length) {
        const { data: people } = await sb.from('creators').select('id, handle, display_name').in('id', unknown);
        for (const p of people ?? []) makers.set(p.id, { name: p.display_name ?? p.handle, handle: p.handle });
      }
      return rows.map((r) => ({ ...r, pack_id: r.pack_id ?? id, pack_version: r.pack_version ?? '', maker: makers.get(r.creator_id) ?? null }));
    });
  } catch (e) {
    console.error('requires: ' + (e as Error).message);
    return null;
  }
}
