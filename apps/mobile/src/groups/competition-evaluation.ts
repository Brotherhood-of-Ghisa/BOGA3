// Service-only adapter. SQL owns source/pin checks and atomic publication;
// public readers must construct allowlisted protocol-4 projections separately.
import { isWorkingSetType } from '../exercise-calculations/set-semantics.ts';
import type { LoadInputMode } from '../exercise-core/index.ts';
import { isCompetitionValue, isNormalizedCompetition, validateCompetitionRules, type CompetitionMetric,
  type CompetitionValue } from './competition-contract.ts';
import { projectCompetitionPerformance, scoreCompetitionPerformance } from './competition-score.ts';
import type { CompetitionRulesWire } from './competition-wire.ts';
import { GROUP_EVAL_RULES_VERSION } from './set-facts.ts';

/** The performed set an evaluated score came from; private calculation context never is. */
export type CompetitionPerformanceSnapshot = {
  session_id: string;
  session_exercise_id: string;
  exercise_definition_id: string;
  set_id: string;
  weight_value: string;
  reps_value: string;
  reps: number | null;
  recording_mode?: 'reps' | 'hold';
  duration_sec?: number | null;
  performance_status: string | null;
  source_load_input_mode: LoadInputMode;
  achieved_at_ms: number;
  exercise_order_index: number;
  set_order_index: number;
};
/** Service-only graph row. Private reading fields are consumed here and never
 * copied into the public performance snapshot or persisted group payloads. */
export type CompetitionSourceSet = Omit<CompetitionPerformanceSnapshot, 'reps' | 'recording_mode' | 'duration_sec'> & {
  recording_mode?: 'reps' | 'hold';
  duration_sec?: number | null;
  member_user_id: string;
  body_weight_kg: number | null;
  body_weight_source: string | null;
  body_weight_measurement_id: string | null;
  body_weight_measured_at_ms: number | null;
  /** The synced effort label (for example `warm_up`, `rir_<n>`, `technique` or null), as stored. */
  set_type: string | null;
  live: boolean;
  /** SQL-owned live membership, shared-session and current-link eligibility.
   * An unlinked source is in the graph only while the comparison still reaches
   * it (linked at the last apply, or holding a certification, record, entry or
   * counting score), for record/certification validation. */
  counting: boolean;
  set_created_at_ms: number;
  /** SQL-only witness pins. Never copied to scores or public snapshots. */
  observed_set_pin?: string;
  reading_pin?: string | null;
  // A scoring fingerprint includes the dependencies of its metric.
  fingerprints: Partial<Record<CompetitionMetric, string>>;
};
export type CompetitionEvaluationGraph = {
  contract_version: 4;
  group_id: string;
  group_exercise_id: string;
  name: string;
  rules: CompetitionRulesWire;
  source_token: string;
  sets: CompetitionSourceSet[];
  /** Previous ordinary winners, fenced by the source token; baseline-only. */
  ordinary_baselines?: {
    member_user_id: string;
    set_id: string;
    fingerprint: string;
    metric: CompetitionMetric;
    performance: CompetitionPerformanceSnapshot;
  }[];
};
export type EvaluatedCompetitionSet = CompetitionValue & {
  member_user_id: string;
  set_id: string;
  session_id: string;
  session_exercise_id: string;
  exercise_definition_id: string;
  achieved_at_ms: number;
  exercise_order_index: number;
  set_order_index: number;
  set_created_at_ms: number;
  fingerprint: string;
  counting: boolean;
  /** The app's working-set rule over the set's effort. A score that is not
   * working keeps its row (stored records are checked against it) but never
   * counts on a board, so it can never become a record. */
  working: boolean;
  performance: CompetitionPerformanceSnapshot;
};
export type CompetitionEvaluation = {
  contract_version: 4;
  group_id: string;
  group_exercise_id: string;
  rules_revision: number;
  scorer_version: number;
  source_token: string;
  scores: EvaluatedCompetitionSet[];
  /** Exceptional working-set projections for aggregators. Null means arithmetic overflow. */
  score_exceptions: { member_user_id: string; set_id: string; metric: 'e1rm' | 'volume'; value: number | null }[];
  baseline_scores: (CompetitionValue & { member_user_id: string; set_id: string; fingerprint: string })[];
};

function privateContext(row: CompetitionSourceSet, normalized: boolean) {
  if (!normalized) return { bodyWeightKg: null, bodyWeightSource: null,
    bodyWeightMeasurementId: null, bodyWeightMeasuredAt: null };
  return { bodyWeightKg: row.body_weight_kg,
    bodyWeightSource: row.body_weight_source === 'reading' ? 'reading' as const : null,
    bodyWeightMeasurementId: row.body_weight_measurement_id,
    bodyWeightMeasuredAt: row.body_weight_measured_at_ms === null ? null : new Date(row.body_weight_measured_at_ms) };
}

function performanceSnapshot(row: CompetitionSourceSet): CompetitionPerformanceSnapshot {
  return { session_id: row.session_id, session_exercise_id: row.session_exercise_id,
    exercise_definition_id: row.exercise_definition_id, set_id: row.set_id,
    weight_value: row.weight_value, reps_value: row.reps_value, reps: row.recording_mode === 'hold' ? null : Number(row.reps_value),
    ...(row.recording_mode === 'hold' ? { recording_mode: 'hold' as const, duration_sec: row.duration_sec! } : {}),
    performance_status: row.performance_status, source_load_input_mode: row.source_load_input_mode,
    achieved_at_ms: row.achieved_at_ms, exercise_order_index: row.exercise_order_index, set_order_index: row.set_order_index };
}

function scoreExceptions(row: CompetitionSourceSet, projection: ReturnType<typeof projectCompetitionPerformance>,
  working: boolean): CompetitionEvaluation['score_exceptions'] {
  if (!row.counting || !working) return [];
  const exceptions: CompetitionEvaluation['score_exceptions'] = [];
  for (const { metric, value } of projection.values) {
    if (metric === 'seconds' || (Number.isFinite(value) && (!projection.kernelOverflow || value <= 0))) continue;
    exceptions.push({ member_user_id: row.member_user_id, set_id: row.set_id, metric,
      value: Number.isFinite(value) ? value : null });
  }
  return exceptions;
}

export function evaluateCompetitionGraph(graph: CompetitionEvaluationGraph): CompetitionEvaluation {
  const wire = graph.rules;
  const checked = validateCompetitionRules({ name: graph.name, loadInputMode: wire.load_input_mode,
    bodyweightCalculationsEnabled: wire.bodyweight_calculations_enabled,
    bodyweightContribution: wire.bodyweight_contribution, defaultMetric: wire.default_metric });
  if (graph.contract_version !== 4 || !checked.ok || !Number.isSafeInteger(wire.rules_revision) ||
    wire.rules_revision < 1 || !graph.source_token) throw new Error('Invalid competition evaluation rules snapshot');
  const keys = new Set<string>();
  const scores: EvaluatedCompetitionSet[] = [];
  const score_exceptions: CompetitionEvaluation['score_exceptions'] = [];
  const normalized = isNormalizedCompetition(checked.value);
  for (const row of graph.sets) {
    if (typeof row.live !== 'boolean' || typeof row.counting !== 'boolean') throw new Error('Missing competition source eligibility');
    if (row.set_type !== null && typeof row.set_type !== 'string') throw new Error('Missing competition source set type');
    const key = JSON.stringify([row.member_user_id, row.set_id]);
    if (keys.has(key)) throw new Error('Duplicate competition evaluation source set');
    keys.add(key);
    const projection = projectCompetitionPerformance({ recordingMode: row.recording_mode, durationSec: row.duration_sec,
      weightValue: row.weight_value, repsValue: row.reps_value,
      performanceStatus: row.performance_status, live: row.live, source: { loadInputMode: row.source_load_input_mode },
      ...privateContext(row, checked.value.defaultMetric !== 'seconds' && row.recording_mode !== 'hold' &&
        row.duration_sec == null && normalized) }, checked.value);
    const working = isWorkingSetType(row.set_type);
    const values = projection.kernelOverflow ? [] : projection.values.filter(value => isCompetitionValue(value, normalized));
    score_exceptions.push(...scoreExceptions(row, projection, working));
    for (const value of values) {
      const fingerprint = row.fingerprints[value.metric];
      if (!fingerprint) throw new Error('Missing dependency fingerprint for an eligible competition score');
      scores.push({ ...value, member_user_id: row.member_user_id, set_id: row.set_id,
        session_id: row.session_id, session_exercise_id: row.session_exercise_id,
        exercise_definition_id: row.exercise_definition_id, achieved_at_ms: row.achieved_at_ms,
        exercise_order_index: row.exercise_order_index, set_order_index: row.set_order_index,
        set_created_at_ms: row.set_created_at_ms, fingerprint, counting: row.counting,
        working, performance: performanceSnapshot(row) });
    }
  }
  const baseline_scores = isNormalizedCompetition(checked.value) ? [] : (graph.ordinary_baselines ?? []).flatMap(previous => {
    const row = previous.performance;
    const mode = graph.sets.find(current => current.member_user_id === previous.member_user_id &&
      current.exercise_definition_id === row.exercise_definition_id)?.source_load_input_mode ?? row.source_load_input_mode;
    return scoreCompetitionPerformance({ live: true, performanceStatus: row.performance_status,
      recordingMode: row.recording_mode, durationSec: row.duration_sec,
      weightValue: row.weight_value, repsValue: row.reps_value, source: { loadInputMode: mode },
      bodyWeightKg: null, bodyWeightSource: null, bodyWeightMeasurementId: null, bodyWeightMeasuredAt: null,
    }, checked.value).filter(value => value.metric === previous.metric)
      .map(value => ({ ...value, member_user_id: previous.member_user_id, set_id: previous.set_id, fingerprint: previous.fingerprint }));
  });
  return { contract_version: 4, group_id: graph.group_id, group_exercise_id: graph.group_exercise_id,
    rules_revision: wire.rules_revision, scorer_version: GROUP_EVAL_RULES_VERSION,
    source_token: graph.source_token, scores, score_exceptions, baseline_scores };
}
