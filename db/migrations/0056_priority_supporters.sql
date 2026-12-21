-- 0056: PRIORITY SUPPORTERS (D-119). Alex, 21 Dec 2026: "we probbaly need to add the concept of a priority user to
-- exploreres - if i get a petron and the sign up they can get that a a stage 2 trusted".
--
-- Priority is the Pro tier that already exists (0005: entitlements, creators.account_tier kept in step by trigger).
-- A Patreon pledge grants it once Patreon is switched on; the owner can grant it by hand from the explorer's admin
-- page (a 'manual' entitlement). A priority explorer counts as trusted (stage 2) everywhere trust counts, and gets
-- the two allowances below. Their standing is never shown publicly.
--
-- ADDS two config rows. Changes no existing row; nothing is deleted. Safe to run twice. Run after 0055.
--
-- HOW TO CHECK IT (Supabase SQL editor), after running:
--   select key, value from config where key like 'priority_%';   -- two rows

insert into config (key, value, note) values
  ('priority_reports_per_user_per_day', '20',
   'Reports a priority supporter (the Pro tier, D-119) may send in 24 hours. Never fewer than the trusted allowance.'),
  ('priority_debug_files_per_user_per_day', '20',
   'Private files a priority supporter (the Pro tier, D-119) may send in 24 hours, up to the trusted size each.')
on conflict (key) do nothing;
