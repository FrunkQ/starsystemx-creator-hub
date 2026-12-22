// WHO ASKED FOR WHAT, AND WHAT IT READ FROM THE DATABASE (D-120). One line per dynamic request in
// Cloudflare's Workers Logs (wrangler.toml `[observability]`): never in Postgres, where logging the
// egress would add to it.
//
// WHAT IS NOT LOGGED, on purpose: the address, the cookies, who is signed in, and what anybody typed
// in a search box. A query is recorded as the NAMES of its parameters. `network` is the company the
// connection came from (Cloudflare's own label), which is what tells a crawler dressed as Chrome
// from a person.
//
// ATTRIBUTION. Several requests share one isolate, so a plain counter would mix them up;
// AsyncLocalStorage carries each request's own tally into every database call it makes.
import { AsyncLocalStorage } from 'node:async_hooks';

export interface Tally { calls: number; bytes: number }

const store = new AsyncLocalStorage<Tally>();

export function withTally<T>(tally: Tally, run: () => T): T {
  return store.run(tally, run);
}

/**
 * A database response, its body counted on the way past. supabase-js reads every body whole, so
 * reading it here costs nothing extra. The count is before compression, so it runs above what
 * Supabase bills; it is for comparing one page with another.
 */
export async function counted(res: Response): Promise<Response> {
  const tally = store.getStore();
  if (!tally) return res;
  tally.calls += 1;
  if (!res.body) return res;
  const body = await res.arrayBuffer();
  tally.bytes += body.byteLength;
  return new Response(body, { status: res.status, statusText: res.statusText, headers: res.headers });
}

/** Only public things are named. A one-shot upload link's token, a handle or a report's code is not. */
export function safePath(pathname: string): string {
  return pathname.replace(/^(\/(?:api\/)?debug|\/admin\/(?:debug|explorers)|\/manage|\/api\/admin\/backup|\/api\/v4\/(?:push|feedback(?:\/file)?))\/(?!file(?:\/|$)|queue$|__data\.json$)[^/]+/, '$1/*');
}

export function logLine(request: Request, url: URL, status: number, ms: number, tally: Tally): Record<string, unknown> {
  const cf = (request as unknown as { cf?: { asOrganization?: string; country?: string } }).cf;
  return {
    log: 'request',
    method: request.method,
    path: safePath(url.pathname),
    params: [...new Set(url.searchParams.keys())].slice(0, 12).join(','),
    status, ms,
    dbCalls: tally.calls,
    dbBytes: tally.bytes,
    agent: (request.headers.get('user-agent') ?? '').slice(0, 160),
    network: cf?.asOrganization ?? null,
    country: cf?.country ?? null
  };
}
