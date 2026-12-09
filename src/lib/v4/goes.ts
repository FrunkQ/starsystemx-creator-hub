// THE GOES LIST ON A CAMPAIGN (SSE4 push to the store design section 7, PH4; D-110). PURE.
//
// Every campaign that arrives, from the app's push, the web upload or a hand-built file, goes through
// the same table (push-goes.json, copied whole from SSE4's crates/sse-pack/push-goes.json): sections marked goes or asks are kept, sections
// marked stays and anything the table does not name are taken out. The GM record (`export.record`,
// `export.record_head`) follows `record_public` as before (Alex 8 Dec 2026). The undo and redo stacks
// are kept as empty lists, because SSE4's reader expects the two to be there.
import goesTable from './push-goes.json';

export type Answer = 'goes' | 'asks' | 'stays';
export interface GoesTable { campaign: Record<string, Answer>; asks?: Record<string, string>; pack?: Record<string, Answer>; licences?: unknown[] }

export const GOES = goesTable as unknown as GoesTable;
const CONTAINERS = ['workspace', 'export', 'stack'] as const;
const GM_NOTES = new Set(['export.record', 'export.record_head']);
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/**
 * The answer for a path, by SSE4's rule (push-goes.json "about"): a named path answers for itself; a
 * path with named children is a container, so an unnamed child of it stays; a named path with no named
 * children travels whole, children and all. Anything else stays.
 */
export function answerFor(table: GoesTable, path: string): Answer {
  const named = table.campaign[path];
  if (named) return named;
  const parts = path.split('.');
  for (let n = parts.length - 1; n > 0; n--) {
    const parent = parts.slice(0, n).join('.');
    const container = Object.keys(table.campaign).some((k) => k.startsWith(parent + '.'));
    if (container) return 'stays';
    const a = table.campaign[parent];
    if (a) return a;
  }
  return 'stays';
}

/**
 * The campaign as it may be published: goes and asks kept, stays and unknown taken out. `stripped`
 * names every path taken out, for the preview's quiet lines.
 */
export function applyGoes(doc: Record<string, unknown>, opts: { gmNotes: boolean }, table: GoesTable = GOES):
  { doc: Record<string, unknown>; stripped: string[] } {
  const stripped: string[] = [];
  const keep = (path: string) => {
    if (GM_NOTES.has(path) && !opts.gmNotes) return false;
    return answerFor(table, path) !== 'stays';
  };
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(doc)) {
    if ((CONTAINERS as readonly string[]).includes(k) && isObj(v)) {
      const inner: Record<string, unknown> = {};
      for (const [ck, cv] of Object.entries(v)) {
        if (keep(`${k}.${ck}`)) inner[ck] = cv;
        else stripped.push(`${k}.${ck}`);
      }
      if (keep(k) || Object.keys(inner).length) out[k] = inner;
      else stripped.push(k);
      continue;
    }
    if (keep(k)) out[k] = v;
    else stripped.push(k);
  }
  if (isObj(out.workspace)) out.workspace = { ...out.workspace, undo: [], redo: [] };
  return { doc: out, stripped: stripped.filter((p) => p !== 'workspace.undo' && p !== 'workspace.redo') };
}

/** Pack fields the table says stay. A pack is never rewritten (its hash is the author's), so these refuse it. */
export const packStays = (doc: Record<string, unknown>, table: GoesTable = GOES) =>
  Object.keys(doc).filter((k) => table.pack?.[k] === 'stays');
