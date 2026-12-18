// CORS for the public read endpoints.
//
// ============================================================================================
// WHY THIS EXISTS, and it was a real measured bug rather than a precaution. The SSE app fetches
// `GET /api/download/<slug>` CROSS-ORIGIN - from starsystemx.com, from beta., from a pages.dev
// verification build, and from localhost during development. Without these headers the browser
// refuses the response before the Worker's answer is ever read, so `?hub=<slug>` could not open a
// single map. The funnel's one-click promise was broken end to end.
//
// AND IT FAILED IN THE WORST AVAILABLE WAY: a CORS refusal is indistinguishable from being offline,
// so the app could not even tell the person what went wrong.
// ============================================================================================
//
// `*` IS THE RIGHT ANSWER HERE, not a shortcut. These endpoints are public, need no account, and
// are read by anyone who wants them - the download is deliberately uncredentialed, which is the
// entire point of "one click, no account needed". There is no cookie to leak because there is no
// cookie: the app sends `credentials: 'omit'`, and `*` cannot be combined with credentials anyway,
// so the wildcard actively FORBIDS the case that would be dangerous.
//
// NEVER put these on an endpoint that reads `locals.viewer`. Upload, review, admin and the private
// asset route are all same-origin-only, and must stay that way.

export const PUBLIC_CORS: Record<string, string> = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, HEAD, OPTIONS',
  'access-control-allow-headers': 'content-type',
  // A CROSS-ORIGIN READER CANNOT SEE A HEADER IT IS NOT TOLD ABOUT. By default JavaScript gets six
  // response headers and no more, so `x-fan-work` (D-61) would be invisible to the engine and to
  // anything else fetching a download - present on the wire, absent from `response.headers`, which
  // is the kind of absence nobody debugs. Named here, it can be read.
  'access-control-expose-headers': 'x-fan-work, x-sse-sha256, content-disposition',
  'access-control-max-age': '86400'
};

/** Merge CORS onto a header set. */
export const withCors = (headers: Record<string, string> = {}) => ({ ...headers, ...PUBLIC_CORS });

/**
 * The preflight answer. A browser sends OPTIONS before a cross-origin request it considers
 * non-simple, and a 404 there fails the real request just as surely as a missing header would.
 */
export const preflight = () => new Response(null, { status: 204, headers: PUBLIC_CORS });

// ============================================================================================
// THE APP'S OWN ROUTES (SSE4 push to the store design 12.1, PH2; D-110). Pushing to the store and
// pairing a device are called by SSE4 from its own addresses, and the push reads `locals.viewer`, so
// they must NEVER carry the `*` above. Instead the request's origin is echoed back only when it is
// one of SSE4's (production, beta, and any the owner adds in config `app_origins`), and no
// credentials are allowed: a cross-origin call is identified by its bearer token alone (hooks.server.ts
// ignores the session cookie for these routes when the call comes from another origin).
// ============================================================================================

export const APP_ORIGINS = ['https://v4.starsystemx.com', 'https://beta.starsystemx.com', 'https://starsystemx.com'] as const;

/** Routes SSE4 calls with a pairing token from its own origin. */
export function isAppApi(pathname: string): boolean {
  return pathname === '/api/v4/push'
    || pathname.startsWith('/api/v4/push/')
    || /^\/api\/v4\/listing\/[^/]+\/(removal|shelf|pictures)$/.test(pathname)
    // Reports sent from the app (D-116): send, read your own, answer.
    || pathname === '/api/v4/feedback'
    || pathname.startsWith('/api/v4/feedback/')
    || pathname === '/api/device/start'
    || pathname === '/api/device/poll';
}

/** Whether an origin may call the app routes. */
export function isAppOrigin(origin: string | null, extra: readonly string[] = []): boolean {
  if (!origin) return false;
  return (APP_ORIGINS as readonly string[]).includes(origin) || extra.some((o) => typeof o === 'string' && o.replace(/\/+$/, '') === origin);
}

/** The CORS headers for an allowed app origin. */
export const appCors = (origin: string): Record<string, string> => ({
  'access-control-allow-origin': origin,
  'access-control-allow-methods': 'GET, POST, OPTIONS',
  'access-control-allow-headers': 'authorization, content-type',
  'access-control-max-age': '600',
  vary: 'origin'
});
