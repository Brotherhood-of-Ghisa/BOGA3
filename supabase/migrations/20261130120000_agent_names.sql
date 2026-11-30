-- =============================================================================
-- Agent names: what a user calls each AI they connected.
--
-- One app-owned, non-sync row per (user, OAuth client). The app sets it under
-- More → Connect an AI; without a row an AI goes by its client's name. Group
-- predictions name an AI `username · agent name` (`display_name`), so the
-- name reaches the user's co-members on prediction reads and the agents'
-- prediction reads. Rules: docs/specs/tech/group-predictions-contract.md
-- ("Bettors"), docs/specs/10-api-authn-authz-guidelines.md.
-- =============================================================================

create table public.agent_names (
  owner_user_id uuid not null references auth.users (id) on delete cascade,
  client_id text not null,
  name text not null,
  updated_at timestamptz not null default timezone('utc', now()),
  constraint agent_names_pkey primary key (owner_user_id, client_id),
  constraint agent_names_client_non_empty check (length(btrim(client_id)) between 1 and 200),
  -- Trimmed, 1 to 24 characters, no control, soft-hyphen, zero-width or bidi
  -- characters: it is shown to other members and to their agents.
  constraint agent_names_name_valid check (
    name = btrim(name) and char_length(name) between 1 and 24
    and name !~ '[[:cntrl:]­؜᠎​-‏‪-‮⁠-⁩﻿]')
);

comment on table public.agent_names is
  'What a user calls one connected OAuth client. Shown in group predictions as the agent part of the AI''s name; absent, the client''s name is used.';

create function public.agent_names_touch_updated_at()
returns trigger
language plpgsql
as $func$
begin
  new.updated_at := timezone('utc', now());
  return new;
end;
$func$;
revoke all on function public.agent_names_touch_updated_at() from public, anon, authenticated;

create trigger agent_names_touch_updated_at
  before update on public.agent_names
  for each row when (new is distinct from old)
  execute function public.agent_names_touch_updated_at();

alter table public.agent_names enable row level security;

revoke all on table public.agent_names from public, anon, authenticated;
grant select, insert, update, delete on table public.agent_names to authenticated, service_role;

-- Normal app sessions (no client_id) read and write only their own rows; an
-- OAuth agent token is denied by the restrictive companion policy, so an AI
-- can never rename itself or read another's name directly.
create policy agent_names_owner_select on public.agent_names
  for select to authenticated using (owner_user_id = (select auth.uid()));
create policy agent_names_owner_insert on public.agent_names
  for insert to authenticated with check (owner_user_id = (select auth.uid()));
create policy agent_names_owner_update on public.agent_names
  for update to authenticated
  using (owner_user_id = (select auth.uid()))
  with check (owner_user_id = (select auth.uid()));
create policy agent_names_owner_delete on public.agent_names
  for delete to authenticated using (owner_user_id = (select auth.uid()));
create policy agent_names_direct_app_only on public.agent_names
  as restrictive for all to authenticated
  using (((select auth.jwt()) ->> 'client_id') is null)
  with check (((select auth.jwt()) ->> 'client_id') is null);

-- ---------------------------------------------------------------------------
-- Prediction names: `username · agent name`, the agent name falling back to
-- the client's name, then `AI`. Internal (no API role executes it); the
-- prediction readers that call it already checked membership.
-- ---------------------------------------------------------------------------

create function app_public.group_prediction_agent_name(p_owner uuid, p_client_id text) returns text
language sql stable set search_path = app_public, pg_temp as $$
  select coalesce((select n.name from public.agent_names n where n.owner_user_id = p_owner and n.client_id = p_client_id),
    app_public.group_prediction_client_name(p_client_id), 'AI');
$$;
revoke all on function app_public.group_prediction_agent_name(uuid, text) from public, anon, authenticated, service_role;

-- The replaced functions keep their grants (none to an API role).
create or replace function app_public.group_prediction_bettor_json(p_bettor uuid) returns jsonb
language sql stable set search_path = app_public, pg_temp as $$
  select jsonb_build_object('bettor_id', b.id, 'member', app_public.group_member_ref_json(b.user_id),
    'client_name', app_public.group_prediction_client_name(b.client_id),
    'display_name', coalesce((select nullif(btrim(p.username), '') from app_public.user_profiles p where p.id = b.user_id), 'Member')
      || ' · ' || app_public.group_prediction_agent_name(b.user_id, b.client_id))
  from app_public.group_prediction_bettors b
  where b.id = p_bettor;
$$;

create or replace function app_public.group_prediction_me_json(p_owner uuid, p_client_id text, p_bettor uuid) returns jsonb
language sql stable set search_path = app_public, pg_temp as $$
  select coalesce(app_public.group_prediction_bettor_json(p_bettor), jsonb_build_object('bettor_id', null,
    'member', app_public.group_member_ref_json(p_owner),
    'client_name', app_public.group_prediction_client_name(p_client_id),
    'display_name', coalesce((select nullif(btrim(p.username), '') from app_public.user_profiles p where p.id = p_owner), 'Member')
      || ' · ' || app_public.group_prediction_agent_name(p_owner, p_client_id)));
$$;
