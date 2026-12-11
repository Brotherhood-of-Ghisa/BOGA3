import { personalCalculationContext } from '@/src/config/personal-effort';
import { loadAsOfWeightResolver } from './bodyweight';
import { ordinaryLoadContext, summarizeExerciseLoad } from '@/src/exercise-calculations/analytics';
import type { LoadContext } from '@/src/exercise-calculations/load-metrics';
import { and, asc, desc, eq, inArray, isNotNull, isNull } from 'drizzle-orm';

import {
  isConfirmedPerformedSet,
  isCountedSession,
  isWorkingSet,
  normalizeSessionSetPerformanceStatus,
  type SessionSetPerformanceStatus,
} from '@/src/exercise-calculations/set-semantics';

import { bootstrapLocalDataLayer } from './bootstrap';
import { exerciseDefinitions, exerciseSets, sessionExercises, sessions, userSettings } from './schema';
import { normalizeSessionSetType } from './set-types';
import { loadGymBookSessionIds, type GymBookContext } from './exercise-session-facts';

const DAY_MS = 24 * 60 * 60 * 1000;

export type ExerciseBlockHistorySessionRow = {
  loadContext?: LoadContext;
  sessionId: string;
  completedAt: Date;
};

export type ExerciseBlockHistorySessionExerciseRow = {
  excludeFromGroups?: boolean;
  sessionExerciseId: string;
  sessionId: string;
  orderIndex: number;
};

export type ExerciseBlockHistorySetRow = {
  setId: string;
  sessionExerciseId: string;
  orderIndex: number;
  weightValue: string;
  recordingMode?: 'reps' | 'hold';
  durationSec?: number | null;
  repsValue: string;
  setType: string | null;
  performanceStatus?: SessionSetPerformanceStatus;
};

export type ExerciseBlockHistoryBlock = {
  sessionId: string;
  completedAt: Date;
  daysAgo: number;
  sessionExerciseIds: string[];
  estimatedOneRepMax: number | null;
  totalVolume: number | null;
  highestWeight: number | null;
  workingSetCount: number;
};

export type ExerciseBlockHistorySummary = {
  exerciseDefinitionId: string | null;
  limit: number | null;
  blocks: ExerciseBlockHistoryBlock[];
};

export type ExerciseBlockHistorySuggestedSet = {
  setId: string;
  sessionExerciseId: string;
  weightValue: string;
  recordingMode?: 'reps' | 'hold';
  durationSec?: number | null;
  repsValue: string;
  setType: string | null;
};

export type ExerciseBlockHistorySuggestedPlan = {
  loadContext?: LoadContext;
  sessionId: string;
  completedAt: Date;
  sessionExerciseIds: string[];
  sets: ExerciseBlockHistorySuggestedSet[];
};

export type ExerciseBlockHistoryAggregationInput = {
  exerciseDefinitionId?: string | null;
  limit?: number | null;
  now: Date;
  sessions: ExerciseBlockHistorySessionRow[];
  sessionExercises: ExerciseBlockHistorySessionExerciseRow[];
  setsBySessionExerciseId: Record<string, ExerciseBlockHistorySetRow[]>;
};

export type ExerciseBlockHistoryStore = {
  loadRecentCompletedSessionsForExercise(input: {
    exerciseDefinitionId: string;
    limit?: number;
    /** Skips this many of the newest sessions; read only with `limit`. */
    offset?: number;
    /** Only these sessions (a gym book); absent reads every session. */
    sessionIds?: readonly string[];
  }): Promise<ExerciseBlockHistorySessionRow[]>;
  loadSessionExercisesForSessions(input: {
    exerciseDefinitionId: string;
    sessionIds: string[];
  }): Promise<ExerciseBlockHistorySessionExerciseRow[]>;
  loadSetsForSessionExercises(input: {
    sessionExerciseIds: string[];
  }): Promise<ExerciseBlockHistorySetRow[]>;
  /** `loadGymBookSessionIds`: the sessions of the book the block reads, or null for every session. */
  loadGymBookSessionIds(input: {
    exerciseDefinitionId: string;
    at: GymBookContext;
  }): Promise<ReadonlySet<string> | null>;
};

export type LoadRecentExerciseBlocksOptions = {
  exerciseDefinitionId: string;
  limit?: number;
  now?: Date;
};

/**
 * Where the block is planned names the record book whose newest session comes
 * first ([[gym.split]]); it is not a filter. A session in hand is named by its
 * id, never its gym (`src/utils/gym-scope-route.ts`); a plan, which is not a
 * session, by its gym. Neither, or no gym, reads the whole exercise.
 */
export type LoadSuggestedExercisePlanOptions = { exerciseDefinitionId: string; includeIncognito?: boolean } & (
  | { inSessionId?: string; gymId?: never }
  | { gymId?: string | null; inSessionId?: never }
);

const isValidDate = (value: Date) => !Number.isNaN(value.getTime());

const ensureValidDate = (value: Date, label: string) => {
  if (!isValidDate(value)) {
    throw new Error(`${label} must be a valid Date`);
  }
};

const normalizeLimit = (limit: number | null | undefined): number | null => {
  if (limit === undefined || limit === null) return null;
  if (!Number.isFinite(limit) || !Number.isInteger(limit)) {
    throw new Error('limit must be an integer');
  }
  if (limit < 0) {
    throw new Error('limit must be non-negative');
  }
  return limit;
};

const compareCompletedDesc = (
  left: ExerciseBlockHistorySessionRow,
  right: ExerciseBlockHistorySessionRow
) => {
  const diff = right.completedAt.getTime() - left.completedAt.getTime();
  if (diff !== 0) return diff;
  return left.sessionId.localeCompare(right.sessionId);
};

const compareSessionExerciseOrder = (
  left: ExerciseBlockHistorySessionExerciseRow,
  right: ExerciseBlockHistorySessionExerciseRow
) => {
  if (left.orderIndex !== right.orderIndex) return left.orderIndex - right.orderIndex;
  return left.sessionExerciseId.localeCompare(right.sessionExerciseId);
};

const compareSetOrder = (
  left: ExerciseBlockHistorySetRow,
  right: ExerciseBlockHistorySetRow
) => {
  if (left.orderIndex !== right.orderIndex) return left.orderIndex - right.orderIndex;
  return left.setId.localeCompare(right.setId);
};

const groupSessionExercisesBySessionId = (
  rows: ExerciseBlockHistorySessionExerciseRow[]
): Record<string, ExerciseBlockHistorySessionExerciseRow[]> => {
  const grouped: Record<string, ExerciseBlockHistorySessionExerciseRow[]> = {};
  for (const row of rows) {
    const bucket = grouped[row.sessionId];
    if (bucket) {
      bucket.push(row);
    } else {
      grouped[row.sessionId] = [row];
    }
  }
  return grouped;
};

const computeDaysAgo = (completedAt: Date, now: Date): number => {
  const diff = now.getTime() - completedAt.getTime();
  return Math.max(0, Math.floor(diff / DAY_MS));
};

const isValidSuggestedPlanSet = (row: ExerciseBlockHistorySetRow): boolean =>
  isConfirmedPerformedSet({
    ...row,
    reps: row.repsValue,
    weight: row.weightValue,
    performanceStatus: row.performanceStatus,
  });

export const aggregateExerciseBlockHistory = (
  input: ExerciseBlockHistoryAggregationInput
): ExerciseBlockHistorySummary => {
  ensureValidDate(input.now, 'now');
  const limit = normalizeLimit(input.limit);
  const sessionExercisesBySessionId = groupSessionExercisesBySessionId(input.sessionExercises);
  const orderedSessions = [...input.sessions].sort(compareCompletedDesc);

  // The limit counts blocks, so a session that does not count takes no slot.
  const blocks: ExerciseBlockHistoryBlock[] = [];
  for (const session of orderedSessions) {
    if (limit !== null && blocks.length >= limit) break;
    ensureValidDate(session.completedAt, 'completedAt');
    const matchingSessionExercises = [
      ...(sessionExercisesBySessionId[session.sessionId] ?? []),
    ].sort(compareSessionExerciseOrder);
    if (matchingSessionExercises.length === 0) continue;

    const setRows = matchingSessionExercises
      .flatMap((row) => input.setsBySessionExerciseId[row.sessionExerciseId] ?? [])
      .filter((set) =>
        isConfirmedPerformedSet({
          ...set,
          reps: set.repsValue,
          weight: set.weightValue,
          performanceStatus: set.performanceStatus,
        })
      )
      .sort(compareSetOrder);
    if (setRows.length === 0) continue;

    // Every aggregate reads working sets (the 1RM and top weight are the PR
    // baseline); a session that does not count for the exercise is no block.
    const readSet = (row: ExerciseBlockHistorySetRow) => ({
      ...row,
      weight: row.weightValue, reps: row.repsValue, performanceStatus: row.performanceStatus, setType: row.setType,
    });
    if (!isCountedSession(setRows, readSet, session.loadContext?.effortPolicy)) continue;
    const workingRows = setRows.filter((row) => isWorkingSet(readSet(row), session.loadContext?.effortPolicy));
    const summary = summarizeExerciseLoad(
      setRows.map((row) => ({ ...row, weightValue: row.weightValue, repsValue: row.repsValue, setType: row.setType })),
      session.loadContext ?? ordinaryLoadContext(),
    );

    blocks.push({
      sessionId: session.sessionId,
      completedAt: session.completedAt,
      daysAgo: computeDaysAgo(session.completedAt, input.now),
      sessionExerciseIds: matchingSessionExercises.map((row) => row.sessionExerciseId),
      estimatedOneRepMax: summary.estimatedOneRepMax,
      totalVolume: summary.volumeKgReps,
      highestWeight: summary.topWeightSet?.weight ?? null,
      workingSetCount: workingRows.length,
    });
  }

  return {
    exerciseDefinitionId: input.exerciseDefinitionId ?? null,
    limit,
    blocks,
  };
};

/**
 * The newest of `sessions` with a performed set to repeat. The caller narrows
 * `sessions` to a split exercise's gym book first ([[gym.split]]).
 */
export const selectSuggestedExercisePlanFromHistory = (input: {
  sessions: ExerciseBlockHistorySessionRow[];
  sessionExercises: ExerciseBlockHistorySessionExerciseRow[];
  setsBySessionExerciseId: Record<string, ExerciseBlockHistorySetRow[]>;
}): ExerciseBlockHistorySuggestedPlan | null => {
  const sessionExercisesBySessionId = groupSessionExercisesBySessionId(input.sessionExercises);
  const orderedSessions = [...input.sessions].sort(compareCompletedDesc);

  for (const session of orderedSessions) {
    ensureValidDate(session.completedAt, 'completedAt');
    const matchingSessionExercises = [
      ...(sessionExercisesBySessionId[session.sessionId] ?? []),
    ].sort(compareSessionExerciseOrder);
    if (matchingSessionExercises.length === 0) continue;

    const suggestedSets = matchingSessionExercises.flatMap((sessionExercise) =>
      [...(input.setsBySessionExerciseId[sessionExercise.sessionExerciseId] ?? [])]
        .sort(compareSetOrder)
        .filter(isValidSuggestedPlanSet)
        .map((set) => ({
          setId: set.setId,
          sessionExerciseId: set.sessionExerciseId,
          weightValue: set.weightValue,
          recordingMode: set.recordingMode,
          durationSec: set.durationSec,
          repsValue: set.repsValue,
          setType: normalizeSessionSetType(set.setType),
        }))
    );

    if (suggestedSets.length === 0) continue;

    return {
      sessionId: session.sessionId,
      completedAt: session.completedAt,
      sessionExerciseIds: matchingSessionExercises.map((row) => row.sessionExerciseId),
      sets: suggestedSets,
      loadContext: session.loadContext,
    };
  }

  return null;
};

const groupSetsBySessionExerciseId = (
  rows: ExerciseBlockHistorySetRow[]
): Record<string, ExerciseBlockHistorySetRow[]> => {
  const grouped: Record<string, ExerciseBlockHistorySetRow[]> = {};
  for (const row of rows) {
    const bucket = grouped[row.sessionExerciseId];
    if (bucket) {
      bucket.push(row);
    } else {
      grouped[row.sessionExerciseId] = [row];
    }
  }
  return grouped;
};

export const createDrizzleExerciseBlockHistoryStore = (): ExerciseBlockHistoryStore => ({
  async loadRecentCompletedSessionsForExercise({ exerciseDefinitionId, limit, offset = 0, sessionIds }) {
    if (limit === 0) return [];
    const database = await bootstrapLocalDataLayer();
    const resolveWeight = loadAsOfWeightResolver(database);
    const bodyweightCalculationsEnabled = database
      .select({ enabled: userSettings.bodyweightCalculationsEnabled })
      .from(userSettings)
      .where(eq(userSettings.id, 'settings'))
      .get()?.enabled ?? false;
    const baseQuery = database
      .select({
        sessionId: sessions.id,
        completedAt: sessions.completedAt,
        startedAt: sessions.startedAt,
        bodyweightContribution: exerciseDefinitions.bodyweightContribution,
        loadInputMode: exerciseDefinitions.loadInputMode,
      })
      .from(sessionExercises)
      .innerJoin(sessions, eq(sessionExercises.sessionId, sessions.id))
      .leftJoin(exerciseDefinitions, eq(sessionExercises.exerciseDefinitionId, exerciseDefinitions.id))
      .where(
        and(
          eq(sessionExercises.exerciseDefinitionId, exerciseDefinitionId),
          sessionIds ? inArray(sessions.id, [...sessionIds]) : undefined,
          // Exclude exercises the user removed (kept as tombstones).
          isNull(sessionExercises.deletedAt),
          eq(sessions.status, 'completed'),
          isNull(sessions.deletedAt),
          isNotNull(sessions.completedAt)
        )
      )
      .groupBy(sessions.id, sessions.completedAt)
      .orderBy(desc(sessions.completedAt), asc(sessions.id));
    const rows = limit === undefined ? baseQuery.all() : baseQuery.limit(limit).offset(offset).all();

    return rows
      .filter(
        (row): row is typeof row & { completedAt: Date } => row.completedAt !== null
      )
      .map((row) => ({
        sessionId: row.sessionId,
        completedAt: row.completedAt,
        loadContext: personalCalculationContext(bodyweightCalculationsEnabled, {
          bodyweightContribution: row.bodyweightContribution ?? 0,
          loadInputMode: row.loadInputMode ?? 'total_load',
        }, resolveWeight(row.startedAt)),
      }));
  },
  async loadSessionExercisesForSessions({ exerciseDefinitionId, sessionIds }) {
    if (sessionIds.length === 0) return [];
    const database = await bootstrapLocalDataLayer();
    const rows = database
      .select({
        sessionExerciseId: sessionExercises.id,
        excludeFromGroups: sessionExercises.excludeFromGroups,
        sessionId: sessionExercises.sessionId,
        orderIndex: sessionExercises.orderIndex,
      })
      .from(sessionExercises)
      .where(
        and(
          eq(sessionExercises.exerciseDefinitionId, exerciseDefinitionId),
          inArray(sessionExercises.sessionId, sessionIds),
          // Exclude exercises the user removed (kept as tombstones).
          isNull(sessionExercises.deletedAt)
        )
      )
      .orderBy(asc(sessionExercises.orderIndex), asc(sessionExercises.id))
      .all();

    return rows;
  },
  loadGymBookSessionIds({ exerciseDefinitionId, at }) {
    return loadGymBookSessionIds(exerciseDefinitionId, at);
  },
  async loadSetsForSessionExercises({ sessionExerciseIds }) {
    if (sessionExerciseIds.length === 0) return [];
    const database = await bootstrapLocalDataLayer();
    const rows = database
      .select({
        setId: exerciseSets.id,
        sessionExerciseId: exerciseSets.sessionExerciseId,
        orderIndex: exerciseSets.orderIndex,
        weightValue: exerciseSets.weightValue,
        recordingMode: exerciseSets.recordingMode,
        durationSec: exerciseSets.durationSec,
        repsValue: exerciseSets.repsValue,
        setType: exerciseSets.setType,
        performanceStatus: exerciseSets.performanceStatus,
      })
      .from(exerciseSets)
      .where(
        and(
          inArray(exerciseSets.sessionExerciseId, sessionExerciseIds),
          // Exclude sets the user removed (kept as tombstones).
          isNull(exerciseSets.deletedAt)
        )
      )
      .orderBy(asc(exerciseSets.orderIndex), asc(exerciseSets.id))
      .all();

    return rows.map((row) => ({
      setId: row.setId,
      sessionExerciseId: row.sessionExerciseId,
      orderIndex: row.orderIndex,
      weightValue: row.weightValue,
      recordingMode: row.recordingMode,
      durationSec: row.durationSec,
      repsValue: row.repsValue,
      setType: row.setType ?? null,
      performanceStatus: normalizeSessionSetPerformanceStatus(row.performanceStatus),
    }));
  },
});

export const createExerciseBlockHistoryRepository = (
  store: ExerciseBlockHistoryStore = createDrizzleExerciseBlockHistoryStore()
) => ({
  async loadRecentBlocks(
    options: LoadRecentExerciseBlocksOptions
  ): Promise<ExerciseBlockHistorySummary> {
    const limit = normalizeLimit(options.limit);
    const now = options.now ?? new Date();
    ensureValidDate(now, 'now');

    // Unlimited here: the limit counts counted sessions, which only the sets decide.
    const recentSessions = await store.loadRecentCompletedSessionsForExercise({
      exerciseDefinitionId: options.exerciseDefinitionId,
      limit: undefined,
    });
    if (recentSessions.length === 0) {
      return aggregateExerciseBlockHistory({
        exerciseDefinitionId: options.exerciseDefinitionId,
        limit,
        now,
        sessions: [],
        sessionExercises: [],
        setsBySessionExerciseId: {},
      });
    }

    const sessionIds = recentSessions.map((session) => session.sessionId);
    const sessionExerciseRows = await store.loadSessionExercisesForSessions({
      exerciseDefinitionId: options.exerciseDefinitionId,
      sessionIds,
    });

    const sessionExerciseIds = sessionExerciseRows.map((row) => row.sessionExerciseId);
    const setRows = await store.loadSetsForSessionExercises({ sessionExerciseIds });

    return aggregateExerciseBlockHistory({
      exerciseDefinitionId: options.exerciseDefinitionId,
      limit,
      now,
      sessions: recentSessions,
      sessionExercises: sessionExerciseRows,
      setsBySessionExerciseId: groupSetsBySessionExerciseId(setRows),
    });
  },
  async loadSuggestedPlan(
    options: LoadSuggestedExercisePlanOptions
  ): Promise<ExerciseBlockHistorySuggestedPlan | null> {
    const { exerciseDefinitionId } = options;
    const book = await store.loadGymBookSessionIds({
      exerciseDefinitionId,
      at: options.inSessionId ? { inSessionId: options.inSessionId } : { gymId: options.gymId ?? null },
    });
    // The book's newest qualifying session wins; else the whole exercise's
    // newest. Each read pages newest first and stops at the first plan, so a
    // long history is never read whole.
    if (book && book.size > 0) {
      const inBook = await findNewestSuggestedPlan(store, options, [...book]);
      if (inBook) return inBook;
    }
    return findNewestSuggestedPlan(store, options);
  },
});

const SUGGESTED_PLAN_PAGE_SIZE = 10;

const findNewestSuggestedPlan = async (
  store: ExerciseBlockHistoryStore,
  { exerciseDefinitionId, includeIncognito }: LoadSuggestedExercisePlanOptions,
  sessionIds?: string[],
): Promise<ExerciseBlockHistorySuggestedPlan | null> => {
  for (let offset = 0; ; offset += SUGGESTED_PLAN_PAGE_SIZE) {
    const sessions = await store.loadRecentCompletedSessionsForExercise({
      exerciseDefinitionId,
      limit: SUGGESTED_PLAN_PAGE_SIZE,
      offset,
      ...(sessionIds ? { sessionIds } : {}),
    });
    if (sessions.length === 0) return null;
    const sessionExercises = (await store.loadSessionExercisesForSessions({
      exerciseDefinitionId,
      sessionIds: sessions.map((session) => session.sessionId),
    })).filter(row => includeIncognito || !row.excludeFromGroups);
    const setRows = await store.loadSetsForSessionExercises({
      sessionExerciseIds: sessionExercises.map((row) => row.sessionExerciseId),
    });
    const plan = selectSuggestedExercisePlanFromHistory({
      sessions,
      sessionExercises,
      setsBySessionExerciseId: groupSetsBySessionExerciseId(setRows),
    });
    if (plan || sessions.length < SUGGESTED_PLAN_PAGE_SIZE) return plan;
  }
};

const defaultExerciseBlockHistoryRepository = createExerciseBlockHistoryRepository();

export const loadRecentExerciseBlocks =
  defaultExerciseBlockHistoryRepository.loadRecentBlocks;
export const loadSuggestedExercisePlan =
  defaultExerciseBlockHistoryRepository.loadSuggestedPlan;
