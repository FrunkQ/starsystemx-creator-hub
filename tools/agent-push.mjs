#!/usr/bin/env node
// Publish SSE4 packs or campaigns to Explorers with the agent key (D-115). Node 18+, no packages.
//
//   EXPLORERS_AGENT_KEY=<key> node tools/agent-push.mjs <file> [<file>...] [options]
//
// The key comes from EXPLORERS_AGENT_KEY, or from the file named by --key-file (or
// EXPLORERS_AGENT_KEY_FILE), or a cloud environment's network secret for the hub. It is the owner's
// `select v4_agent_key(...)` answer; never commit it, never print it.
//
// Options:
//   --title "..."          listing title for the FIRST file (default: the file's own)
//   --summary "..."        listing summary for the first file
//   --what-changed "..."   a line on what this version changes
//   --picture <png|jpg|webp> [--caption "..."]   a listing picture (repeatable; never the cover)
//   --stage                stage only and print the preview; nothing goes live
//   --hub <url>            default https://explorers.starsystemx.com
//
// Without --stage a push goes LIVE AT ONCE (Alex, 17 Dec 2026). It only ever adds: a new pack, a new
// version of one, or a new revision of a campaign. A version already published is refused, never
// replaced: raise the version and push again. Exit code 0 when everything went live (or staged).
import { readFileSync } from 'node:fs';
import { basename, extname } from 'node:path';

const args = process.argv.slice(2);
const opt = { files: [], pictures: [], hub: 'https://explorers.starsystemx.com', stage: false };
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  const next = () => { if (i + 1 >= args.length) die(`${a} needs a value`); return args[++i]; };
  if (a === '--title') opt.title = next();
  else if (a === '--summary') opt.summary = next();
  else if (a === '--what-changed') opt.whatChanged = next();
  else if (a === '--picture') opt.pictures.push({ path: next() });
  else if (a === '--caption') { if (!opt.pictures.length) die('--caption follows a --picture'); opt.pictures.at(-1).caption = next(); }
  else if (a === '--stage') opt.stage = true;
  else if (a === '--hub') opt.hub = next().replace(/\/+$/, '');
  else if (a === '--key-file') opt.keyFile = next();
  else if (a === '--help' || a === '-h') { console.log(readFileSync(new URL(import.meta.url), 'utf8').split('\n').slice(1, 21).join('\n')); process.exit(0); }
  else if (a.startsWith('--')) die(`unknown option ${a}`);
  else opt.files.push(a);
}
function die(m) { console.error('agent-push: ' + m); process.exit(2); }

if (!opt.files.length) die('name at least one pack or campaign file (--help for usage)');
const keyFile = opt.keyFile ?? process.env.EXPLORERS_AGENT_KEY_FILE;
const key = (process.env.EXPLORERS_AGENT_KEY ?? (keyFile ? readFileSync(keyFile, 'utf8') : '')).trim();
// No key here is allowed: a cloud environment's network secret may add the header on the way out.
if (key && !/^[0-9a-f]{64}$/.test(key)) die('the agent key is 64 hex digits');
if (!key) console.error('agent-push: no EXPLORERS_AGENT_KEY; sending without one (a network secret may add it)');

const MIME = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp' };
const body = {
  files: opt.files.map((f) => ({ name: basename(f), base64: readFileSync(f).toString('base64') })),
  listing: { ...(opt.title ? { title: opt.title } : {}), ...(opt.summary ? { summary: opt.summary } : {}), ...(opt.whatChanged ? { whatChanged: opt.whatChanged } : {}) },
  pictures: opt.pictures.map((p) => {
    const mime = MIME[extname(p.path).toLowerCase()];
    if (!mime) die(`${p.path}: a picture is PNG, JPEG or WebP`);
    return { base64: readFileSync(p.path).toString('base64'), mime, ...(p.caption ? { caption: p.caption } : {}) };
  }),
  // The rights statement: the agent publishes only the project's own work, for its sponsor.
  attest: true,
  ...(opt.stage ? {} : { release: true })
};

// The hub refuses bare HTTP libraries and AI crawlers by their agent string (guard.ts), so say what this is.
const headers = { 'content-type': 'application/json', 'user-agent': 'sse4-agent-push/1', ...(key ? { authorization: 'Bearer ' + key } : {}) };
const res = await fetch(opt.hub + '/api/v4/push', { method: 'POST', headers, body: JSON.stringify(body) });
const text = await res.text();
let answer;
try { answer = JSON.parse(text); } catch { die(`the hub answered ${res.status}: ${text.slice(0, 300)}`); }

for (const it of answer.items ?? []) {
  const what = it.packId ? `${it.packId} ${it.version}` : it.kind ?? 'file';
  console.log(`${it.name}: ${what}${it.problems?.length ? ' - ' + it.problems.join('; ') : ''}`);
  for (const w of it.warnings ?? []) console.log(`  note: ${w}`);
}
if (!answer.ok) {
  console.error(`NOT PUBLISHED (${res.status} ${answer.code ?? ''}): ${(answer.problems ?? [answer.message]).join(' | ')}`);
  process.exit(1);
}
if (answer.released) {
  for (const r of answer.released) console.log(`LIVE ${r.slug} -> ${r.url}`);
} else {
  console.log(`STAGED push ${answer.push.id} (lapses ${answer.push.expiresAt}). Release: POST ${opt.hub}/api/v4/push/${answer.push.id}/release`);
}
