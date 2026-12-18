-- 0054: REPORTS SENT THROUGH EXPLORERS (D-116). Alex, 18 Dec 2026: "If the users never feel they leave
-- SSE - that is even better - use the mechanisms we have"; the feedback design's fourth package (FB4,
-- accepted 16 Dec: "people with no GitHub account use the Explorers sign-in").
--
-- A signed-in explorer sends a problem or an idea from SSE4 (its device pairing key) or from the site's
-- Your reports page. The hub keeps it here. Tars, the support AI, collects new ones with his agent key
-- (0052), files each on GitHub under his own name crediting the explorer's handle, and writes back the
-- issue, its state and his replies; the explorer reads and answers them in the app or on the site, and
-- never needs a GitHub account. GitHub stays where the work is tracked.
--
-- ADDS two tables and five config rows. Changes no existing row; nothing is deleted. Safe to run twice.
--
--   feedback_reports  one row per report: who sent it, its words, the app's details, its report code,
--                     and once filed, the GitHub repository and issue number, its state and bin.
--   feedback_notes    the conversation under a report: the explorer's answers (carried to GitHub by
--                     Tars, `carried_at`) and Tars's replies (copied from GitHub, `github_id`).
--
-- LOCKED TO THE SERVER: row-level security ON and NO policies (rule from 0003). Deleting an account
-- deletes its reports here; an issue already on GitHub stays there under Tars's name.
--
-- HOW TO CHECK IT (Supabase SQL editor), after running:
--   select count(*) from feedback_reports;                       -- 0
--   select key, value from config where key like 'report%' or key like 'feedback%';   -- five rows

create table if not exists feedback_reports (
  id            uuid primary key,
  reporter_id   uuid not null references creators (id) on delete cascade,
  -- Which product the report is about: decides the GitHub repository Tars files it in.
  product       text not null default 'sse4' check (product in ('sse4', 'sse3', 'explorers')),
  kind          text not null check (kind in ('broken', 'import', 'idea')),
  title         text not null,
  what          text not null,
  expected      text not null default '',
  -- "Details from the app": build, browser, where they were. Public once filed, like every report.
  context       text not null default '',
  -- The app's own code for the report ("r-" and seven characters), so My reports can follow it.
  code          text not null unique,
  -- A "still broken" report names the issue number it follows.
  follows       integer,
  -- 'queued' until Tars files it; then the board's words (SSE4 my-reports.ts ReportState).
  state         text not null default 'queued',
  bin           text,
  repo          text,
  issue_number  integer,
  created_at    timestamptz not null default now(),
  filed_at      timestamptz,
  updated_at    timestamptz not null default now()
);
create index if not exists feedback_reports_reporter on feedback_reports (reporter_id, created_at desc);
create index if not exists feedback_reports_queued on feedback_reports (created_at) where issue_number is null;

create table if not exists feedback_notes (
  id           uuid primary key,
  report_id    uuid not null references feedback_reports (id) on delete cascade,
  author       text not null check (author in ('reporter', 'tars')),
  body         text not null,
  created_at   timestamptz not null default now(),
  -- reporter notes: when Tars put it on the GitHub issue. Null = still to carry.
  carried_at   timestamptz,
  -- tars notes: the GitHub comment it was copied from, so it is copied once.
  github_id    bigint unique
);
create index if not exists feedback_notes_report on feedback_notes (report_id, created_at);
create index if not exists feedback_notes_uncarried on feedback_notes (created_at) where author = 'reporter' and carried_at is null;

alter table feedback_reports enable row level security;
alter table feedback_notes   enable row level security;

insert into config (key, value, note) values
  ('feedback_enabled', 'true',
   'Whether signed-in explorers may send problem reports and ideas through Explorers (from SSE4 or the Your reports page). false: the routes answer "not taking reports just now".'),
  ('reports_per_user_per_day', '3',
   'Reports one explorer may send in 24 hours (Alex 16 Dec 2026: "An untrusted user would be 3").'),
  ('trusted_reports_per_user_per_day', '10',
   'Reports a trusted explorer may send in 24 hours (Alex 16 Dec 2026: "Trusted 10").'),
  ('report_notes_per_user_per_day', '20',
   'Answers under their own reports one explorer may send in 24 hours.'),
  ('reports_filed_per_day', '100',
   'Reports Tars files on GitHub in 24 hours, from everyone together. Past it, reports wait in the queue for the next day.')
on conflict (key) do nothing;
