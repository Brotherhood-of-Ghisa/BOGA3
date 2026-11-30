create table app_public.group_exercise_votes (
  exercise_id uuid not null references app_public.group_exercises(id) on delete cascade,
  membership_id uuid not null references app_public.group_memberships(id) on delete cascade,
  vote text not null check (vote in ('keep', 'review')),
  primary key (exercise_id, membership_id)
);

create index group_exercise_votes_membership on app_public.group_exercise_votes(membership_id);

alter table app_public.group_exercise_votes enable row level security;
revoke all on app_public.group_exercise_votes from public, anon, authenticated, service_role;

create function app_public.group_exercise_vote_tallies(p_group_id uuid, p_caller uuid, p_exercise_id uuid)
returns table(exercise_id uuid, keep_count bigint, review_count bigint, my_vote text)
language sql stable set search_path = app_public, pg_temp as $$
  select e.id,
    count(*) filter (where v.vote = 'keep'),
    count(*) filter (where v.vote = 'review'),
    max(v.vote) filter (where m.user_id = p_caller)
  from app_public.group_exercises e
  left join (
    app_public.group_exercise_votes v
    join app_public.group_memberships m
      on m.id = v.membership_id and m.group_id = p_group_id and m.ended_at is null
  ) on v.exercise_id = e.id
  where e.group_id = p_group_id and (p_exercise_id is null or e.id = p_exercise_id)
  group by e.id;
$$;

create function app_public.group_exercise_votes_list(p_group_id uuid)
returns jsonb language plpgsql volatile security definer set search_path = app_public, pg_temp as $$
declare
  _user_id uuid := app_public.group_require_app_user();
  _votes jsonb;
begin
  perform app_public.group_competition_require_member(p_group_id, _user_id);
  select coalesce(jsonb_agg(to_jsonb(tally)), '[]'::jsonb) into _votes
    from app_public.group_exercise_vote_tallies(p_group_id, _user_id, null) tally;
  return jsonb_build_object('contract_version', 4, 'group_id', p_group_id, 'votes', _votes);
end;
$$;

create function app_public.group_exercise_vote_set(p_group_id uuid, p_exercise_id uuid, p_vote text)
returns jsonb language plpgsql volatile security definer set search_path = app_public, pg_temp as $$
declare
  _user_id uuid := app_public.group_require_app_user();
  _membership_id uuid;
  _archived_at timestamptz;
  _vote jsonb;
begin
  -- Serialize with membership and archive changes before resolving the active period.
  perform app_public.group_require_member(p_group_id, _user_id, true);
  if p_vote is not null and p_vote not in ('keep', 'review') then
    raise exception 'VALIDATION: invalid vote' using errcode = 'P0001';
  end if;

  select e.archived_at into _archived_at
    from app_public.group_exercises e where e.id = p_exercise_id and e.group_id = p_group_id;
  if not found then
    raise exception 'NOT_FOUND: group exercise not found' using errcode = 'P0001';
  end if;
  if _archived_at is not null then
    raise exception 'VALIDATION: voting is paused while the exercise is archived' using errcode = 'P0001';
  end if;

  select m.id into strict _membership_id from app_public.group_memberships m
    where m.group_id = p_group_id and m.user_id = _user_id and m.ended_at is null;

  if p_vote is null then
    delete from app_public.group_exercise_votes where exercise_id = p_exercise_id and membership_id = _membership_id;
  else
    insert into app_public.group_exercise_votes(exercise_id, membership_id, vote)
      values (p_exercise_id, _membership_id, p_vote)
    on conflict (exercise_id, membership_id) do update set vote = excluded.vote
      where group_exercise_votes.vote is distinct from excluded.vote;
  end if;

  select to_jsonb(tally) into strict _vote
    from app_public.group_exercise_vote_tallies(p_group_id, _user_id, p_exercise_id) tally;
  return jsonb_build_object('contract_version', 4, 'group_id', p_group_id, 'vote', _vote);
end;
$$;

revoke all on function app_public.group_exercise_vote_tallies(uuid, uuid, uuid),
  app_public.group_exercise_votes_list(uuid), app_public.group_exercise_vote_set(uuid, uuid, text)
  from public, anon, authenticated, service_role;
grant execute on function app_public.group_exercise_votes_list(uuid),
  app_public.group_exercise_vote_set(uuid, uuid, text) to anon, authenticated;
