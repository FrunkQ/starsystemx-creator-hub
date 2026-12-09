-- 0051: the SSE4 switch (D-114, Alex 9 Dec 2026: "Have a v4 switch under admin that hides the v4
-- stuff for now"; "the switch just hides them from ui - they can still be downloaded if you know the url").
--
-- Adds one config row, off. Off hides SSE4 packs and campaigns from the shelves, the share page and
-- maker pages for everyone but admins; direct links, downloads, the app's push and pack routes keep
-- working. Turn it on from Admin > Gates ("Show SSE4 to everyone"). Changes no other row; nothing
-- published changes. Safe to run twice (an existing row keeps its value).

insert into config (key, value, note) values
  ('v4_shown', 'false',
   'Whether SSE4 packs and campaigns show on the site''s pages. false: admins only (links, downloads and the app still work). true: everyone.')
on conflict (key) do nothing;
