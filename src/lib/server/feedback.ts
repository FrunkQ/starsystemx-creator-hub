// REPORTS THROUGH EXPLORERS (D-116, migration 0054). Alex, 18 Dec 2026: "If the users never feel they leave SSE -
// that is even better - use the mechanisms we have".
//
// A signed-in explorer sends a problem or an idea from SSE4 (its device pairing key, the same one the push uses) or
// from the site's Your reports page. The hub keeps it. Tars, the support AI, collects new reports with his agent key
// (D-115), files each on GitHub under his own name crediting the explorer's handle, and writes back the issue, its
// state and his replies. The explorer reads and answers them where they sent them; GitHub stays where the work is
// tracked, and nobody needs an account there.
//
// Why the hub never calls GitHub itself: Tars's GitHub key lives with Tars (the project's environment), and the hub
// already trusts Tars through one revocable key. One key fewer on the hub, and filing rides the first pass that reads
// the report anyway (every four hours).
//
// The limits are config rows (0054): 3 reports a day, 10 for a trusted explorer (Alex, 16 Dec 2026), answers 20 a
// day, and a ceiling on how many Tars files a day from everyone together; past it reports wait in the queue.
import type { Db, FeedbackReportRow, FeedbackNoteRow } from './database.types';
import type { Gates } from './config';
import type { Viewer } from './auth';
import { filesForReports, type ReportFile } from './debugUploads';
import { standingOf, standingFrom, allowanceFor, rank, type Standing } from './standing';

export const KINDS = ['broken', 'import', 'idea'] as const;
export type Kind = (typeof KINDS)[number];
export const PRODUCTS = ['sse4', 'sse3', 'explorers'] as const;
export type Product = (typeof PRODUCTS)[number];
/** Where Tars files each product's reports. */
export const REPO_FOR: Record<Product, string> = {
  sse4: 'FrunkQ/star-system-explorer',
  sse3: 'FrunkQ/star-system-generator',
  explorers: 'FrunkQ/starsystemx-creator-hub'
};
export const PRODUCT_WORDS: Record<Product, string> = {
  sse4: 'Star System Explorer 4',
  sse3: 'Star System Explorer 3',
  explorers: 'This site (Explorers)'
};
export const KIND_WORDS: Record<Kind, string> = {
  broken: 'Something is broken',
  import: 'An import went wrong',
  idea: 'I have an idea'
};

/** The states a report moves through, as SSE4's My reports names them (packages/shell/src/report/my-reports.ts). */
export const STATES = [
  'queued', 'received', 'needs-info', 'confirmed', 'waiting', 'planned', 'being-fixed', 'fixed-in-beta',
  'released', 'answered', 'duplicate', 'not-planned', 'closed'
] as const;
export type State = (typeof STATES)[number];
export const STATE_WORDS: Record<State, string> = {
  queued: 'Sent; Tars picks it up within a few hours',
  received: 'Received; Tars reads it within a few hours',
  'needs-info': 'Needs more from you',
  confirmed: 'Confirmed',
  waiting: 'Read; waiting for Alex to decide',
  planned: 'Planned',
  'being-fixed': 'Being fixed',
  'fixed-in-beta': 'Fixed on the beta site',
  released: 'Fixed and released',
  answered: 'Answered',
  duplicate: 'Already reported; followed there',
  'not-planned': 'Not planned',
  closed: 'Closed'
};

export const LIMITS = { title: 120, what: 6000, expected: 3000, context: 7000, note: 3000 } as const;
/** The app's report code: "r-" and seven of its letters and digits (no 0, 1, i, l, o). */
export const CODE_RE = /^r-[2-9a-hjkmnp-z]{7}$/;
const CODE_ALPHABET = '23456789abcdefghjkmnpqrstuvwxyz';

export function newCode(): string {
  const b = crypto.getRandomValues(new Uint8Array(7));
  return 'r-' + [...b].map((x) => CODE_ALPHABET[x % CODE_ALPHABET.length]).join('');
}

export interface ReportIn {
  product: Product;
  kind: Kind;
  title: string;
  what: string;
  expected: string;
  context: string;
  code: string;
  follows: number | null;
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const text = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/\r\n/g, '\n').trim().slice(0, max) : '');

/** A report from the app's JSON or the site's form, checked; or the sentence saying what is missing. */
export function readReport(body: unknown): { ok: true; report: ReportIn } | { ok: false; message: string } {
  if (!isObj(body)) return { ok: false, message: 'A report is one JSON document.' };
  const kind = (KINDS as readonly string[]).includes(String(body.kind)) ? (body.kind as Kind) : null;
  if (!kind) return { ok: false, message: `Say which kind of report this is (${KINDS.join(', ')}).` };
  const product = body.product === undefined || body.product === '' ? 'sse4' : (PRODUCTS as readonly string[]).includes(String(body.product)) ? (body.product as Product) : null;
  if (!product) return { ok: false, message: `Say which product it is about (${PRODUCTS.join(', ')}).` };
  const what = text(body.what, LIMITS.what);
  if (what.length < 3) return { ok: false, message: kind === 'idea' ? 'Say what you would like it to do.' : 'Say what happened.' };
  const firstLine = what.split(/(?<=[.!?])\s|\n/)[0]?.trim() ?? what;
  const title = text(body.title, LIMITS.title) || firstLine.slice(0, LIMITS.title);
  const code = typeof body.code === 'string' && CODE_RE.test(body.code) ? body.code : newCode();
  const followsRaw = Number(body.follows);
  const follows = Number.isInteger(followsRaw) && followsRaw > 0 && followsRaw < 1e7 ? followsRaw : null;
  return {
    ok: true,
    report: { product, kind, title, what, expected: text(body.expected, LIMITS.expected), context: text(body.context, LIMITS.context), code, follows }
  };
}

/** How many reports this explorer may send in 24 hours. */
// Priority supporters (D-119) are stage-2 trusted: at least the trusted allowance. `true`/`false` reads as trusted or not.
export const reportAllowance = (gates: Pick<Gates, 'reports_per_user_per_day' | 'trusted_reports_per_user_per_day' | 'priority_reports_per_user_per_day'>, standing: boolean | Standing) =>
  allowanceFor(typeof standing === 'boolean' ? { trusted: standing, priority: false } : standing,
    gates.reports_per_user_per_day, gates.trusted_reports_per_user_per_day, gates.priority_reports_per_user_per_day);

export type Refusal = { status: number; code: string; message: string };

/** Who may send: an active explorer, as themselves (never an agent's key, which acts for its sponsor). */
export function whoMaySend(viewer: Viewer | null): Refusal | null {
  if (!viewer) return { status: 401, code: 'sign-in', message: 'Connect to Explorers (or sign in) first.' };
  if (viewer.agent) return { status: 403, code: 'agent-key', message: 'An agent key cannot send reports for its sponsor.' };
  if (viewer.state !== 'active') {
    return viewer.state === 'pending'
      ? { status: 403, code: 'confirm', message: 'Confirm your email first: we sent you a link when you joined.' }
      : { status: 403, code: 'account', message: 'This account cannot send reports at the moment.' };
  }
  return null;
}

const dayAgo = () => new Date(Date.now() - 24 * 36e5).toISOString();

/** Keep a report, after the daily allowance. */
export async function sendReport(sb: Db, gates: Gates, viewer: Viewer, r: ReportIn): Promise<{ ok: true; report: Shown } | ({ ok: false } & Refusal)> {
  if (!gates.feedback_enabled) return { ok: false, status: 503, code: 'off', message: 'Explorers is not taking reports just now. The GitHub form still works.' };
  const allowance = reportAllowance(gates, await standingOf(sb, viewer.id));
  const { count } = await sb.from('feedback_reports').select('id', { count: 'exact', head: true })
    .eq('reporter_id', viewer.id).gte('created_at', dayAgo());
  if ((count ?? 0) >= allowance) {
    return { ok: false, status: 429, code: 'daily-limit', message: `That is today's ${allowance} reports from this account. Thanks for them all; send the next one tomorrow.` };
  }
  const now = new Date().toISOString();
  const row: FeedbackReportRow = {
    id: crypto.randomUUID(), reporter_id: viewer.id, product: r.product, kind: r.kind, title: r.title, what: r.what,
    expected: r.expected, context: r.context, code: r.code, follows: r.follows, state: 'queued', bin: null, repo: null,
    issue_number: null, created_at: now, filed_at: null, updated_at: now
  };
  const { error } = await sb.from('feedback_reports').insert(row);
  if (error) {
    // The same code twice is the app sending again after a lost answer: already kept, say so.
    if (error.code === '23505') {
      const { data: kept } = await sb.from('feedback_reports').select('*').eq('code', r.code).eq('reporter_id', viewer.id).maybeSingle();
      if (kept) return { ok: true, report: shown(kept as FeedbackReportRow, []) };
      return { ok: false, status: 409, code: 'code-taken', message: 'That report code is taken; send it again.' };
    }
    return { ok: false, status: 500, code: 'not-kept', message: 'The report could not be kept just now. Try again in a minute.' };
  }
  return { ok: true, report: shown(row, []) };
}

/** A report as its sender sees it. */
export interface Shown {
  code: string;
  product: Product;
  kind: Kind;
  title: string;
  state: State;
  stateWords: string;
  bin: string | null;
  sent: string;
  updated: string;
  number: number | null;
  url: string | null;
  follows: number | null;
  notes: { from: 'you' | 'tars'; body: string; at: string; carried: boolean }[];
  /** Private files sent with it (D-118): only Alex and Tars can open them, so the sender sees names, not links. */
  files: { name: string; size: number; at: string }[];
}

export const issueUrl = (repo: string | null, n: number | null) => (repo && n ? `https://github.com/${repo}/issues/${n}` : null);
const asState = (s: string): State => ((STATES as readonly string[]).includes(s) ? (s as State) : 'received');

export function shown(r: FeedbackReportRow, notes: FeedbackNoteRow[], files: ReportFile[] = []): Shown {
  const state = asState(r.state);
  return {
    code: r.code, product: r.product, kind: r.kind, title: r.title, state, stateWords: STATE_WORDS[state], bin: r.bin,
    sent: r.created_at, updated: r.updated_at, number: r.issue_number, url: issueUrl(r.repo, r.issue_number), follows: r.follows,
    notes: notes.filter((n) => n.report_id === r.id).sort((a, b) => a.created_at.localeCompare(b.created_at))
      .map((n) => ({ from: n.author === 'tars' ? 'tars' : 'you', body: n.body, at: n.created_at, carried: n.author === 'tars' || !!n.carried_at })),
    files: files.map((f) => ({ name: f.name, size: f.size, at: f.at }))
  };
}

/** The explorer's own reports, newest first, with their conversations. */
export async function myReports(sb: Db, viewerId: string, limit = 50): Promise<Shown[]> {
  const { data: rows } = await sb.from('feedback_reports').select('*').eq('reporter_id', viewerId)
    .order('created_at', { ascending: false }).limit(limit);
  const reports = (rows ?? []) as FeedbackReportRow[];
  if (!reports.length) return [];
  const { data: notes } = await sb.from('feedback_notes').select('*').in('report_id', reports.map((r) => r.id));
  const files = await filesForReports(sb, reports.map((r) => r.id));
  return reports.map((r) => shown(r, (notes ?? []) as FeedbackNoteRow[], files.get(r.id) ?? []));
}

/** An answer from the explorer under one of their own reports; Tars carries it to GitHub on his next run. */
export async function addNote(sb: Db, gates: Gates, viewer: Viewer, code: string, body: unknown): Promise<{ ok: true } | ({ ok: false } & Refusal)> {
  const words = text(body, LIMITS.note);
  if (words.length < 2) return { ok: false, status: 400, code: 'empty', message: 'Write your answer first.' };
  const { data: r } = await sb.from('feedback_reports').select('id, reporter_id').eq('code', code).maybeSingle();
  // Someone else's report and no report are the same answer.
  if (!r || (r as { reporter_id: string }).reporter_id !== viewer.id) return { ok: false, status: 404, code: 'not-found', message: 'No report of yours has that code.' };
  const { data: mine } = await sb.from('feedback_reports').select('id').eq('reporter_id', viewer.id);
  const ids = ((mine ?? []) as { id: string }[]).map((x) => x.id);
  const { count } = await sb.from('feedback_notes').select('id', { count: 'exact', head: true })
    .in('report_id', ids).eq('author', 'reporter').gte('created_at', dayAgo());
  if ((count ?? 0) >= gates.report_notes_per_user_per_day) {
    return { ok: false, status: 429, code: 'daily-limit', message: `That is today's ${gates.report_notes_per_user_per_day} answers; send the next one tomorrow.` };
  }
  const { error } = await sb.from('feedback_notes').insert({
    id: crypto.randomUUID(), report_id: (r as { id: string }).id, author: 'reporter', body: words, created_at: new Date().toISOString(), carried_at: null, github_id: null
  });
  if (error) return { ok: false, status: 500, code: 'not-kept', message: 'Your answer could not be kept just now. Try again in a minute.' };
  return { ok: true };
}

// ============================================================================================
// TARS'S SIDE, on his agent key (hooks.server.ts lets that key reach these two routes and the push).
// ============================================================================================

/** Only Tars (an agent key whose sponsor is the owner) or the owner signed in. */
export function isTarsOrOwner(viewer: Viewer | null): boolean {
  return !!viewer && viewer.role === 'admin' && viewer.state === 'active';
}

export interface QueueReport extends ReportIn {
  repo: string;
  /**
   * `priority` is a supporter (D-119): file them first, never say so on GitHub or anywhere public, and never let it
   * outrank how serious a problem is (Alex's three limits, 16 Dec 2026).
   */
  reporter: { handle: string; trusted: boolean; priority: boolean; joined: string | null };
  sent: string;
  /** Private files sent with it (D-118), fast-tracked first: open each with GET /api/v4/feedback/file/<id>. Never public. */
  files: ReportFile[];
}
export interface QueueFollow { code: string; repo: string; number: number; state: State; bin: string | null; tars_ids: number[]; files: ReportFile[] }
export interface QueueNote { id: string; code: string; repo: string; number: number; handle: string; body: string; at: string }

/**
 * What Tars has to do: reports to file (oldest first, inside today's ceiling), answers to carry to GitHub, and every
 * filed report still moving, so he can write back its state and his newest replies.
 */
export async function tarsQueue(sb: Db, gates: Gates): Promise<{ file: QueueReport[]; carry: QueueNote[]; follow: QueueFollow[]; filed_today: number; ceiling: number }> {
  const { count: filedToday } = await sb.from('feedback_reports').select('id', { count: 'exact', head: true }).gte('filed_at', dayAgo());
  const room = Math.max(0, gates.reports_filed_per_day - (filedToday ?? 0));
  const { data: queued } = await sb.from('feedback_reports').select('*').is('issue_number', null)
    .order('created_at', { ascending: true }).limit(Math.min(room, 50));
  const q = (queued ?? []) as FeedbackReportRow[];
  const { data: open } = await sb.from('feedback_reports').select('*').not('issue_number', 'is', null)
    .not('state', 'in', '(released,answered,duplicate,not-planned,closed)').order('created_at', { ascending: true }).limit(200);
  const following = (open ?? []) as FeedbackReportRow[];
  const { data: uncarried } = await sb.from('feedback_notes').select('*').eq('author', 'reporter').is('carried_at', null)
    .order('created_at', { ascending: true }).limit(100);
  const notes = (uncarried ?? []) as FeedbackNoteRow[];
  // A note under a closed report still needs carrying ("still broken"), so its report is read by id.
  const noteReportIds = [...new Set(notes.map((n) => n.report_id))];
  const { data: noteReports } = noteReportIds.length ? await sb.from('feedback_reports').select('*').in('id', noteReportIds) : { data: [] };
  const byId = new Map(((noteReports ?? []) as FeedbackReportRow[]).map((r) => [r.id, r]));
  const people = [...new Set([...q.map((r) => r.reporter_id), ...[...byId.values()].map((r) => r.reporter_id)])];
  const { data: who } = people.length ? await sb.from('creators').select('id, handle, trusted, account_tier, created_at').in('id', people) : { data: [] };
  const person = new Map(((who ?? []) as { id: string; handle: string; trusted?: boolean; account_tier?: string; created_at?: string }[]).map((c) => [c.id, c]));
  const standingOfId = (id: string) => standingFrom(person.get(id));
  const followIds = following.map((r) => r.id);
  const files = await filesForReports(sb, [...q.map((r) => r.id), ...followIds]);
  const { data: tarsNotes } = followIds.length ? await sb.from('feedback_notes').select('report_id, github_id').eq('author', 'tars').in('report_id', followIds) : { data: [] };
  return {
    filed_today: filedToday ?? 0,
    ceiling: gates.reports_filed_per_day,
    // Priority supporters first (D-119), then trusted explorers (fast-tracked, D-118), otherwise oldest first.
    file: [...q].sort((a, b) => rank(standingOfId(b.reporter_id)) - rank(standingOfId(a.reporter_id))).map((r) => ({
      product: r.product, kind: r.kind, title: r.title, what: r.what, expected: r.expected, context: r.context, code: r.code,
      follows: r.follows, repo: REPO_FOR[r.product], sent: r.created_at, files: files.get(r.id) ?? [],
      reporter: { handle: person.get(r.reporter_id)?.handle ?? 'an explorer', ...standingOfId(r.reporter_id), joined: person.get(r.reporter_id)?.created_at ?? null }
    })),
    carry: notes.flatMap((n) => {
      const r = byId.get(n.report_id);
      if (!r?.repo || !r.issue_number) return []; // its report is not filed yet: carried after it is
      return [{ id: n.id, code: r.code, repo: r.repo, number: r.issue_number, handle: person.get(r.reporter_id)?.handle ?? 'the reporter', body: n.body, at: n.created_at }];
    }),
    follow: following.map((r) => ({
      code: r.code, repo: r.repo!, number: r.issue_number!, state: asState(r.state), bin: r.bin, files: files.get(r.id) ?? [],
      tars_ids: ((tarsNotes ?? []) as { report_id: string; github_id: number | null }[]).filter((n) => n.report_id === r.id && n.github_id).map((n) => n.github_id!)
    }))
  };
}

export interface TarsUpdate {
  repo?: unknown;
  number?: unknown;
  state?: unknown;
  bin?: unknown;
  replies?: unknown;
  carried?: unknown;
}

/** Tars writes back: the issue he filed, the state and bin it stands at, his new replies, and answers carried. */
export async function tarsUpdate(sb: Db, code: string, u: TarsUpdate): Promise<{ ok: true; changed: string[] } | ({ ok: false } & Refusal)> {
  const { data } = await sb.from('feedback_reports').select('*').eq('code', code).maybeSingle();
  const r = data as FeedbackReportRow | null;
  if (!r) return { ok: false, status: 404, code: 'not-found', message: 'No report has that code.' };
  const changed: string[] = [];
  const patch: Partial<FeedbackReportRow> = {};
  if (u.number !== undefined) {
    const n = Number(u.number);
    const repo = String(u.repo ?? '');
    if (!Number.isInteger(n) || n <= 0 || !Object.values(REPO_FOR).includes(repo)) return { ok: false, status: 400, code: 'bad-issue', message: 'repo must be one of the three repositories and number a positive whole number.' };
    if (r.issue_number && (r.issue_number !== n || r.repo !== repo)) return { ok: false, status: 409, code: 'already-filed', message: `Already filed as ${r.repo}#${r.issue_number}.` };
    if (!r.issue_number) {
      Object.assign(patch, { repo, issue_number: n, filed_at: new Date().toISOString() });
      if (r.state === 'queued') patch.state = 'received';
      changed.push('filed');
    }
  }
  if (u.state !== undefined) {
    if (!(STATES as readonly string[]).includes(String(u.state)) || u.state === 'queued') return { ok: false, status: 400, code: 'bad-state', message: `state must be one of ${STATES.slice(1).join(', ')}.` };
    if (u.state !== r.state) { patch.state = String(u.state); changed.push('state'); }
  }
  if (u.bin !== undefined) {
    const bin = u.bin === null || u.bin === '' ? null : String(u.bin).slice(0, 40);
    if (bin !== r.bin) { patch.bin = bin; changed.push('bin'); }
  }
  if (Object.keys(patch).length) {
    patch.updated_at = new Date().toISOString();
    const { error } = await sb.from('feedback_reports').update(patch).eq('id', r.id);
    if (error) return { ok: false, status: 500, code: 'not-kept', message: error.message };
  }
  for (const reply of Array.isArray(u.replies) ? u.replies.slice(0, 20) : []) {
    if (!isObj(reply)) continue;
    const id = Number(reply.id);
    const body = text(reply.body, 8000);
    if (!Number.isInteger(id) || id <= 0 || !body) continue;
    const { error } = await sb.from('feedback_notes').insert({
      id: crypto.randomUUID(), report_id: r.id, author: 'tars', body, created_at: typeof reply.at === 'string' ? reply.at : new Date().toISOString(), carried_at: null, github_id: id
    });
    if (!error) changed.push(`reply ${id}`);
    else if (error.code !== '23505') return { ok: false, status: 500, code: 'not-kept', message: error.message };
  }
  const carried = Array.isArray(u.carried) ? u.carried.filter((x): x is string => typeof x === 'string').slice(0, 100) : [];
  if (carried.length) {
    const { error } = await sb.from('feedback_notes').update({ carried_at: new Date().toISOString() })
      .eq('report_id', r.id).eq('author', 'reporter').in('id', carried);
    if (error) return { ok: false, status: 500, code: 'not-kept', message: error.message };
    changed.push(`carried ${carried.length}`);
  }
  if (changed.length && !patch.updated_at) await sb.from('feedback_reports').update({ updated_at: new Date().toISOString() }).eq('id', r.id);
  return { ok: true, changed };
}
