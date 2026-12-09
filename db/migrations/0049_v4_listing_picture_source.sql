-- SSE4 listing pictures (D-111): every listing has an image. The owner, 9 Dec 2026: "we do need 'an
-- image'... add 'mini ships' or symbology for more esoteric packs. Let them also upload gallery photos -
-- their own images - they can use one or an autogen as a cover. and multiple images can slideshow."
-- Run after 0048. Safe to run twice.
--
-- ============================================================================================
-- WHAT THIS CHANGES
--
--   v4_listing_pictures.source   new column, default 'upload': where a picture came from. 'upload'
--                                (the maker's own), 'app' (drawn by SSE4 from the campaign or its
--                                ships), 'card' (drawn by the store itself, D-21's rule). Existing
--                                rows become 'upload', which is what they are.
--   asset_refcount()             also counts listing pictures, so deleting a V3 map that shares a
--                                picture's bytes can never delete a V4 listing's picture. It only
--                                ever stops a delete; it never causes one.
--   v4_release_push()            the same as 0048's, writing the new column ('app' when the push
--                                marked a picture "auto"). Nothing else in it changes.
--
-- Nothing is deleted and no published file, item or listing changes.
--
-- HOW TO CHECK IT: after running, this returns one row, 'source':
--   select column_name from information_schema.columns where table_name = 'v4_listing_pictures' and column_name = 'source';
-- ============================================================================================

alter table v4_listing_pictures add column if not exists source text not null default 'upload';
do $$ begin
  alter table v4_listing_pictures add constraint v4_listing_pictures_source_check check (source in ('upload', 'app', 'card'));
exception when duplicate_object then null;
end $$;
create index if not exists v4_listing_pictures_sha_idx on v4_listing_pictures (sha256);

create or replace function asset_refcount(p_sha256 char(64)) returns integer language sql stable as $$
  select (select count(*) from system_assets where sha256 = p_sha256)::integer
       + (select count(*) from v4_listing_pictures where sha256 = p_sha256)::integer;
$$;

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
  insert into v4_listing_pictures (id, listing_id, item_id, sha256, mime, width, height, bytes, thing_id, caption, position, source)
  select gen_random_uuid(), ((out -> ((p ->> 'file')::int)) ->> 'listing_id')::uuid, ((out -> ((p ->> 'file')::int)) ->> 'item_id')::uuid,
         p ->> 'sha256', p ->> 'mime', (p ->> 'width')::int, (p ->> 'height')::int, (p ->> 'bytes')::int, p ->> 'thing_id',
         p ->> 'caption', coalesce((p ->> 'position')::int, 0),
         case when (p ->> 'auto')::boolean is true then 'app' else 'upload' end
    from jsonb_array_elements(push.pictures) p
   where out -> ((p ->> 'file')::int) is not null;
  update v4_listings l set cover_sha256 = p ->> 'sha256'
    from jsonb_array_elements(push.pictures) p
   where (p ->> 'cover')::boolean is true and out -> ((p ->> 'file')::int) is not null
     and l.id = ((out -> ((p ->> 'file')::int)) ->> 'listing_id')::uuid;

  update v4_pushes set state = 'released', released_at = now() where id = p_push;
  return out;
end $$;
