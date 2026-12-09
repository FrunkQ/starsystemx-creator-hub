-- 0050: what a V4 item holds and its sketch, as SSE4 sent them, and each listing picture's look and
-- screen (D-113, Alex 9 Dec 2026: name stars, planets, moons, constructs on the cards; one picture
-- system with real, vector and diagram looks and a green or amber screen on any picture).
--
-- Adds four nullable columns. Nothing is rewritten, nothing is deleted, no published row changes:
-- every existing row gets null, which means "as before". v4_release_push already copies every column
-- of a staged item (`insert into v4_items select item.*`), and the store sets look and screen after a
-- release, so the function is unchanged. Safe to run twice.

alter table v4_items add column if not exists holds jsonb;
alter table v4_items add column if not exists sketch jsonb;
alter table v4_listing_pictures add column if not exists look text;
alter table v4_listing_pictures add column if not exists screen text;

do $$ begin
  alter table v4_listing_pictures add constraint v4_listing_pictures_look_check check (look in ('real', 'vector'));
exception when duplicate_object then null; end $$;
do $$ begin
  alter table v4_listing_pictures add constraint v4_listing_pictures_screen_check check (screen in ('amber', 'mono', 'green', 'night'));
exception when duplicate_object then null; end $$;

comment on column v4_items.holds is
  'What the item holds as the SSE4 app counted it at push: {thing: count}, things from src/lib/v4/holds.ts. A maker''s claim, shown only. Null for web uploads and anything published before 0050.';
comment on column v4_items.sketch is
  'A campaign''s sketch of its system from the SSE4 app (src/lib/v4/sketch.ts), drawn on its Diagram cover. Shown only.';
comment on column v4_listing_pictures.look is 'Which camera look a picture is: real or vector. Null for the card and plain uploads.';
comment on column v4_listing_pictures.screen is 'The screen a picture is shown on (applied when drawn; the bytes never change). Null is as taken.';
