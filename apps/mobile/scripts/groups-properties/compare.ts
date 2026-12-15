// What the board property suite compares after a publication, and how it
// reports the first difference. The live publisher's state and the full
// rebuild's state are snapshots of one group taken in the same transaction,
// so they differ only where the publishers wrote differently, and in
// generated identifiers: event ids are compared by stream position (inside
// strings too), and write tokens, which every score write regenerates, are
// left out.

import { jsonDifference } from '../perf/groups/parity.ts';

/** Snapshot sections in reporting order: what a member reads first, then the tables behind it. */
export const SECTIONS = [
  'boards', 'podiums', 'events', 'entries', 'certifications', 'scores', 'board_state', 'exercises', 'revisions', 'queue', 'bindings',
] as const;
export type Section = (typeof SECTIONS)[number];
export type Snapshot = Record<Section, unknown>;

/** The group's published state ($1: group id), with `event_ids` mapping each event id to its stream position. */
export const STATE_SQL = `with members as (select distinct gm.user_id from app_public.group_memberships gm where gm.group_id=$1),
  ev as (select e.*, row_number() over (order by e.seq) as position from app_public.group_events e where e.group_id=$1)
select jsonb_build_object(
  'events', (select coalesce(jsonb_agg((to_jsonb(e)-'id'-'seq'-'related_event_id'-'position')
      || jsonb_build_object('position',e.position,'related',(select r.position from ev r where r.id=e.related_event_id)) order by e.position),'[]')
    from ev e),
  'event_ids', (select coalesce(jsonb_object_agg(e.id,e.position),'{}') from ev e),
  'entries', (select coalesce(jsonb_agg(to_jsonb(e) order by e.group_exercise_id,e.rules_revision,e.member_user_id,e.metric,e.certified),'[]')
    from app_public.group_metric_board_entries e where e.group_id=$1),
  'certifications', (select coalesce(jsonb_agg(to_jsonb(c) order by c.member_user_id,c.set_id,c.metric,c.certified_at),'[]')
    from app_public.group_metric_certifications c where c.group_id=$1),
  'scores', (select coalesce(jsonb_agg(to_jsonb(s) order by s.group_exercise_id,s.rules_revision,s.member_user_id,s.set_id,s.metric),'[]')
    from app_public.group_metric_set_scores s where s.group_id=$1),
  'board_state', (select coalesce(jsonb_agg(to_jsonb(b) order by b.group_exercise_id,b.rules_revision,b.member_user_id),'[]')
    from app_public.group_metric_board_state b where b.group_id=$1),
  'exercises', (select coalesce(jsonb_agg(to_jsonb(ge) order by ge.name),'[]') from app_public.group_exercises ge where ge.group_id=$1),
  'revisions', (select coalesce(jsonb_agg(to_jsonb(r) order by r.group_exercise_id,r.revision),'[]')
    from app_public.group_rule_revisions r where r.group_id=$1),
  'queue', (select coalesce(jsonb_agg(to_jsonb(q)-'id' order by q.group_exercise_id),'[]')
    from app_public.group_metric_eval_queue q where q.group_id=$1),
  'bindings', (select coalesce(jsonb_agg(to_jsonb(b) order by b.member_user_id,b.set_id),'[]')
    from app_public.group_set_body_weight_bindings b join members m on m.user_id=b.member_user_id)
) as state`;

/**
 * A digest of the run's outcome so far, free of generated identifiers ($1:
 * group id): each entry's member, exercise, metric, scope, set and values,
 * and each event's kind, member, exercise and set in stream order per
 * exercise (one write can queue several exercises, and they publish in the
 * order of their random ids). Two runs of one seed must match it step by step.
 */
export const DIGEST_SQL = `select md5(jsonb_build_array(
  (select coalesce(jsonb_agg(jsonb_build_array(e.member_user_id,ge.name,e.rules_revision,e.metric,e.certified,e.set_id,e.value,e.previous_value)
      order by ge.name,e.rules_revision,e.member_user_id,e.metric,e.certified),'[]')
    from app_public.group_metric_board_entries e join app_public.group_exercises ge on ge.id=e.group_exercise_id where e.group_id=$1),
  (select coalesce(jsonb_agg(jsonb_build_array(e.kind,e.member_user_id,ge.name,e.set_id) order by ge.name nulls first,e.seq),'[]')
    from app_public.group_events e left join app_public.group_exercises ge on ge.id=e.group_exercise_id where e.group_id=$1)
)::text) as digest`;

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;
const TOKEN_KEY = /token/i;

/** Event ids replaced by `#event:<position>` everywhere, and every token-named key dropped. */
export const canonicalize = (value: unknown, eventIds: Readonly<Record<string, number>>): unknown => {
  if (typeof value === 'string') return value.replace(UUID, (id) => (id in eventIds ? `#event:${eventIds[id]}` : id));
  if (Array.isArray(value)) return value.map((item) => canonicalize(item, eventIds));
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value as Record<string, unknown>)
      .filter(([key]) => !TOKEN_KEY.test(key))
      .map(([key, item]) => [key, canonicalize(item, eventIds)]));
  }
  return value;
};

/** The first difference between the full rebuild's snapshot and the live one, by section, or null. */
export const snapshotDifference = (full: Snapshot, live: Snapshot): string | null => {
  for (const section of SECTIONS) {
    const found = jsonDifference(full[section], live[section], section);
    if (found) return found;
  }
  return null;
};

export type Divergence = {
  seed: number;
  steps: number;
  step: number;
  operation: string;
  publication: string;
  difference: string;
};

/** The failure report: where the live board left the full rebuild, and how to replay it. */
export const divergenceMessage = (divergence: Divergence): string => [
  `board diverged from the full rebuild at step ${divergence.step} of seed ${divergence.seed}`,
  `  operation:   ${divergence.operation}`,
  `  publication: ${divergence.publication}`,
  `  first difference (full rebuild ≠ live): ${divergence.difference}`,
  `  replay: GROUPS_PROPERTIES_SEED=${divergence.seed} GROUPS_PROPERTIES_STEPS=${divergence.steps} ./boga test groups-board-properties`,
].join('\n');
