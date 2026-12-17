-- 0053: THE AGENT IS TARS (D-115). Alex, 17 Dec 2026: "pushed by Tars - you have a name now".
--
-- Safe whether or not 0052's key line has been run:
--   - v4_agent_key now names a new agent after its handle ('tars' shows as "Tars"), not "Claude (agent for ...)".
--   - An agent already made as 'claude-agent' is renamed to handle 'tars', name "Tars", in place: same
--     account, same keys, so a key already minted keeps working and nothing needs running again. Skipped
--     when there is no claude-agent, or when the handle 'tars' is already someone's.
-- Nothing is deleted; published items are not touched (they point at the account, not its name).
-- Run AFTER 0052. Safe to run twice.
--
-- Then, if you have not made a key yet:  select v4_agent_key('tars', '<your handle>');
-- Switch it off:                         select v4_agent_revoke('tars');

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
    values (gen_random_uuid(), p_agent, initcap(replace(p_agent, '-', ' ')), 'user', 'active', sponsor)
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

revoke execute on function v4_agent_key(text, text) from public, anon, authenticated;

update creators set handle = 'tars', display_name = 'Tars'
 where handle = 'claude-agent' and agent_for is not null
   and not exists (select 1 from creators where handle = 'tars');
