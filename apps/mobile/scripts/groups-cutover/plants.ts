// Planted differences for the cutover compare's self-test: one stored entry,
// score or event altered, so the compare must name it and leave it as planted.
// Each plant picks one row of a group exercise, alters it, and can put it back.

import type { Section } from './compare.ts';

export type Exec = <T = Record<string, unknown>>(sql: string, params?: unknown[]) => Promise<T[]>;

export type Plant = {
  /** Where the compare must report the planted difference. */
  section: Section;
  /** Alters one row of the group exercise ($1); returns what `undo` needs, or null when no row qualified. */
  apply: (exec: Exec, exerciseId: string) => Promise<Record<string, unknown> | null>;
  undo: (exec: Exec, planted: Record<string, unknown>) => Promise<void>;
  /** Whether the row is still as planted: the compare changed nothing. */
  stillPlanted: (exec: Exec, planted: Record<string, unknown>) => Promise<boolean>;
  /** A piece of the row's report line: the row the compare must name. */
  names: (planted: Record<string, unknown>) => string[];
};

/** The row's member is in the group now: only live members' rows are rebuilt (a departed member's are frozen history). */
const ACTIVE_MEMBER = (alias: string): string => `exists(select 1 from app_public.group_memberships m
  where m.group_id=ge.group_id and m.user_id=${alias}.member_user_id and m.ended_at is null)`;

export const PLANTS: Record<'entry' | 'score' | 'event', Plant> = {
  // A board value the scores do not give.
  entry: {
    section: 'entries',
    apply: async (exec, exerciseId) => {
      const [row] = await exec(`update app_public.group_metric_board_entries e set value=e.value+1
        where (e.group_exercise_id,e.rules_revision,e.member_user_id,e.metric,e.certified)=(
          select x.group_exercise_id,x.rules_revision,x.member_user_id,x.metric,x.certified
            from app_public.group_metric_board_entries x
            join app_public.group_exercises ge on ge.id=x.group_exercise_id and ge.rules_revision=x.rules_revision
            where x.group_exercise_id=$1 and ${ACTIVE_MEMBER('x')}
            order by x.member_user_id,x.metric,x.certified limit 1)
        returning e.group_exercise_id,e.rules_revision,e.member_user_id,e.metric,e.certified,e.value-1 as original`, [exerciseId]);
      return row ?? null;
    },
    undo: async (exec, p) => {
      await exec(`update app_public.group_metric_board_entries set value=$6
        where group_exercise_id=$1 and rules_revision=$2 and member_user_id=$3 and metric=$4 and certified=$5`,
      [p.group_exercise_id, p.rules_revision, p.member_user_id, p.metric, p.certified, p.original]);
    },
    stillPlanted: async (exec, p) => {
      const [row] = await exec<{ ok: boolean }>(`select value=$6::numeric+1 as ok
        from app_public.group_metric_board_entries
        where group_exercise_id=$1 and rules_revision=$2 and member_user_id=$3 and metric=$4 and certified=$5`,
      [p.group_exercise_id, p.rules_revision, p.member_user_id, p.metric, p.certified, p.original]);
      return row?.ok === true;
    },
    names: (p) => [`member_user_id=${String(p.member_user_id)}`, `metric=${String(p.metric)}`, 'value'],
  },
  // A set score the evaluation does not give.
  score: {
    section: 'scores',
    apply: async (exec, exerciseId) => {
      const [row] = await exec(`update app_public.group_metric_set_scores s set value=s.value+1
        where (s.group_exercise_id,s.rules_revision,s.member_user_id,s.set_id,s.metric)=(
          select x.group_exercise_id,x.rules_revision,x.member_user_id,x.set_id,x.metric
            from app_public.group_metric_set_scores x
            join app_public.group_exercises ge on ge.id=x.group_exercise_id and ge.rules_revision=x.rules_revision
            where x.group_exercise_id=$1 and ${ACTIVE_MEMBER('x')}
            order by x.member_user_id,x.set_id,x.metric limit 1)
        returning s.group_exercise_id,s.rules_revision,s.member_user_id,s.set_id,s.metric,s.value-1 as original`, [exerciseId]);
      return row ?? null;
    },
    undo: async (exec, p) => {
      await exec(`update app_public.group_metric_set_scores set value=value-1
        where group_exercise_id=$1 and rules_revision=$2 and member_user_id=$3 and set_id=$4 and metric=$5`,
      [p.group_exercise_id, p.rules_revision, p.member_user_id, p.set_id, p.metric]);
    },
    stillPlanted: async (exec, p) => {
      const [row] = await exec<{ ok: boolean }>(`select value=$6::numeric+1 as ok from app_public.group_metric_set_scores
        where group_exercise_id=$1 and rules_revision=$2 and member_user_id=$3 and set_id=$4 and metric=$5`,
      [p.group_exercise_id, p.rules_revision, p.member_user_id, p.set_id, p.metric, p.original]);
      return row?.ok === true;
    },
    names: (p) => [`set_id=${String(p.set_id)}`, `member_user_id=${String(p.member_user_id)}`, 'value'],
  },
  // A record event whose rescore baseline (the value its set held when last settled) is wrong. A rebuild
  // settles every record's baseline from the stored scores; the rest of an event is history it cannot derive.
  event: {
    section: 'events',
    apply: async (exec, exerciseId) => {
      const [row] = await exec(`with picked as (select x.id, k.metric, x.rule_rescore_baseline->k.metric->>'value' as original
          from app_public.group_events x
          join app_public.group_exercises ge on ge.id=x.group_exercise_id and ge.rules_revision=x.rules_revision
          cross join lateral jsonb_object_keys(x.rule_rescore_baseline) as k(metric)
          where x.group_exercise_id=$1 and x.kind='record' and x.rule_rescore_baseline is not null and ${ACTIVE_MEMBER('x')}
            and not exists(select 1 from app_public.group_events v where v.kind='record_voided' and v.related_event_id=x.id)
          order by x.seq desc, k.metric limit 1)
        update app_public.group_events e set rule_rescore_baseline=jsonb_set(e.rule_rescore_baseline,array[picked.metric,'value'],'999')
          from picked where e.id=picked.id
          returning e.id, e.kind, picked.metric, picked.original`, [exerciseId]);
      return row ?? null;
    },
    undo: async (exec, p) => {
      await exec(`update app_public.group_events set rule_rescore_baseline=jsonb_set(rule_rescore_baseline,array[$2::text,'value'],to_jsonb($3::numeric))
        where id=$1`, [p.id, p.metric, p.original]);
    },
    stillPlanted: async (exec, p) => {
      const [row] = await exec<{ ok: boolean }>(`select rule_rescore_baseline->$2::text->>'value'='999' as ok from app_public.group_events where id=$1`, [p.id, p.metric]);
      return row?.ok === true;
    },
    names: (p) => [String(p.kind), 'rule_rescore_baseline'],
  },
};
