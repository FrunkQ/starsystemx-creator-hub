-- 0057: TARS LOOKS AT UPLOADED PICTURES FIRST (D-129). Alex, 30 Dec 2026: "i guess someone could make a nasty
-- postcard so they do need checked. Maybe put an LLM in to do a furst pass for anything dodgy and refer to me if
-- needed. Tars?", and his choice the same day: "Yes, check at upload", with a trial of 50 where he still decides.
--
-- ADDS columns to `assets` and three config rows. Changes no verdict, no picture and no existing row's meaning;
-- nothing is deleted. Safe to run twice. Run after 0056. Nothing is checked until the Worker secret
-- ANTHROPIC_API_KEY is set as well.
--
--   check_*      what Tars said about this picture, when, by which model, in which mode, and what it cost.
--   check_passed true only when Tars's answer is what let the picture out. Undone from the review page.
--   locked_at    suspected child sexual abuse material: nobody is served the picture, staff included, and its
--                bytes are never deleted. lock_paused lists the accounts paused by that lock, so lifting it
--                gives back exactly those.
--
-- HOW TO CHECK IT (Supabase SQL editor), after running:
--   select key, value from config where key like 'picture_check%';   -- three rows, picture_check is "trial"

alter table assets add column if not exists check_answer     text;
alter table assets add column if not exists check_concern    text;
alter table assets add column if not exists check_reason     text;
alter table assets add column if not exists check_model      text;
alter table assets add column if not exists check_mode       text;
alter table assets add column if not exists check_at         timestamptz;
alter table assets add column if not exists check_tries      integer not null default 0;
alter table assets add column if not exists check_passed     boolean not null default false;
alter table assets add column if not exists check_tokens_in  integer;
alter table assets add column if not exists check_tokens_out integer;
alter table assets add column if not exists locked_at        timestamptz;
alter table assets add column if not exists lock_paused      uuid[] not null default '{}';

do $$ begin
  alter table assets add constraint assets_check_answer_known check (check_answer in ('fine', 'unsure', 'stop'));
exception when duplicate_object then null;
end $$;

create index if not exists assets_check_waiting on assets (first_seen_at) where check_at is null and kind = 'image';
create index if not exists assets_check_done on assets (check_at desc) where check_answer is not null;

insert into config (key, value, note) values
  ('picture_check', '"trial"',
   'Whether Tars looks at uploaded pictures first (D-129). "off": no. "trial": he looks and his answer is recorded, but every picture still waits for you. "live": pictures he is sure about go out, the rest wait for you. Needs the ANTHROPIC_API_KEY secret.'),
  ('picture_check_trial_size', '50',
   'How many pictures the trial looks at before it stops and waits for you to compare.'),
  ('picture_check_per_day', '100',
   'The most pictures Tars looks at in 24 hours, so a flood of uploads cannot run up a bill. Past it, pictures wait for you as before.')
on conflict (key) do nothing;
