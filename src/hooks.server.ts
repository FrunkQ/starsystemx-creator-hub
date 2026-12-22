// Resolve the viewer once per request. Everything else reads `locals.viewer`.
import type { Handle, HandleServerError } from '@sveltejs/kit';
import { version } from '$app/environment';
import { db, authClient, isDbTimeout, DB_UNREACHABLE } from '$lib/server/db';
import { viewerFromToken } from '$lib/server/auth';
import { creatorForToken } from '$lib/server/devicePairing';
import { readKeyHolder, viewerForKeyHolder, agentMayUse, AGENT_REFUSED } from '$lib/server/agent';
import { ACCESS_COOKIE, REFRESH_COOKIE, setSession, clearSession } from '$lib/server/session';
import { PUBLIC_CORS, preflight, isAppApi, isAppOrigin, appCors } from '$lib/server/cors';
import { loadGates } from '$lib/server/config';
import { counter, categoryOf, flushIfDue } from '$lib/server/traffic';
import { withTally, logLine } from '$lib/server/requestLog';
import { readCrawlerList, crawlerListKey, CRAWLER_LIST_S } from '$lib/server/crawlerList';
import { isScraper, isTrapped, withinLimit, edgeCacheable, edgeSeconds, forEdge, edgeKey, ZONE_NO_STORE } from '$lib/server/guard';

/**
 * The endpoints the SSE app reaches CROSS-ORIGIN. All public, all uncredentialed.
 *
 * Matched here rather than per-route because a `throw error(404)` never reaches the route's own
 * header code - so a missing map would answer with no CORS headers at all, and the app would see an
 * indistinguishable-from-offline failure instead of a clean 404. Handling it in one place covers
 * the error paths, which are exactly the ones a client most needs to be able to read.
 */
function isPublicApi(pathname: string): boolean {
  return pathname === '/api/attestation'
    || pathname === '/api/maps'
    || pathname.startsWith('/api/maps/')
    || pathname.startsWith('/api/download/')
    // SSE4 reads the V4 shelves cross-origin (D-98). Upload and report are same-origin only.
    || pathname === '/api/v4'
    || (pathname.startsWith('/api/v4/') && pathname !== '/api/v4/upload' && pathname !== '/api/v4/report' && !isAppApi(pathname))
    || pathname.startsWith('/asset/');
}

/** Every dynamic request leaves one line saying what it read from the database (requestLog.ts). */
export const handle: Handle = async (input) => {
  const tally = { calls: 0, bytes: 0 };
  const started = Date.now();
  const res = await withTally(tally, () => answer(input));
  console.log(JSON.stringify(logLine(input.event.request, input.event.url, res.status, Date.now() - started, tally)));
  return res;
};

const answer: Handle = async ({ event, resolve }) => {
  event.locals.viewer = null;

  // Preflight, before anything else touches the request.
  if (event.request.method === 'OPTIONS' && isPublicApi(event.url.pathname)) return preflight();

  const env = event.platform?.env;
  if (!env?.SUPABASE_URL) return resolve(event);

  const sb = db(env);

  // THE APP'S OWN ROUTES (cors.ts): SSE4 pushing to the store and pairing, from its own addresses only.
  const appApi = isAppApi(event.url.pathname);
  const origin = event.request.headers.get('origin');
  const crossOrigin = !!origin && origin !== event.url.origin;
  let appOrigin: string | null = null;
  if (appApi && crossOrigin) {
    let extra: string[] = [];
    try { extra = (await loadGates(sb)).app_origins ?? []; } catch { extra = []; }
    if (isAppOrigin(origin, Array.isArray(extra) ? extra : [])) appOrigin = origin;
    if (event.request.method === 'OPTIONS') {
      return new Response(null, { status: appOrigin ? 204 : 403, headers: appOrigin ? appCors(appOrigin) : {} });
    }
  }

  // THE FLOOD GUARD (D-95, server/guard.ts), before any database or bucket is touched. Only for
  // requests that crossed Cloudflare's edge: the Worker's own clock calls (worker/index.mjs) carry
  // no `cf-connecting-ip` and no agent, and must never be refused as a scraper.
  // WEBHOOKS ARE LEFT OUT: Patreon, and later the payment provider, call from cloud servers with
  // agents nobody here chooses, and a refused webhook is a lost payment or pledge. Every webhook
  // route verifies its own signature, and each new one must live under /api/webhooks/.
  const ip = event.url.pathname.startsWith('/api/webhooks/')
    ? null
    : event.request.headers.get('cf-connecting-ip');
  if (ip) {
    const category = categoryOf(event.url.pathname);
    if (isScraper(event.request.headers.get('user-agent'))) {
      counter.record(category, 0);
      flushIfDue(sb, event.platform?.context);
      return new Response('Automated collection is not allowed here. See /robots.txt.\n', {
        status: 403, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' }
      });
    }
    if (isTrapped(event.request.headers.get('user-agent'), event.url)) {
      const cache = (event.platform?.caches as unknown as { default?: Cache } | undefined)?.default;
      const key = crawlerListKey(event.url.origin, version);
      let list = await cache?.match(key).then((r) => r?.text()).catch(() => undefined);
      if (!list) {
        list = (await readCrawlerList(sb, event.url.origin)) ?? undefined;
        if (list && cache) {
          const put = cache.put(key, new Response(list, { headers: { 'cache-control': 'public, max-age=' + CRAWLER_LIST_S } })).catch(() => undefined);
          event.platform?.context?.waitUntil(put);
        }
      }
      counter.record(category, list?.length ?? 0);
      flushIfDue(sb, event.platform?.context);
      return new Response(list ?? 'The list could not be read right now. See /sitemap.xml.\n', {
        status: list ? 200 : 503,
        headers: { 'content-type': (list ? 'text/html' : 'text/plain') + '; charset=utf-8', 'cache-control': 'no-store' }
      });
    }
    if (!(await withinLimit(env.PUBLIC_LIMIT, ip))) {
      counter.record(category, 0);
      flushIfDue(sb, event.platform?.context);
      return new Response('Too many requests. Please slow down.\n', {
        status: 429,
        headers: { 'content-type': 'text/plain; charset=utf-8', 'retry-after': '60', 'cache-control': 'no-store' }
      });
    }
  }

  // THE EDGE COPY: a signed-out GET of something public, answered without Supabase or R2 when this
  // data centre already has it. Still counted, because it is still a Workers request.
  const edge = edgeCacheable(event.request, event.url.pathname)
    ? (event.platform?.caches as unknown as { default?: Cache } | undefined)?.default
    : undefined;
  if (edge) {
    const hit = await edge.match(edgeKey(event.request, version)).catch(() => undefined);
    if (hit) {
      counter.record(categoryOf(event.url.pathname), Number(hit.headers.get('content-length') ?? 0));
      flushIfDue(sb, event.platform?.context);
      return hit;
    }
  }

  // A cross-origin call to an app route is identified by its bearer token alone, never a cookie, so
  // a page on another site can never act with the visitor's session.
  const cookieOk = !(appApi && crossOrigin);
  const access = event.request.headers.get('authorization')?.replace(/^Bearer /, '')
    ?? (cookieOk ? event.cookies.get(ACCESS_COOKIE) : undefined)
    ?? null;

  if (access) {
    try {
      event.locals.viewer = await viewerFromToken(sb, access);
    } catch {
      event.locals.viewer = null; // a bad token is a signed-out visitor, not an error page
    }

    // AN APP TOKEN, from device pairing. Tried only after a Supabase session fails, so a browser
    // session is never confused for one. Deliberately narrower: it identifies a creator to publish
    // AS, and carries none of a session's power over the account itself.
    if (!event.locals.viewer) {
      let agentKey = false;
      try {
        const creatorId = await creatorForToken(sb, access);
        if (creatorId) {
          const data = await readKeyHolder(sb, creatorId);
          agentKey = !!data?.agent_for;
          // AN AGENT'S KEY (D-115, server/agent.ts) is its sponsor publishing, and nothing else.
          event.locals.viewer = await viewerForKeyHolder(sb, data);
        }
      } catch {
        event.locals.viewer = null;
      }
      if (agentKey && !agentMayUse(event.request.method, event.url.pathname)) {
        return new Response(JSON.stringify({ ok: false, code: 'agent-key', message: AGENT_REFUSED }), {
          status: 403, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' }
        });
      }
    }
  }

  // THE REFRESH. An access token lasts an hour; exchanging a stale one is the difference between a
  // usable admin tool and one that signs you out halfway through a review pass.
  const refresh = cookieOk ? event.cookies.get(REFRESH_COOKIE) : undefined;
  if (!event.locals.viewer && refresh && env.SUPABASE_PUBLISHABLE_KEY) {
    try {
      const { data, error } = await authClient(env).auth.refreshSession({ refresh_token: refresh });
      if (!error && data.session) {
        setSession(event.cookies, data.session.access_token, data.session.refresh_token, {
          secure: event.url.protocol === 'https:'
        });
        event.locals.viewer = await viewerFromToken(sb, data.session.access_token);
      } else {
        // The refresh token is spent or revoked. Clear both rather than retrying it on every
        // request for the next month.
        clearSession(event.cookies);
      }
    } catch {
      clearSession(event.cookies);
    }
  }

  const response = await resolve(event);

  // A CLONE, not `response.headers.set(...)`. On Workers a Response coming back from `resolve()`
  // can carry IMMUTABLE headers, and mutating those fails SILENTLY - the call returns, nothing
  // throws, and the header simply is not there. Measured against the live deploy: the first
  // version of this did nothing at all. Rebuilding the response is the only reliable way.
  const headers = new Headers(response.headers);

  // Every response says which build produced it. Verifying a deploy is then one curl, instead of
  // an inference from behaviour - which was wrong once (0.7.2).
  headers.set('x-hub-version', version);
  // A page names this build's script chunks, so no cache in front of the Worker may keep it past a
  // deploy (guard.ts ZONE_NO_STORE). Assets are content-hashed and are not touched.
  if ((headers.get('content-type') ?? '').startsWith('text/html')) headers.set(...ZONE_NO_STORE);

  // Traffic, for the usage page's "where it starts to cost" panel (server/traffic.ts). Counted
  // from the response the visitor gets and flushed in batches, so counting costs a fraction of
  // what it measures. Static files never reach this code and are not billed either.
  //
  // A PAGE IS BUFFERED TO BE MEASURED. Server-rendered HTML and JSON carry no content-length, and
  // with clips most of what leaves the hub may leave through a page rather than a download - so
  // the body is read into memory, counted, and sent on with its length stated. Pages are tens of
  // kilobytes; assets and downloads already state their length and are streamed untouched.
  let body: BodyInit | null = response.body;
  const category = categoryOf(event.url.pathname);
  if (category !== 'other') {
    let bytesOut = Number(headers.get('content-length') ?? 0);
    const type = headers.get('content-type') ?? '';
    if (!headers.has('content-length') && response.body && (type.startsWith('text/html') || type.startsWith('application/json'))) {
      const buffered = await response.arrayBuffer();
      bytesOut = buffered.byteLength;
      headers.set('content-length', String(bytesOut));
      body = buffered;
    }
    counter.record(category, bytesOut, Number(event.request.headers.get('content-length') ?? 0));
    flushIfDue(sb, event.platform?.context);
  }

  // CORS, applied to the RESPONSE so errors carry it too. Never applied to anything that reads
  // `locals.viewer` - upload, review, admin and the private asset route stay same-origin only.
  if (isPublicApi(event.url.pathname)) {
    for (const [k, v] of Object.entries(PUBLIC_CORS)) headers.set(k, v);
  } else if (appOrigin) {
    for (const [k, v] of Object.entries(appCors(appOrigin))) headers.set(k, v);
  }

  const out = new Response(body, {
    status: response.status,
    statusText: response.statusText,
    headers
  });

  const seconds = edge ? edgeSeconds(out) : 0;
  if (edge && seconds > 0) {
    const put = edge.put(edgeKey(event.request, version), forEdge(out, seconds)).catch(() => undefined);
    if (event.platform?.context) event.platform.context.waitUntil(put);
  }
  return out;
};

/**
 * AN UNEXPECTED ERROR'S MESSAGE. SvelteKit says "Internal Error" for anything a load throws; a
 * database that did not answer in time (server/db.ts, DB_TIMEOUT_MS) says so instead, so the page
 * tells a visitor to try again rather than implying the hub itself is broken.
 */
export const handleError: HandleServerError = ({ error }) => {
  if (isDbTimeout(error) || isDbTimeout((error as { cause?: unknown } | null)?.cause)) {
    return { message: DB_UNREACHABLE };
  }
  console.error(error);
  return { message: 'Internal Error' };
};
