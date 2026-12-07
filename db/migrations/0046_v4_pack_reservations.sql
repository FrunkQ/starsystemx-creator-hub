-- SSE4 packs: a published pack id, and every version of it, stay reserved for ever (D-106; launch
-- review 7 Dec 2026 section 3.8 and question 6, Alex: "yes"). Run after 0044 (0045 is not needed
-- first). Safe to run twice.
--
-- ============================================================================================
-- THE FAULT THIS CLOSES. `v4_items.creator_id` cascades on account deletion (0044), and the hub
-- checked "who owns this pack id" and "is this version already published" only against rows that
-- still exist. So once a maker deleted their account, a stranger could publish the same id and the
-- same version number with different bytes, and every campaign that names `id@version` would fetch
-- the stranger's file.
--
-- WHAT THIS ADDS (nothing existing is altered, rewritten or deleted):
--
--   v4_pack_ids       one row per pack id ever published: who claimed it. When that account is
--                     deleted the owner becomes NULL and the id is reserved for ever: nobody,
--                     including a new account by the same person, may publish under it again.
--   v4_pack_versions  one row per id@version ever published, with the SHA-256 of its bytes and its
--                     slug. Never deleted, so a version number is never reused, and the hub can say
--                     "its maker deleted their account" (410) instead of "not found".
--   a trigger on v4_items that fills both on every pack insert and REFUSES the insert when the id
--   belongs to someone else (or to a deleted account) or the version was ever published. The rule
--   lives in the database, so no code path and no race can get round it.
--   a trigger that refuses changing a published pack's id, version, kind or file hash.
--
-- WHAT IS KEPT ABOUT A DELETED MAKER: nothing personal. The pack id, version numbers, file hashes and
-- slugs only. The account, its items and their listings still go, as the terms say.
--
-- BACKFILL: every pack already published is copied in, first publisher of an id as its owner.
--
-- LOCKED TO THE SERVER: row-level security ON and NO policies, the standing rule from 0003.
-- ============================================================================================

create table if not exists v4_pack_ids (
  pack_id     text primary key,
  -- NULL once the account that claimed it is deleted: reserved for ever, publishable by nobody.
  creator_id  uuid references creators (id) on delete set null,
  claimed_at  timestamptz not null default now()
);

create table if not exists v4_pack_versions (
  pack_id       text not null references v4_pack_ids (pack_id),
  pack_version  text not null,
  sha256        char(64) not null,
  slug          text not null,
  published_at  timestamptz not null default now(),
  primary key (pack_id, pack_version)
);
create unique index if not exists v4_pack_versions_slug on v4_pack_versions (slug);

alter table v4_pack_ids      enable row level security;
alter table v4_pack_versions enable row level security;

-- Backfill: first publisher of each id owns it; every published version is reserved.
insert into v4_pack_ids (pack_id, creator_id, claimed_at)
select distinct on (pack_id) pack_id, creator_id, created_at
  from v4_items
 where kind = 'pack' and pack_id is not null
 order by pack_id, created_at
on conflict (pack_id) do nothing;

insert into v4_pack_versions (pack_id, pack_version, sha256, slug, published_at)
select pack_id, pack_version, sha256, slug, created_at
  from v4_items
 where kind = 'pack' and pack_id is not null and pack_version is not null
on conflict do nothing;

-- Errors the hub turns into words: SX001 the id is someone else's (or a deleted account's),
-- SX002 that version was published before, SX003 a published pack's identity cannot change.
create or replace function v4_reserve_pack() returns trigger
language plpgsql as $$
declare
  owner uuid;
begin
  if new.kind <> 'pack' then
    return new;
  end if;
  if new.pack_id is null or new.pack_version is null then
    raise exception 'a pack needs an id and a version' using errcode = 'SX002';
  end if;
  insert into v4_pack_ids (pack_id, creator_id) values (new.pack_id, new.creator_id)
    on conflict (pack_id) do nothing;
  select creator_id into owner from v4_pack_ids where pack_id = new.pack_id for update;
  if owner is null or owner <> new.creator_id then
    raise exception 'pack id % is reserved', new.pack_id using errcode = 'SX001';
  end if;
  insert into v4_pack_versions (pack_id, pack_version, sha256, slug)
    values (new.pack_id, new.pack_version, new.sha256, new.slug)
    on conflict do nothing;
  if not found then
    raise exception 'pack % version % was published before', new.pack_id, new.pack_version using errcode = 'SX002';
  end if;
  return new;
end $$;

create or replace trigger v4_items_reserve_pack
  before insert on v4_items
  for each row execute function v4_reserve_pack();

create or replace function v4_pack_identity_fixed() returns trigger
language plpgsql as $$
begin
  if old.kind = 'pack' and (new.kind is distinct from old.kind or new.pack_id is distinct from old.pack_id
      or new.pack_version is distinct from old.pack_version or new.sha256 is distinct from old.sha256) then
    raise exception 'a published pack version never changes' using errcode = 'SX003';
  end if;
  return new;
end $$;

create or replace trigger v4_items_pack_identity_fixed
  before update on v4_items
  for each row execute function v4_pack_identity_fixed();

comment on table v4_pack_ids is
  'Every SSE4 pack id ever published on Explorers and who claimed it (0046, D-106). creator_id NULL: the maker deleted their account and the id is reserved for ever. Never deleted.';
comment on table v4_pack_versions is
  'Every SSE4 pack id@version ever published, with its file hash and slug (0046, D-106). Never deleted, so a version is never reused with other bytes.';
