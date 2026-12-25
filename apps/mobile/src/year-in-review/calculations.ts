import {
  addFiniteVolume,
  calculateAnalyticsSetMetrics,
  personalLoadContext,
} from '@/src/exercise-calculations/analytics';
import type { RecordKind } from '@/src/exercise-calculations/records';
import { isVolumeSet, isWorkingSet } from '@/src/exercise-calculations/set-semantics';
import {
  accumulateContributionVolume,
  applyMuscleReport,
  collectMuscleSetContributions,
  countMuscleAnalyticsWorkingSets,
  countMuscleSet,
  countedMuscleAnalyticsSessionIds,
  createMuscleSetCounter,
} from '@/src/data/muscle-analytics';
import type { StatsAggregationInput } from '@/src/data/stats';
import type { SpriteAnimation } from '@/src/sprites/animations';
import { localWeekWindow } from '@/src/utils/local-calendar';

export type YearInReviewRecordFact = {
  sessionId: string;
  exerciseDefinitionId: string;
  exerciseName: string;
  achievedAt: Date;
  kind: RecordKind;
  value: number;
  reps: number | null;
};

export type YearInReviewTotals = {
  sessionCount: number;
  workingSetCount: number;
  totalVolume: number | null;
  totalDurationSec: number;
  prCount: number;
  uniqueExerciseCount: number;
};

export type YearInReviewPreviousYear = {
  year: number;
  sessionCount: number;
  workingSetCount: number;
  totalVolume: number | null;
};

export type YearInReviewConsistency = {
  activeWeeks: number;
  longestWeeklyStreak: number;
  /** 0 = Jan .. 11 = Dec */
  busiestMonth: { monthIndex: number; sessionCount: number } | null;
  /** 0 = Mon .. 6 = Sun */
  favouriteWeekday: { weekdayIndex: number; sessionCount: number } | null;
  /** 12 local calendar months (Jan..Dec) of counted sessions. */
  monthlySessions: readonly number[];
};

export type YearInReviewTopExercise = {
  exerciseDefinitionId: string;
  name: string;
  sessionCount: number;
  workingSetCount: number;
  totalVolume: number | null;
  animation: SpriteAnimation | null;
};

export type YearInReviewTopMuscle = {
  muscleGroupId: string;
  displayName: string;
  workingSetCount: number;
  totalVolume: number | null;
};

export type YearInReviewRecords = {
  totalCount: number;
  e1rmCount: number;
  weightCount: number;
  volumeCount: number;
  highlights: readonly YearInReviewRecordFact[];
};

export type YearInReviewSummary =
  | {
      status: 'empty';
      reviewYear: number;
      isPartial: boolean;
    }
  | {
      status: 'ready';
      reviewYear: number;
      isPartial: boolean;
      totals: YearInReviewTotals;
      previousYear: YearInReviewPreviousYear | null;
      consistency: YearInReviewConsistency;
      topExercises: readonly YearInReviewTopExercise[];
      topMuscles: readonly YearInReviewTopMuscle[];
      records: YearInReviewRecords;
    };

export type DeriveYearInReviewInput = {
  reviewYear: number;
  isPartial: boolean;
  current: StatsAggregationInput;
  previous: StatsAggregationInput | null;
  durationsBySessionId: ReadonlyMap<string, number | null>;
  recordFacts: readonly YearInReviewRecordFact[];
  exerciseAnimationsById?: ReadonlyMap<string, SpriteAnimation | null>;
};

const TOP_EXERCISES_LIMIT = 5;
const TOP_MUSCLES_LIMIT = 5;
const PR_HIGHLIGHTS_LIMIT = 5;
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

const MONDAY_INDEX = (date: Date): number => (date.getDay() + 6) % 7;

type ExerciseBucket = {
  exerciseDefinitionId: string;
  name: string;
  sessionIds: Set<string>;
  workingSetCount: number;
  totalVolume: number | null;
  hasRepetitionSets: boolean;
};

type VolumeAndExercises = {
  totalVolume: number | null;
  topExercises: YearInReviewTopExercise[];
  uniqueExerciseCount: number;
};

const getOrCreateExerciseBucket = (
  buckets: Map<string, ExerciseBucket>,
  exerciseDefinitionId: string,
  name: string,
): ExerciseBucket => {
  const existing = buckets.get(exerciseDefinitionId);
  if (existing) return existing;
  const created: ExerciseBucket = {
    exerciseDefinitionId,
    name,
    sessionIds: new Set<string>(),
    workingSetCount: 0,
    totalVolume: 0,
    hasRepetitionSets: false,
  };
  buckets.set(exerciseDefinitionId, created);
  return created;
};

const summarizeVolumeAndExercises = (
  input: StatsAggregationInput,
  animations: ReadonlyMap<string, SpriteAnimation | null>,
): VolumeAndExercises => {
  const sessionById = new Map(input.sessions.map((s) => [s.id, s]));
  const definitionById = new Map((input.exerciseDefinitions ?? []).map((d) => [d.id, d]));
  const exerciseById = new Map(input.sessionExercises.map((e) => [e.id, e]));
  const buckets = new Map<string, ExerciseBucket>();
  let totalVolume: number | null = 0;
  let hasAnyRepetitionSet = false;

  for (const set of input.exerciseSets) {
    const se = exerciseById.get(set.sessionExerciseId);
    const session = se ? sessionById.get(se.sessionId) : undefined;
    if (!se || !session) continue;
    const def = se.exerciseDefinitionId ? definitionById.get(se.exerciseDefinitionId) : undefined;
    const setInput = { ...set, weight: set.weightValue, reps: set.repsValue };
    const working = isWorkingSet(setInput, input.effortPolicy);
    const volumeIncluded = isVolumeSet(setInput, input.effortPolicy);
    if (!working && !volumeIncluded) continue;

    // Follow §4 Totals (`sumVolume`): skip uncalculable sets; only overflow yields null.
    let setVolume: number | null = null;
    if (volumeIncluded) {
      hasAnyRepetitionSet = true;
      const ctx = personalLoadContext(
        input.bodyweightCalculationsEnabled ?? false,
        def,
        session,
        input.effortPolicy,
      );
      setVolume = calculateAnalyticsSetMetrics({
        ...ctx,
        weightValue: set.weightValue,
        repsValue: set.repsValue,
        recordingMode: set.recordingMode,
        durationSec: set.durationSec,
        setType: set.setType,
        performanceStatus: set.performanceStatus,
      }).volumeKgReps;
      if (setVolume !== null) totalVolume = addFiniteVolume(totalVolume, setVolume);
    }

    if (!se.exerciseDefinitionId) continue;
    const bucket = getOrCreateExerciseBucket(
      buckets,
      se.exerciseDefinitionId,
      def?.name ?? se.exerciseName ?? 'Exercise',
    );
    if (working) {
      bucket.sessionIds.add(session.id);
      bucket.workingSetCount += 1;
    }
    if (volumeIncluded) {
      bucket.hasRepetitionSets = true;
      if (setVolume !== null) bucket.totalVolume = addFiniteVolume(bucket.totalVolume, setVolume);
    }
  }

  const ranked = [...buckets.values()]
    .filter((b) => b.sessionIds.size > 0)
    .map((b) => ({
      ...b,
      resolvedVolume: b.hasRepetitionSets ? b.totalVolume : null,
    }))
    .sort((a, b) =>
      b.sessionIds.size - a.sessionIds.size ||
      b.workingSetCount - a.workingSetCount ||
      (b.resolvedVolume ?? -1) - (a.resolvedVolume ?? -1) ||
      a.name.localeCompare(b.name),
    );

  return {
    totalVolume: hasAnyRepetitionSet ? totalVolume : null,
    uniqueExerciseCount: ranked.length,
    topExercises: ranked.slice(0, TOP_EXERCISES_LIMIT).map((b) => ({
      exerciseDefinitionId: b.exerciseDefinitionId,
      name: b.name,
      sessionCount: b.sessionIds.size,
      workingSetCount: b.workingSetCount,
      totalVolume: b.resolvedVolume,
      animation: animations.get(b.exerciseDefinitionId) ?? null,
    })),
  };
};

const summarizeTopMuscles = (input: StatsAggregationInput): YearInReviewTopMuscle[] => {
  const reported = input.muscleReport ? applyMuscleReport(input, input.muscleReport) : input;
  const contributions = collectMuscleSetContributions(reported);
  const nameById = new Map(reported.muscleGroups.map((m) => [m.id, m.displayName]));
  const counters = new Map<string, ReturnType<typeof createMuscleSetCounter>>();
  const volumes = new Map<string, { totalVolume: number | null; hasRepetitionSets: boolean }>();

  for (const contribution of contributions) {
    let counter = counters.get(contribution.muscleGroupId);
    if (!counter) {
      counter = createMuscleSetCounter();
      counters.set(contribution.muscleGroupId, counter);
      volumes.set(contribution.muscleGroupId, { totalVolume: 0, hasRepetitionSets: false });
    }
    countMuscleSet(counter, contribution);
    const volBucket = volumes.get(contribution.muscleGroupId);
    if (volBucket) {
      // Called unconditionally so hold-only muscles resolve to null (`—`), matching stats.ts.
      accumulateContributionVolume(volBucket, contribution);
    }
  }

  return [...counters.entries()]
    .map(([muscleGroupId, counter]) => ({
      muscleGroupId,
      displayName: nameById.get(muscleGroupId) ?? muscleGroupId,
      workingSetCount: counter.counts.weightedSetCount,
      totalVolume: volumes.get(muscleGroupId)?.totalVolume ?? null,
    }))
    .filter((m) => m.workingSetCount > 0)
    .sort((a, b) =>
      b.workingSetCount - a.workingSetCount ||
      (b.totalVolume ?? -1) - (a.totalVolume ?? -1) ||
      a.displayName.localeCompare(b.displayName),
    )
    .slice(0, TOP_MUSCLES_LIMIT);
};

const summarizeConsistency = (
  sessions: StatsAggregationInput['sessions'],
  countedIds: ReadonlySet<string>,
): YearInReviewConsistency => {
  const monthly = new Array<number>(12).fill(0);
  const weekdays = new Array<number>(7).fill(0);
  const weekKeys = new Set<number>();

  for (const session of sessions) {
    if (!countedIds.has(session.id)) continue;
    monthly[session.completedAt.getMonth()] += 1;
    weekdays[MONDAY_INDEX(session.completedAt)] += 1;
    const weekStart = localWeekWindow(session.completedAt).start;
    weekKeys.add(Date.UTC(weekStart.getFullYear(), weekStart.getMonth(), weekStart.getDate()));
  }

  const sortedWeeks = [...weekKeys].sort((a, b) => a - b);
  let longestWeeklyStreak = 0;
  let currentStreak = 0;
  for (let i = 0; i < sortedWeeks.length; i += 1) {
    if (i === 0 || sortedWeeks[i] - sortedWeeks[i - 1] === WEEK_MS) {
      currentStreak += 1;
    } else {
      currentStreak = 1;
    }
    if (currentStreak > longestWeeklyStreak) longestWeeklyStreak = currentStreak;
  }

  let busiestMonth: YearInReviewConsistency['busiestMonth'] = null;
  for (let m = 0; m < 12; m += 1) {
    if (monthly[m] > 0 && (!busiestMonth || monthly[m] > busiestMonth.sessionCount)) {
      busiestMonth = { monthIndex: m, sessionCount: monthly[m] };
    }
  }

  let favouriteWeekday: YearInReviewConsistency['favouriteWeekday'] = null;
  for (let d = 0; d < 7; d += 1) {
    if (weekdays[d] > 0 && (!favouriteWeekday || weekdays[d] > favouriteWeekday.sessionCount)) {
      favouriteWeekday = { weekdayIndex: d, sessionCount: weekdays[d] };
    }
  }

  return {
    activeWeeks: sortedWeeks.length,
    longestWeeklyStreak,
    busiestMonth,
    favouriteWeekday,
    monthlySessions: monthly,
  };
};

const RECORD_KIND_PRIORITY: Record<RecordKind, number> = {
  oneRepMax: 0,
  weight: 1,
  volume: 2,
};

const summarizeRecords = (facts: readonly YearInReviewRecordFact[]): YearInReviewRecords => {
  let e1rmCount = 0;
  let weightCount = 0;
  let volumeCount = 0;
  for (const fact of facts) {
    if (fact.kind === 'oneRepMax') e1rmCount += 1;
    else if (fact.kind === 'weight') weightCount += 1;
    else volumeCount += 1;
  }

  // Prefer one highlight per exercise (newest highest-priority record kind).
  const bestByExercise = new Map<string, YearInReviewRecordFact>();
  const ordered = [...facts].sort((a, b) =>
    RECORD_KIND_PRIORITY[a.kind] - RECORD_KIND_PRIORITY[b.kind] ||
    b.achievedAt.getTime() - a.achievedAt.getTime() ||
    b.value - a.value,
  );
  for (const fact of ordered) {
    if (!bestByExercise.has(fact.exerciseDefinitionId)) {
      bestByExercise.set(fact.exerciseDefinitionId, fact);
    }
  }

  const highlights = [...bestByExercise.values()]
    .sort((a, b) =>
      RECORD_KIND_PRIORITY[a.kind] - RECORD_KIND_PRIORITY[b.kind] ||
      b.achievedAt.getTime() - a.achievedAt.getTime(),
    )
    .slice(0, PR_HIGHLIGHTS_LIMIT);

  return {
    totalCount: facts.length,
    e1rmCount,
    weightCount,
    volumeCount,
    highlights,
  };
};

const summarizePreviousYear = (
  previous: StatsAggregationInput | null,
  previousYear: number,
): YearInReviewPreviousYear | null => {
  if (!previous) return null;
  const sessionCount = countedMuscleAnalyticsSessionIds(previous).size;
  if (sessionCount === 0) return null;
  const workingSetCount = countMuscleAnalyticsWorkingSets(previous);
  const { totalVolume } = summarizeVolumeAndExercises(previous, new Map());
  return { year: previousYear, sessionCount, workingSetCount, totalVolume };
};

/** Pure Year in Review derivation over completed sessions in `[start, end)`. */
export function deriveYearInReview({
  reviewYear,
  isPartial,
  current,
  previous,
  durationsBySessionId,
  recordFacts,
  exerciseAnimationsById = new Map(),
}: DeriveYearInReviewInput): YearInReviewSummary {
  const countedIds = countedMuscleAnalyticsSessionIds(current);
  if (countedIds.size === 0) {
    return { status: 'empty', reviewYear, isPartial };
  }

  const workingSetCount = countMuscleAnalyticsWorkingSets(current);
  const { totalVolume, topExercises, uniqueExerciseCount } = summarizeVolumeAndExercises(
    current,
    exerciseAnimationsById,
  );
  let totalDurationSec = 0;
  for (const sessionId of countedIds) {
    const duration = durationsBySessionId.get(sessionId);
    if (typeof duration === 'number' && Number.isFinite(duration) && duration > 0) {
      totalDurationSec += duration;
    }
  }

  const records = summarizeRecords(recordFacts);

  return {
    status: 'ready',
    reviewYear,
    isPartial,
    totals: {
      sessionCount: countedIds.size,
      workingSetCount,
      totalVolume,
      totalDurationSec,
      prCount: records.totalCount,
      uniqueExerciseCount,
    },
    previousYear: summarizePreviousYear(previous, reviewYear - 1),
    consistency: summarizeConsistency(current.sessions, countedIds),
    topExercises,
    topMuscles: summarizeTopMuscles(current),
    records,
  };
}
