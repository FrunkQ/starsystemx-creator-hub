// WHAT A CRAWLER GETS INSTEAD OF A FILTERED LIST (D-120). Alex, 22 Dec 2026: hand them what is
// available with a description "and tell it to leave now it has what it wants". One plain page, every
// public map by title and one line, linking to each map's own page. No filters, so nothing to wander.
import type { Db } from './database.types';

const esc = (s: string) =>
  s.replace(/[<>&'"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&#39;', '"': '&quot;' })[c] ?? c);

/** One copy serves every crawler and every combination of filters, for this long. */
export const CRAWLER_LIST_S = 6 * 3600;
/** The edge cache's key for it: a fixed address, so no combination makes a second copy. */
export const crawlerListKey = (origin: string, build: string) =>
  new Request(origin + '/__crawler-list?build=' + encodeURIComponent(build));

export interface ListedMap { slug: string; title: string; kind: string; blurb: string | null }

export function crawlerListHtml(maps: ListedMap[], origin: string): string {
  return '<!doctype html><html lang="en"><head><meta charset="utf-8">'
    + '<title>Every map on StarSystemX Explorers</title>'
    + '<link rel="canonical" href="' + esc(origin) + '/browse"></head><body>'
    + '<h1>Every map on StarSystemX Explorers</h1>'
    + '<p>Star maps and star systems, free to download and open in Star System Explorer. This is the whole list; '
    + 'the filtered lists hold nothing that is not here.</p><ul>'
    + maps.map((m) => '<li><a href="' + esc(origin + '/s/' + m.slug) + '">' + esc(m.title) + '</a> ('
      + (m.kind === 'starmap' ? 'starmap' : 'system') + ')' + (m.blurb ? ': ' + esc(m.blurb) : '') + '</li>').join('')
    + '</ul></body></html>';
}

/** Null when the list could not be read, so a failure is never kept as an empty library. */
export async function readCrawlerList(sb: Db, origin: string): Promise<string | null> {
  const { data, error } = await sb.from('systems').select('slug, title, kind, blurb')
    .eq('state', 'public').eq('visibility', 'public')
    .order('created_at', { ascending: false }).limit(1000);
  if (error || !data) return null;
  return crawlerListHtml(data as ListedMap[], origin);
}
