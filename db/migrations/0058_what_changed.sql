-- 0058: what its maker said changed in a version (D-130). The SSE4 app and the upload page already send this line; the
-- store checked it and then showed it to nobody. It is shown on the pack's page and sent to the app, so that someone
-- with an older version can read what is new before they take it.
--
-- ADDS one nullable column. Nothing is rewritten, nothing is deleted, no published row changes: every version already
-- here gets null, which the app shows as "The maker did not say what changed." v4_release_push already copies every
-- column of a staged item (`insert into v4_items select item.*`), so the function is unchanged. Safe to run twice.
-- The site works the same before this runs; the line is simply not kept.
--
-- HOW TO CHECK IT (Supabase SQL editor), after running:
--   select count(*) from v4_items where what_changed is not null;   -- 0, until the next pack is published

alter table v4_items add column if not exists what_changed text;

comment on column v4_items.what_changed is
  'What the maker said changed in this version, in a sentence (at most 300 characters). Shown only. Null when they did not say, and for everything published before 0058.';
