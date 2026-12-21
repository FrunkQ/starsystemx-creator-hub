-- 0055: PRIVATE FILES FROM SIGNED-IN EXPLORERS (D-118). Alex, 21 Dec 2026: "i have aplace i can givce folks a url to
-- anopnlymouysly upload files for me - just "tweak" that system - still allow abnaymlus by invite (like now) but have
-- it availbale to logged in users - "trusted users" is a role on teh site too... so we can fast track those".
--
-- The debug store (0013) keeps working exactly as it does: an admin makes a one-shot link, anybody with it sends one
-- file. This adds a second door into the SAME store: a signed-in explorer may send a file without a link, from the
-- site's "Send a file privately" page or from SSE4's Report sheet with its device key, optionally tied to one of
-- their own reports. Nothing else changes about the store: not parsed, not published, admin and Tars only, kept for
-- debug_retention_days.
--
-- Trusted explorers (creators.trusted, 0039) are FAST-TRACKED: more files a day and bigger files, and their files are
-- marked `on_trust` so they come first in Tars's list and are marked on the admin page.
--
-- ADDS three columns to debug_uploads and four config rows. Changes no existing row; nothing is deleted. Safe to run
-- twice. Run after 0054.
--
-- HOW TO CHECK IT (Supabase SQL editor), after running:
--   select uploader_id, report_id, on_trust from debug_uploads limit 1;          -- runs without an error
--   select key, value from config where key like 'debug_%per_user%' or key like 'debug_%user_max%';   -- four rows

alter table debug_uploads add column if not exists uploader_id uuid references creators (id) on delete cascade;
alter table debug_uploads add column if not exists report_id uuid references feedback_reports (id) on delete set null;
alter table debug_uploads add column if not exists on_trust boolean not null default false;

comment on column debug_uploads.uploader_id is
  'The signed-in explorer who sent it (D-118). Null for a file sent through a one-shot link, or pushed from a map by an admin.';
comment on column debug_uploads.report_id is
  'The report of theirs it belongs to, if they chose one. Tars sees it beside that report.';
comment on column debug_uploads.on_trust is
  'Sent by a trusted explorer: fast-tracked (first in Tars''s list, marked for the admin).';

create index if not exists debug_uploads_uploader on debug_uploads (uploader_id, uploaded_at desc) where uploader_id is not null;
create index if not exists debug_uploads_report on debug_uploads (report_id) where report_id is not null;

-- Row-level security stays ON with NO policy (0013): service role only. The explorer sees their own files only
-- through the hub's routes, which check who is asking.

insert into config (key, value, note) values
  ('debug_files_per_user_per_day', '3',
   'Private files one signed-in explorer may send in 24 hours without a link (D-118).'),
  ('trusted_debug_files_per_user_per_day', '10',
   'Private files a trusted explorer may send in 24 hours (D-118, fast-tracked).'),
  ('debug_user_max_bytes', '26214400',
   '25 MB: the largest private file a signed-in explorer may send without a link. A one-shot link still takes debug_max_bytes.'),
  ('trusted_debug_user_max_bytes', '104857600',
   '100 MB: the largest private file a trusted explorer may send (D-118, fast-tracked).')
on conflict (key) do nothing;
