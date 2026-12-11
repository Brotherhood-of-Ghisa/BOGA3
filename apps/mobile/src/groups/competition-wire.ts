import type { MeetStreamItemWire } from './meet-wire.ts';
import type { CoWMetric } from './cow-scoring.ts';
import type { LoadInputMode } from '../exercise-core/index.ts';
import type { CompetitionMetric, CompetitionValue } from './competition-contract.ts';
import type { IncognitoBlock } from './incognito.ts';
import type { GroupMemberRef } from './types.ts';
import type { AddedOneRepMaxDisplay, NormalizedSetMetrics } from './competition-set-display.ts';

export type CompetitionRulesWire = {
  bodyweight_calculations_enabled: boolean;
  bodyweight_contribution: number;
  load_input_mode: LoadInputMode;
  default_metric: CompetitionMetric;
  rules_revision: number;
};
/** Explicitly scoped to one authorized group; this shape has no private audit. */
export type CompetitionPerformanceWire = {
  session_id: string;
  session_exercise_id: string;
  exercise_definition_id: string;
  set_id: string;
  reps: number | null;
  recording_mode?: 'hold';
  duration_sec?: number;
  performance_status: null;
  source_load_input_mode: LoadInputMode;
  achieved_at_ms: number;
  exercise_order_index: number;
  set_order_index: number;
} & ({ visibility: 'normalized'; normalized_metrics?: NormalizedSetMetrics | null } | { visibility: 'ordinary'; weight_value: string });

/** Current projection state; original observed values remain server-only audit. */
export type CompetitionCertificationWire = {
  certification_id: string;
  metric: CompetitionMetric;
  certified_by: GroupMemberRef | null;
  certified_at_ms: number;
  observed_rules_revision: number;
  ended_at_ms: number | null;
  end_reason: 'withdrawn' | 'cancelled' | 'voided' | null;
};
export type CompetitionBoardRowWire = CompetitionValue & AddedOneRepMaxDisplay & {
  rank: number;
  member: GroupMemberRef;
  former: boolean;
  performance: CompetitionPerformanceWire;
  /** Random server-issued write capability; NEVER a private dependency digest. */
  write_token: string;
  certification: CompetitionCertificationWire | null;
};
export type CompetitionBoardWire = {
  contract_version: 4;
  group_exercise_id: string;
  rules: CompetitionRulesWire;
  metric: CompetitionMetric;
  certified: boolean;
  state: 'ready' | 'rebuilding' | 'archived';
  entries: CompetitionBoardRowWire[];
  entry_count: number;
  me: CompetitionBoardRowWire | null;
  next_cursor: string | null;
};

export type CompetitionExerciseWire = {
  group_exercise_id: string; name: string; source_exercise_id: string | null;
  archived_at_ms: number | null; rules: CompetitionRulesWire;
  published_revision: number | null; rebuilding: boolean;
};
export type CompetitionExerciseListWire = { contract_version: 4; exercises: CompetitionExerciseWire[] };
export type CompetitionExerciseWriteWire = { contract_version: 4; exercise: CompetitionExerciseWire };
export type CompetitionCertificationResultWire = {
  contract_version: 4; certification: CompetitionCertificationWire;
};
export type CompetitionCertifyResultWire = CompetitionCertificationResultWire & { created: boolean };
export type CompetitionPodiumsWire = {
  contract_version: 4; certified: boolean;
  podiums: { exercise: CompetitionExerciseWire; board: CompetitionBoardWire }[];
};
/** Historical metric labels never migrate into the current metric domain. */
export type CompetitionHistoricalMetric = 'weight' | 'volume' | 'e1rm' | 'seconds' | 'bodyweight_reps' | 'relative_strength' | 'absolute_strength';
export type CompetitionRevisionWire = {
  rules_revision: number; representation_version: 3 | 4;
  rules: Omit<CompetitionRulesWire, 'rules_revision' | 'default_metric'> & { default_metric: CompetitionHistoricalMetric };
  reason: 'initial' | 'activation' | 'rules_change'; legacy: boolean;
  published_at_ms: number | null; retired_at_ms: number | null;
};
export type CompetitionHistoryValueWire = AddedOneRepMaxDisplay & {
  role: 'record' | 'leader' | 'previous' | 'before' | 'after';
  metric: CompetitionHistoricalMetric; unit: string;
  value: number | null; unavailable: boolean; member: GroupMemberRef | null;
};
export type CompetitionRecordContextWire = {
  exercise: CompetitionExerciseWire; former: boolean;
  metrics: { metric: CompetitionMetric; write_token: string; eligible: boolean; certification: CompetitionCertificationWire | null }[];
};
export type CompetitionEventWire = {
  event_id: string; sequence: number;
  kind: 'record' | 'record_voided' | 'lead_change' | 'link' | 'unlink' | 'rules_change';
  group: { group_id: string; name: string }; group_exercise: { group_exercise_id: string; name: string };
  rules_revision: number; representation_version: 1 | 3 | 4; visibility: 'normalized' | 'ordinary'; sort_at_ms: number;
  member: GroupMemberRef | null; metric: CompetitionHistoricalMetric | null;
  certified: boolean | null; reason: string | null; related_event_id: string | null;
  session_id: string | null; set_id: string | null; reps: number | null;
  provisional: boolean; voided: boolean; values: CompetitionHistoryValueWire[];
  record_context: CompetitionRecordContextWire | null;
};
export type CompetitionHistoryWire = {
  contract_version: 4; exercise: CompetitionExerciseWire; revision: CompetitionRevisionWire;
  metric: CompetitionHistoricalMetric; certified: boolean; events: CompetitionEventWire[]; next_cursor: string | null;
};
export type CompetitionRevisionsWire = { contract_version: 4; exercise: CompetitionExerciseWire; revisions: CompetitionRevisionWire[] };
export type CompetitionSessionSetWire = {
  recording_mode?: 'reps' | 'hold'; duration_sec?: number | null; performed?: boolean;
  set_id: string; order_index: number; reps_value: string; set_type: string | null;
  performance_status: string | null;
};
export type CompetitionSessionExerciseWire = {
  session_exercise_id: string; exercise_definition_id: string | null; load_input_mode: LoadInputMode | null;
  name: string; machine_name: string | null; order_index: number;
} & ({ visibility: 'normalized'; sets: (CompetitionSessionSetWire & { normalized_metrics?: NormalizedSetMetrics | null })[] }
  | { visibility: 'ordinary'; sets: (CompetitionSessionSetWire & { weight_value: string })[] });
export type CompetitionSessionWire = {
  member: GroupMemberRef; session_id: string; gym_name: string | null; status: 'draft' | 'active' | 'completed';
  started_at_ms: number; completed_at_ms: number | null; duration_sec: number | null;
  exercises: (CompetitionSessionExerciseWire | IncognitoBlock)[];
};
export type CompetitionSessionDetailWire = { contract_version: 4; group_id: string; session: CompetitionSessionWire };
/** One #1 board a session's record took, and that All board's current leader (null when the record's revision or metric has no current board). */
export type CompetitionSessionRecordBoardWire = { metric: CompetitionHistoricalMetric; leader: GroupMemberRef | null; leads: boolean };
/** A record event whose `record` values are the #1 boards only, one `boards` entry each. */
export type CompetitionSessionRecordWire = { event: CompetitionEventWire; boards: CompetitionSessionRecordBoardWire[] };
export type CompetitionSessionRecordsWire = {
  contract_version: 4; group_id: string; member_user_id: string; session_id: string; records: CompetitionSessionRecordWire[];
};
/** A stream record's set as performed, and the group's previous #1 on each board it took (1RM first). */
export type CompetitionStreamRecordWire = {
  performance: CompetitionPerformanceWire | null;
  previous: { value: CompetitionHistoryValueWire; performance: CompetitionPerformanceWire | null }[];
  /** The boards this set took #1 on: its group records. Its other boards are the member's own new bests (PRs). */
  group_record_metrics: CompetitionHistoricalMetric[];
};
/**
 * One records-log entry. `record`: a new personal best on the board's metric,
 * with its stream record and the member's previous best (null for a first
 * entry). `lead_change`: a new #1 (Certified), or one a link, unlink or
 * correction made (All). `rules_change`: a divider.
 */
export type CompetitionRecordsHistoryItemWire = {
  event: CompetitionEventWire;
  record: CompetitionStreamRecordWire | null;
  previous_best: CompetitionHistoryValueWire | null;
};
/** A board's records log across every rules revision, newest first. */
export type CompetitionRecordsHistoryWire = {
  contract_version: 4; exercise: CompetitionExerciseWire; metric: CompetitionMetric; certified: boolean;
  items: CompetitionRecordsHistoryItemWire[]; next_cursor: string | null;
};
/** The record a `record_voided` event withdrew, as the stream showed it; null when the record is gone. */
export type CompetitionStreamWithdrawnWire = { event: CompetitionEventWire; record: CompetitionStreamRecordWire };
export type GroupSharedExerciseDetailsWire = {
  group_exercise_id: string | null;
  group_exercise_name: string | null;
  name: string;
  load_input_mode: LoadInputMode;
  bodyweight_contribution: number;
  mappings: {
    muscle_group_id: string;
    weight: number;
    role?: 'primary' | 'secondary' | 'stabilizer' | null;
  }[];
  created_at_ms: number;
  recording_mode?: 'reps' | 'hold' | null;
};
export type GroupSharedExerciseItemWire = {
  id: string;
  group_id: string;
  shared_by: GroupMemberRef;
  exercise: GroupSharedExerciseDetailsWire;
};
export type CompetitionStreamSharedExerciseWire = {
  kind: 'shared_exercise';
  key: string;
  sort_at_ms: number;
  id: string;
  group_id: string;
  shared_by: GroupMemberRef;
  exercise: GroupSharedExerciseDetailsWire;
};
export type GroupSharedExercisesListWire = {
  contract_version: 4;
  group_id: string;
  shared_exercises: GroupSharedExerciseItemWire[];
};
export type GroupSharedLibraryItem = GroupSharedExerciseItemWire & {
  deleted_at_ms: number | null;
  recording_mode: 'reps' | 'hold' | null;
};
export type GroupSharedLibraryWire = Omit<GroupSharedExercisesListWire, 'shared_exercises'> & {
  shared_exercises: GroupSharedLibraryItem[];
};
export type GroupSharedExerciseWriteWire = {
  contract_version: 4;
  group_id: string;
  shared_exercise: GroupSharedExerciseItemWire;
};
export type GroupSharedExerciseDeleteWire = {
  contract_version: 4;
  group_id: string;
  shared_exercise_id: string;
  deleted: boolean;
};
export type CompetitionStreamItemWire =
  | { kind: 'competition'; key: string; sort_at_ms: number; event: CompetitionEventWire;
      /** Record events only (group_competition_stream_v4 onwards). */
      record?: CompetitionStreamRecordWire;
      /** `record_voided` events only (group_competition_stream_v5). */
      withdrawn?: CompetitionStreamWithdrawnWire | null }
  | { kind: 'session'; key: string; sort_at_ms: number; groups: { group_id: string; name: string }[]; session: CompetitionSessionWire }
  | { kind: 'membership'; key: string; sort_at_ms: number; event: 'joined' | 'left' | 'removed';
      group: { group_id: string; name: string }; member: GroupMemberRef }
  | CompetitionStreamSharedExerciseWire
  | CoWStreamItemWire
  | MeetStreamItemWire;
export type CompetitionStreamWire = { contract_version: 4; items: CompetitionStreamItemWire[]; next_cursor: string | null; has_more: boolean };
/** At a glance: every current member's working sets and group records per requested window, in request order. */
export type CompetitionPeriodTotalsWire = {
  contract_version: 4; group_id: string;
  periods: { start_ms: number; end_ms: number; members: { member: GroupMemberRef; working_sets: number; group_records: number }[] }[];
};
export type CompetitionWeekSummaryWire = {
  contract_version: 4; group_id: string;
  members: { rank: number; member: GroupMemberRef; working_sets: number; group_records: number }[];
  training_now: { member: GroupMemberRef; session_id: string; started_at_ms: number; gym_name: string | null;
    working_sets: number; exercise_count: number }[];
  latest_completed: null | { member: GroupMemberRef; session_id: string; started_at_ms: number; completed_at_ms: number | null;
    duration_sec: number | null; gym_name: string | null; working_sets: number; exercise_count: number; group_records: CompetitionEventWire[] };
};

export type CoWCalendarWire = { time_zone: string | null; revision: number; next_week_start: string | null };
export type CoWDefinitionWire = {
  cow_id: string; group_id: string; group_exercise_id: string;
  week_start: string; time_zone: string; starts_at_us: number; ends_at_us: number;
  metrics: CoWMetric[]; revision: number;
  state: 'scheduled' | 'active' | 'finalizing' | 'final' | 'unavailable' | 'cancelled';
};
export type CoWWriteWire = { cow: CoWDefinitionWire };
export type CoWListWire = { cows: CoWDefinitionWire[]; next_cursor: string | null };

export type CoWRowWire = AddedOneRepMaxDisplay & { rank: number | null; member: GroupMemberRef; former: boolean;
  value: number | null; state: 'ranked' | 'unranked' | 'unavailable' };
export type CoWRankingWire = { metric: CoWMetric; unit: CompetitionValue['unit'] | 'percent' | null;
  entries: CoWRowWire[]; entry_count: number; next_cursor: string | null };
export type CoWResultWire = { cow: CoWDefinitionWire; exercise: CompetitionExerciseWire | null;
  bodyweight_calculations_enabled: boolean; state: 'pending' | 'ready' | 'unavailable';
  normalized: boolean | null; publication_id: string | null; rankings: CoWRankingWire[] };
export type CoWSummaryWire = { group_id: string; week_start: string | null; calendar_revision: number;
  observed_at_us: number; valid_until_us: number; selection: 'current' | 'previous_final' | 'previous' | 'none'; result: CoWResultWire | null };


export type CoWStreamDefinitionWire = Omit<CoWDefinitionWire, 'state'> & { exercise_name: string };
export type CoWStreamEvent = 'scheduled' | 'updated' | 'cancelled' | 'started' | 'ended' | 'results' | 'unavailable';
export type CoWStreamItemWire = {
  kind: 'cow'; key: string; sort_at_ms: number; event: CoWStreamEvent;
  definition: CoWStreamDefinitionWire; previous: CoWStreamDefinitionWire | null;
  actor: GroupMemberRef | null; result: CoWResultWire | null;
};
