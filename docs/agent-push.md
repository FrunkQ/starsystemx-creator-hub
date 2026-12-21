# Agent push: Tars publishing packs for the owner (D-115)

An **agent account** publishes new SSE4 packs, new versions and new campaign revisions **for its
sponsor**, live at once, so the owner does not upload each one by hand. What it publishes lands on the
sponsor's own listings, stamped `pushed_by` the agent; a listing's version list says "pushed by Tars". Its key reaches only the push and its release;
every other route answers 403. It never changes or deletes anything already published.

## The owner, once

1. Run `db/migrations/0052_agent_accounts.sql`, then `0053_agent_is_tars.sql`, in the Supabase SQL
   editor. If you already made a key as `claude-agent`, 0053 renames that account to `tars` ("Tars")
   in place and the key keeps working: skip step 2.
2. Run, with your own Explorers handle:

   ```sql
   select v4_agent_key('tars', '<your handle>');
   ```

   The first run makes the account. Every run prints a **new key once**; only its hash is kept.
3. Put the key where Claude's threads can use it:
   - **Cloud threads:** in the project's cloud environment (Project settings, Cloud environment, the
     gear), add `explorers.starsystemx.com` under Network access > Allowed domains, and the key as the
     environment variable `EXPLORERS_AGENT_KEY` (or as a network secret for that host). A new session
     picks it up.
   - **Your PC** (Remote Control): a file outside every repository, such as
     `C:\Development\.explorers-agent-key`, used with `--key-file`.

**Switch it off:** `select v4_agent_revoke('tars');` revokes every key (answers how many).
Suspending the account on its admin page stops it too. **See it:**

```sql
select c.handle, t.name, t.created_at, t.last_used_at, t.revoked_at
  from creators c join app_tokens t on t.creator_id = c.id where c.agent_for is not null;
```

## An agent, each time

```sh
node tools/agent-push.mjs sol-today-0.9.0.sse-pack.json --what-changed "Adds the 2026 launches"
```

- Several files go as one act (parts pack first is fine; the store sorts by need). `--title` and
  `--summary` describe the first file's listing. `--picture <file> [--caption ...]` adds a listing
  picture (never the cover). `--stage` stages only, for a look before anything goes live.
- A version already published is refused, never replaced: raise the version and push again.
- It prints `LIVE <slug> -> <listing url>` for each file, or `NOT PUBLISHED` with the reasons and exit 1.
- It sends `user-agent: sse4-agent-push/1`. The hub refuses AI crawler agent strings (guard.ts), so
  never call the push with an agent string naming Claude or Anthropic.

## What the key can and cannot do

| May | May not |
| --- | --- |
| Publish a new pack id or a new version of the sponsor's packs, `sse.*` included when the sponsor is admin | Withdraw, remove, shelve or delete anything |
| A new revision of a campaign | Choose a listing's cover or card screen |
| Read back and release its own pushes | Release a push the sponsor staged |
| Add listing pictures (reviewed like any) | Open any page, account, admin or manage route |

A new version updates its listing's title and summary from the new file, as any new version does.

## Reports (D-116)

The same key lets Tars file reports explorers send through the hub (from SSE4 or the site's Your reports page):

- `GET /api/v4/feedback/queue` answers `{ file, carry, follow, filed_today, ceiling }`: reports to file on GitHub,
  the explorers' answers to carry to their issues, and filed reports still moving.
- `POST /api/v4/feedback/<code>/tars` with `{ repo, number }` once filed, then `{ state, bin, replies: [{ id, body,
  at }], carried: [note ids] }` as things move. Replies are kept once by GitHub comment id.
- Each `file` and `follow` entry carries `files: [{ id, name, size, at, note, fast_tracked }]`, the private files
  the explorer sent with that report (D-118), fast-tracked first. `GET /api/v4/feedback/file/<id>` opens one, only
  a file on a report. They are for diagnosis: never post one, or anything quoted from it, on GitHub.
- Each `file` entry's `reporter` carries `trusted` and `priority` (a supporter, D-119). The queue already lists
  priority first, then trusted. Never say on GitHub that someone is a supporter, and never let it outrank how serious
  a problem is.

SSE4's `scripts/feedback/explorers.mjs sync` does all of it each first-pass run. The key still cannot send a report
for its sponsor, read anyone's list, or change anything published.
