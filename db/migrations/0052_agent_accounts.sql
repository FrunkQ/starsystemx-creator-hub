-- 0052: AGENT ACCOUNTS (D-115). Alex, 17 Dec 2026: "a way for YOU to easily add new files and versions
-- without me doing it by hand... give yourself a special account... live at once".
--
-- An agent account is a creators row with `agent_for` set: the explorer it publishes FOR. It has no
-- Supabase user, so nobody can sign in as it; it acts only through an app key minted below. A request
-- with that key is its sponsor publishing (their pack ids, their listings), stamped with the agent in
-- `pushed_by`, and the hub lets that key reach the push and its release and nothing else
-- (src/lib/server/agent.ts). It adds files and versions; it cannot withdraw, remove, re-cover or
-- delete anything.
--
-- Adds three nullable columns and two functions. Nothing is rewritten or deleted; every existing row
-- gets null, which means "made by its maker". v4_release_push already copies every column of a staged
-- item (`insert into v4_items select item.*`), so it is unchanged. Safe to run twice.
--
-- AFTER RUNNING, in the SQL editor:
--   select v4_agent_key('claude-agent', '<your handle>');
-- makes the account (first time) and prints a new key ONCE. Keep it like a password. To switch every
-- key off:
--   select v4_agent_revoke('claude-agent');
-- (answers how many keys it revoked). Suspending the account on its admin page also stops it at once.
-- To see the agent and its keys:
--   select c.handle, c.agent_for, t.name, t.created_at, t.last_used_at, t.revoked_at
--     from creators c join app_tokens t on t.creator_id = c.id where c.agent_for is not null;

alter table creators add column if not exists agent_for uuid references creators (id) on delete cascade;
alter table v4_pushes add column if not exists pushed_by uuid references creators (id) on delete set null;
alter table v4_items add column if not exists pushed_by uuid references creators (id) on delete set null;

comment on column creators.agent_for is
  'D-115: set on an agent account, the explorer it publishes for. No sign-in; its app keys reach only the push and its release.';
comment on column v4_pushes.pushed_by is 'D-115: the agent account that made this push for its maker; null when the maker did.';
comment on column v4_items.pushed_by is 'D-115: the agent account that pushed this item for its maker; null when the maker did.';

create or replace function v4_agent_key(p_agent text, p_for text) returns text
language plpgsql as $$
declare
  sponsor uuid;
  agent   creators%rowtype;
  token   text;
begin
  select id into sponsor from creators where handle = p_for and agent_for is null and state = 'active';
  if sponsor is null then
    raise exception 'no active explorer with the handle %', p_for;
  end if;
  select * into agent from creators where handle = p_agent;
  if not found then
    insert into creators (id, handle, display_name, role, state, agent_for)
    values (gen_random_uuid(), p_agent, 'Claude (agent for ' || p_for || ')', 'user', 'active', sponsor)
    returning * into agent;
  elsif agent.agent_for is null then
    raise exception '% is an ordinary account; an agent needs a handle of its own', p_agent;
  elsif agent.agent_for <> sponsor then
    raise exception '% is already an agent for someone else', p_agent;
  elsif agent.state <> 'active' then
    raise exception '% is %; make it active on its admin page first', p_agent, agent.state;
  end if;
  -- 64 hex digits, the shape the hub's app keys have; only its sha256 is kept.
  token := replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
  insert into app_tokens (id, token_hash, creator_id, name, scopes)
  values (gen_random_uuid(), encode(sha256(convert_to(token, 'UTF8')), 'hex'), agent.id,
          'Agent key (' || to_char(now(), 'YYYY-MM-DD') || ')', '{agent-push}');
  return token;
end $$;

create or replace function v4_agent_revoke(p_agent text) returns integer
language plpgsql as $$
declare
  n integer;
begin
  update app_tokens set revoked_at = now()
   where revoked_at is null
     and creator_id = (select id from creators where handle = p_agent and agent_for is not null);
  get diagnostics n = row_count;
  return n;
end $$;

-- The owner's tools, from the SQL editor only: never callable through the public API.
revoke execute on function v4_agent_key(text, text) from public, anon, authenticated;
revoke execute on function v4_agent_revoke(text) from public, anon, authenticated;
