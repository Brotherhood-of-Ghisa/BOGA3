import { and, eq, gte, inArray, isNotNull, isNull, lt } from 'drizzle-orm';

import { bootstrapLocalDataLayer } from '@/src/data/bootstrap';
import {
  loadFlaggedExerciseSessionFacts,
  type ExerciseSessionFactRow,
} from '@/src/data/exercise-session-facts';
import { countedMuscleAnalyticsSessionIds } from '@/src/data/muscle-analytics';
import { exerciseDefinitions, exerciseSets, sessions } from '@/src/data/schema';
import { createDrizzleStatsStore, type StatsAggregationInput, type StatsStore } from '@/src/data/stats';
import { parseSetReps } from '@/src/exercise-calculations/parse';
import { sessionRecordKinds, type RecordKind } from '@/src/exercise-calculations/records';
import { resolveAnimation, type SpriteAnimation } from '@/src/sprites/animations';
import { isInWindow, type LocalWindow } from '@/src/utils/local-calendar';

import {
  deriveYearInReview,
  type YearInReviewRecordFact,
  type YearInReviewSummary,
} from './calculations';
import { yearBounds } from './window';

const SQLITE_IN_CHUNK = 400;
const MIN_PREVIOUS_YEAR = 2000;

function queryInChunks<TId, TRow>(ids: readonly TId[], run: (chunk: TId[]) => TRow[]): TRow[] {
  const rows: TRow[] = [];
  for (let i = 0; i < ids.length; i += SQLITE_IN_CHUNK) {
    rows.push(...run(ids.slice(i, i + SQLITE_IN_CHUNK)));
  }
  return rows;
}

export type YearInReviewStore = {
  loadAggregationInput: StatsStore['loadAggregationInput'];
  loadSessionDurations(window: LocalWindow): Promise<Map<string, number | null>>;
  loadRecordFacts(window: LocalWindow): Promise<YearInReviewRecordFact[]>;
  loadExerciseAnimations(ids: readonly string[]): Promise<Map<string, SpriteAnimation | null>>;
  hasCountedSessions(window: LocalWindow): Promise<boolean>;
};

const factRecordKinds = (fact: ExerciseSessionFactRow): RecordKind[] =>
  sessionRecordKinds({
    oneRepMax: fact.ownPrE1rm,
    weight: fact.ownPrWeight,
    volume: fact.ownPrVolume,
  });

const recordValue = (fact: ExerciseSessionFactRow, kind: RecordKind): number => {
  if (kind === 'oneRepMax') return fact.bestE1rmKg ?? 0;
  if (kind === 'weight') return fact.topWeightKg ?? 0;
  return fact.volumeKg ?? 0;
};

const sliceAggregationWindow = (
  combined: StatsAggregationInput,
  window: LocalWindow,
): StatsAggregationInput => {
  const windowSessions = combined.sessions.filter((s) => isInWindow(s.completedAt, window));
  const sessionIds = new Set(windowSessions.map((s) => s.id));
  const windowExercises = combined.sessionExercises.filter((e) => sessionIds.has(e.sessionId));
  const exerciseIds = new Set(windowExercises.map((e) => e.id));
  const windowSets = combined.exerciseSets.filter((set) => exerciseIds.has(set.sessionExerciseId));
  return {
    ...combined,
    sessions: windowSessions,
    sessionExercises: windowExercises,
    exerciseSets: windowSets,
  };
};

export const createDrizzleYearInReviewStore = (
  statsStore: Pick<StatsStore, 'loadAggregationInput'> = createDrizzleStatsStore(),
): YearInReviewStore => ({
  loadAggregationInput: statsStore.loadAggregationInput,

  async loadSessionDurations({ start, end }) {
    const database = await bootstrapLocalDataLayer();
    const rows = database
      .select({ id: sessions.id, durationSec: sessions.durationSec })
      .from(sessions)
      .where(
        and(
          eq(sessions.status, 'completed'),
          isNull(sessions.deletedAt),
          isNotNull(sessions.completedAt),
          gte(sessions.completedAt, start),
          lt(sessions.completedAt, end),
        ),
      )
      .all();
    return new Map(rows.map((row) => [row.id, row.durationSec]));
  },

  async loadRecordFacts({ start, end }) {
    const facts = await loadFlaggedExerciseSessionFacts({ from: start, to: end });
    if (facts.length === 0) return [];
    const database = await bootstrapLocalDataLayer();
    const definitionIds = [...new Set(facts.map((fact) => fact.exerciseDefinitionId))];
    const names = new Map(
      queryInChunks(definitionIds, (chunk) =>
        database
          .select({ id: exerciseDefinitions.id, name: exerciseDefinitions.name })
          .from(exerciseDefinitions)
          .where(inArray(exerciseDefinitions.id, chunk))
          .all(),
      ).map((row) => [row.id, row.name]),
    );
    const weightSetIds = facts.flatMap((fact) =>
      fact.ownPrWeight && fact.topWeightSetId ? [fact.topWeightSetId] : [],
    );
    const reps = new Map(
      queryInChunks(weightSetIds, (chunk) =>
        database
          .select({ id: exerciseSets.id, repsValue: exerciseSets.repsValue })
          .from(exerciseSets)
          .where(inArray(exerciseSets.id, chunk))
          .all(),
      ).map((row) => [row.id, parseSetReps(row.repsValue)]),
    );
    return facts.flatMap((fact) =>
      factRecordKinds(fact).map((kind) => ({
        sessionId: fact.sessionId,
        exerciseDefinitionId: fact.exerciseDefinitionId,
        exerciseName: names.get(fact.exerciseDefinitionId) ?? 'Exercise',
        achievedAt: fact.achievedAt,
        kind,
        value: recordValue(fact, kind),
        reps: kind === 'weight' && fact.topWeightSetId ? (reps.get(fact.topWeightSetId) ?? null) : null,
      })),
    );
  },

  async loadExerciseAnimations(ids) {
    if (ids.length === 0) return new Map();
    const database = await bootstrapLocalDataLayer();
    const rows = queryInChunks(ids, (chunk) =>
      database
        .select({ id: exerciseDefinitions.id, spriteAnimation: exerciseDefinitions.spriteAnimation })
        .from(exerciseDefinitions)
        .where(inArray(exerciseDefinitions.id, chunk))
        .all(),
    );
    return new Map(rows.map((row) => [row.id, resolveAnimation(row.spriteAnimation)]));
  },

  async hasCountedSessions(window) {
    const input = await statsStore.loadAggregationInput(window);
    return countedMuscleAnalyticsSessionIds(input).size > 0;
  },
});

export type LoadYearInReviewOptions = {
  year: number;
  isPartial?: boolean;
  store?: YearInReviewStore;
};

/** Loads and derives the Year in Review summary for `year`. */
export async function loadYearInReview({
  year,
  isPartial = false,
  store = createDrizzleYearInReviewStore(),
}: LoadYearInReviewOptions): Promise<YearInReviewSummary> {
  const window = yearBounds(year);
  const previousWindow = year > MIN_PREVIOUS_YEAR ? yearBounds(year - 1) : null;
  const combinedWindow: LocalWindow = previousWindow
    ? { start: previousWindow.start, end: window.end }
    : window;

  // Drain facts first, then read the combined 2-year window in one snapshot.
  const recordFacts = await store.loadRecordFacts(window);
  const [combined, durationsBySessionId] = await Promise.all([
    store.loadAggregationInput(combinedWindow),
    store.loadSessionDurations(window),
  ]);

  const current = previousWindow ? sliceAggregationWindow(combined, window) : combined;
  const previous = previousWindow ? sliceAggregationWindow(combined, previousWindow) : null;

  const definitionIds = [
    ...new Set(
      current.sessionExercises
        .map((e) => e.exerciseDefinitionId)
        .filter((id): id is string => id !== null),
    ),
  ];
  const exerciseAnimationsById = await store.loadExerciseAnimations(definitionIds);

  return deriveYearInReview({
    reviewYear: year,
    isPartial,
    current,
    previous,
    durationsBySessionId,
    recordFacts,
    exerciseAnimationsById,
  });
}

/** Checks whether the user has at least one counted session in `year`. */
export async function hasYearInReviewData(
  year: number,
  store: Pick<YearInReviewStore, 'hasCountedSessions'> = createDrizzleYearInReviewStore(),
): Promise<boolean> {
  return store.hasCountedSessions(yearBounds(year));
}
