-- 0050: what a V4 item holds, as SSE4 counted it (D-113, Alex 9 Dec 2026: name stars, planets, moons,
-- constructs and so on on the store's cards, not files and contents lists).
--
-- Adds one nullable column. Nothing is rewritten, nothing is deleted, no published row changes: every
-- existing row gets null, and the store then shows its own count of the pack with the plumbing left out.
-- v4_release_push already copies every column of a staged row (`insert into v4_items select item.*`),
-- so pushes from the app carry `holds` with no change to the function. Safe to run twice.

alter table v4_items add column if not exists holds jsonb;

comment on column v4_items.holds is
  'What the item holds as the SSE4 app counted it at push: {thing: count}, things from src/lib/v4/holds.ts. A maker''s claim, shown only. Null for web uploads and anything published before 0050.';
