-- SSE4 on Explorers: a page per pack and per campaign (listings), the push from the app (stage then
-- release), listing pictures, a contents index, licence ids and the built-on list. SSE4 push to the
-- store design (accepted by the owner 9 Dec 2026, "yes to all then"), packages PH1 to PH5; D-110.
-- Run after 0047. Safe to run twice.
--
-- ============================================================================================
-- WHAT THIS ADDS
--
--   v4_listings          one row per pack id and per published campaign: owner, title, summary,
--                        cover, licence id, fan setting, state and its newest item. A pack's
--                        listing slug is its pack id; a campaign's is keyed on the save's own
--                        campaign id, so pushing it again makes revision 2 on the same page.
--   v4_pushes            staged pushes from the app: who, which files by hash, the rows they would
--                        become, when, and whether released. A staged push reserves nothing and
--                        lapses after seven days.
--   v4_listing_pictures  listing pictures (a cover and up to twelve more), by hash, optionally for
--                        one thing inside the pack (a ship or a part).
--   v4_contents          the contents index: what each published pack holds, by key and id, with
--                        figures as published for ships and parts, so a set's page can show its
--                        ships and a search can find one ship inside a set.
--   v4_removal_requests  "Ask for removal": a maker's request to the owner. Removing stays the
--                        owner's alone.
--   on v4_items, new empty columns: listing_id, revision, licence_id, built_on, push_id.
--   config row app_origins (an empty list): extra addresses SSE4 may push from.
--   v4_release_push()    makes every file of a staged push public in one transaction, or none.
--
-- THE FILL-IN STEP (at the end) creates a listing for each pack id and each campaign that is already
-- published, and writes ONLY the new columns listing_id and revision on existing v4_items rows. No
-- file, hash, id, version, title, summary or state changes; the 0046 triggers are not touched (they
-- guard only a published pack's id, version, kind and hash, which this never writes). Nothing is
-- deleted. Running it again changes nothing (rows already filled are skipped).
--
-- HOW TO CHECK IT (Supabase SQL editor). Before running, note two numbers:
--   select count(distinct pack_id) as pack_ids, count(*) filter (where kind = 'campaign') as campaigns from v4_items;
-- After running, these should read: listings = pack_ids + campaigns, and 0 items without a listing:
--   select count(*) as listings from v4_listings;
--   select count(*) as items_without_listing from v4_items where listing_id is null;
-- Running it a second time changes nothing and the two numbers stay the same.
--
-- LOCKED TO THE SERVER: row-level security ON and NO policies on every new table (rule from 0003).
-- ============================================================================================

create table if not exists v4_listings (
  id              uuid primary key,
  kind            text not null check (kind in ('pack', 'campaign')),
  -- pack: the pack id. campaign: 'campaign:<maker id>:<the save''s campaign id>' (another maker's
  -- copy of the same campaign is their own page), or 'item:<v4_items.id>' for a campaign published
  -- without an id (before 0048, or a save with none).
  key             text not null,
  slug            text not null unique,
  -- Like the items: deleting the account deletes its listings (the pack ids stay reserved in 0046).
  creator_id      uuid not null references creators (id) on delete cascade,
  title           text not null,
  summary         text,
  cover_sha256    char(64),
  -- One of the licence list (CC-BY-4.0, CC-BY-SA-4.0, CC-BY-NC-4.0, CC0-1.0, all-rights-reserved),
  -- or null when the newest file names none from the list.
  licence_id      text,
  fan_setting     text,
  -- public: on the shelves. withdrawn: off the shelves by its maker, files still served. held and
  -- removed: a moderator's, as on items.
  state           text not null default 'public' check (state in ('public', 'withdrawn', 'held', 'removed')),
  newest_item_id  uuid,
  built_on        jsonb not null default '[]',
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  constraint v4_listings_key unique (kind, key)
);
create index if not exists v4_listings_shelf_idx on v4_listings (kind, state, updated_at desc);
create index if not exists v4_listings_creator_idx on v4_listings (creator_id);

create table if not exists v4_pushes (
  id           uuid primary key,
  creator_id   uuid not null references creators (id) on delete cascade,
  state        text not null default 'staged' check (state in ('staged', 'released', 'lapsed')),
  -- [{ sha256, bytes, kind, row: <the v4_items row it becomes>, listing: <the listing it joins> }]
  files        jsonb not null default '[]',
  -- [{ sha256, mime, width, height, bytes, for, caption, cover }]
  pictures     jsonb not null default '[]',
  -- What the store found, in words, as it answered the app.
  problems     jsonb not null default '[]',
  listing      jsonb not null default '{}',
  created_at   timestamptz not null default now(),
  expires_at   timestamptz not null default now() + interval '7 days',
  released_at  timestamptz
);
create index if not exists v4_pushes_creator_idx on v4_pushes (creator_id, created_at desc);

alter table v4_items add column if not exists listing_id uuid references v4_listings (id) on delete set null;
alter table v4_items add column if not exists revision   integer;
alter table v4_items add column if not exists licence_id text;
alter table v4_items add column if not exists built_on   jsonb not null default '[]';
alter table v4_items add column if not exists push_id    uuid references v4_pushes (id) on delete set null;
create index if not exists v4_items_listing_idx on v4_items (listing_id, created_at desc);

create table if not exists v4_listing_pictures (
  id          uuid primary key,
  listing_id  uuid not null references v4_listings (id) on delete cascade,
  item_id     uuid references v4_items (id) on delete set null,
  sha256      char(64) not null,
  mime        text not null check (mime in ('image/jpeg', 'image/png', 'image/webp')),
  width       integer not null,
  height      integer not null,
  bytes       integer not null,
  -- The thing inside the pack it shows (a ship's or part's id), or null for the listing as a whole.
  thing_id    text,
  caption     text,
  position    integer not null default 0,
  created_at  timestamptz not null default now()
);
create index if not exists v4_listing_pictures_idx on v4_listing_pictures (listing_id, position);

create table if not exists v4_contents (
  item_id   uuid not null references v4_items (id) on delete cascade,
  key       text not null,
  thing_id  text not null,
  name      text,
  figures   jsonb,
  primary key (item_id, key, thing_id)
);
create index if not exists v4_contents_thing_idx on v4_contents (thing_id);

create table if not exists v4_removal_requests (
  id          uuid primary key,
  creator_id  uuid references creators (id) on delete set null,
  listing_id  uuid references v4_listings (id) on delete set null,
  item_id     uuid references v4_items (id) on delete set null,
  reason      text,
  state       text not null default 'open' check (state in ('open', 'done', 'declined')),
  created_at  timestamptz not null default now(),
  closed_at   timestamptz,
  closed_by   uuid references creators (id) on delete set null,
  note        text
);
create index if not exists v4_removal_requests_open_idx on v4_removal_requests (state, created_at desc);

alter table v4_listings          enable row level security;
alter table v4_pushes            enable row level security;
alter table v4_listing_pictures  enable row level security;
alter table v4_contents          enable row level security;
alter table v4_removal_requests  enable row level security;

-- ============================================================================================
-- RELEASE A STAGED PUSH: every file public in one transaction, or none. Each staged file holds the
-- v4_items row it becomes and the listing it joins. The 0046 trigger still runs on each insert, so a
-- pack id that is someone else's, or a version published before, aborts the whole release. A
-- campaign listing is keyed on the save's campaign id and only its owner may add a revision.
-- Errors the hub turns into words: SX010 not this maker's or not staged, SX011 lapsed, SX012 a
-- listing (pack id or campaign) belongs to someone else.
-- ============================================================================================
create or replace function v4_release_push(p_push uuid, p_creator uuid) returns jsonb
language plpgsql as $$
declare
  push   v4_pushes%rowtype;
  f      jsonb;
  item   v4_items%rowtype;
  lst    jsonb;
  lid    uuid;
  owner  uuid;
  rev    integer;
  out    jsonb := '[]';
begin
  select * into push from v4_pushes where id = p_push for update;
  if not found or push.creator_id <> p_creator or push.state <> 'staged' then
    raise exception 'not a staged push of this maker' using errcode = 'SX010';
  end if;
  if push.expires_at < now() then
    update v4_pushes set state = 'lapsed' where id = p_push;
    raise exception 'that push lapsed' using errcode = 'SX011';
  end if;

  for f in select * from jsonb_array_elements(push.files) loop
    lst := f -> 'listing';
    select id, creator_id into lid, owner from v4_listings
      where kind = lst ->> 'kind' and key = lst ->> 'key' for update;
    if not found then
      lid := (lst ->> 'id')::uuid;
      insert into v4_listings (id, kind, key, slug, creator_id, title, summary, licence_id, fan_setting, built_on)
      values (lid, lst ->> 'kind', lst ->> 'key', lst ->> 'slug', p_creator, lst ->> 'title', lst ->> 'summary',
              lst ->> 'licence_id', lst ->> 'fan_setting', coalesce(lst -> 'built_on', '[]'));
    elsif owner <> p_creator then
      raise exception 'listing % belongs to another explorer', lst ->> 'key' using errcode = 'SX012';
    end if;

    item := jsonb_populate_record(null::v4_items, f -> 'row');
    -- jsonb_populate_record leaves a missing field null, not the column default: fill them here.
    item.pack_kinds := coalesce(item.pack_kinds, '{}');
    item.fictional := coalesce(item.fictional, false);
    item.requires := coalesce(item.requires, '[]');
    item.provides := coalesce(item.provides, '{}');
    item.stack := coalesce(item.stack, '[]');
    item.state := coalesce(item.state, 'public');
    item.download_count := 0;
    item.built_on := coalesce(item.built_on, '[]');
    item.listing_id := lid;
    item.push_id := p_push;
    item.created_at := now();
    item.updated_at := now();
    if item.kind = 'campaign' then
      -- A campaign's revisions: 1, 2, 3 on one listing, each at its own address <listing>-r<n>.
      select coalesce(max(revision), 0) + 1 into rev from v4_items where listing_id = lid;
      item.revision := rev;
      item.slug := (select slug from v4_listings where id = lid) || '-r' || rev;
    end if;
    insert into v4_items select item.*;

    update v4_listings set newest_item_id = item.id, title = coalesce(lst ->> 'title', title),
      summary = coalesce(lst ->> 'summary', summary), licence_id = coalesce(lst ->> 'licence_id', licence_id),
      fan_setting = coalesce(lst ->> 'fan_setting', fan_setting), built_on = coalesce(lst -> 'built_on', built_on),
      updated_at = now()
     where id = lid;

    insert into v4_contents (item_id, key, thing_id, name, figures)
    select item.id, c ->> 'key', c ->> 'thing_id', c ->> 'name', nullif(c -> 'figures', 'null'::jsonb)
      from jsonb_array_elements(coalesce(f -> 'contents', '[]')) c
    on conflict do nothing;

    out := out || jsonb_build_object('item_id', item.id, 'slug', item.slug, 'listing_id', lid, 'revision', item.revision);
  end loop;

  -- Pictures name the file they belong to by its place in the push (`file`, from 0).
  insert into v4_listing_pictures (id, listing_id, item_id, sha256, mime, width, height, bytes, thing_id, caption, position)
  select gen_random_uuid(), ((out -> ((p ->> 'file')::int)) ->> 'listing_id')::uuid, ((out -> ((p ->> 'file')::int)) ->> 'item_id')::uuid,
         p ->> 'sha256', p ->> 'mime', (p ->> 'width')::int, (p ->> 'height')::int, (p ->> 'bytes')::int, p ->> 'thing_id',
         p ->> 'caption', coalesce((p ->> 'position')::int, 0)
    from jsonb_array_elements(push.pictures) p
   where out -> ((p ->> 'file')::int) is not null;
  update v4_listings l set cover_sha256 = p ->> 'sha256'
    from jsonb_array_elements(push.pictures) p
   where (p ->> 'cover')::boolean is true and out -> ((p ->> 'file')::int) is not null
     and l.id = ((out -> ((p ->> 'file')::int)) ->> 'listing_id')::uuid;

  update v4_pushes set state = 'released', released_at = now() where id = p_push;
  return out;
end $$;

-- Extra addresses SSE4 may push from, beyond production and beta (built into the hub, cors.ts).
insert into config (key, value, note) values
  ('app_origins', '[]',
   'Extra web addresses (like "https://test.starsystemx.com") that may call the push and pairing routes, beyond v4., beta. and starsystemx.com, which are built in. A list of strings.')
on conflict (key) do nothing;

-- ============================================================================================
-- FILL-IN: a listing for every pack id and every campaign already published. Writes only the new
-- columns of existing items (listing_id, and revision 1 on campaigns). Safe to run twice.
-- ============================================================================================
insert into v4_listings (id, kind, key, slug, creator_id, title, summary, fan_setting, state, newest_item_id, created_at, updated_at)
select gen_random_uuid(), 'pack', n.pack_id, n.pack_id, n.creator_id, n.title, n.summary, n.fan_setting,
       case when exists (select 1 from v4_items x where x.kind = 'pack' and x.pack_id = n.pack_id and x.state = 'public') then 'public' else 'withdrawn' end,
       n.id, f.first_at, n.created_at
  from (select distinct on (pack_id) * from v4_items where kind = 'pack' and pack_id is not null order by pack_id, created_at desc) n
  join (select pack_id, min(created_at) as first_at from v4_items where kind = 'pack' group by pack_id) f using (pack_id)
on conflict (kind, key) do nothing;

insert into v4_listings (id, kind, key, slug, creator_id, title, summary, fan_setting, state, newest_item_id, created_at, updated_at)
select gen_random_uuid(), 'campaign', 'item:' || i.id, i.slug, i.creator_id, i.title, i.summary, i.fan_setting,
       case when i.state in ('public', 'withdrawn', 'held', 'removed') then i.state else 'withdrawn' end,
       i.id, i.created_at, i.created_at
  from v4_items i
 where i.kind = 'campaign' and i.listing_id is null
   and not exists (select 1 from v4_listings l where l.kind = 'campaign' and l.key = 'item:' || i.id)
on conflict do nothing;

update v4_items i set listing_id = l.id
  from v4_listings l
 where i.listing_id is null and i.kind = 'pack' and l.kind = 'pack' and l.key = i.pack_id;

update v4_items i set listing_id = l.id, revision = 1
  from v4_listings l
 where i.listing_id is null and i.kind = 'campaign' and l.kind = 'campaign' and l.key = 'item:' || i.id;

comment on table v4_listings is 'One page per SSE4 pack id and per published campaign, holding its versions or revisions (0048, D-110).';
comment on table v4_pushes is 'Staged pushes from SSE4: checked, stored by hash, not public until released in one transaction (0048, D-110).';
