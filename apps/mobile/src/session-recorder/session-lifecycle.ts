import type { Session } from '@/components/session-recorder/types';
import { getAuthSnapshot } from '@/src/auth';
import { snapshotAfterSessionCompleted } from '@/src/backup/database-backups';
import {
  completeSessionDraft,
  loadSessionSnapshotById,
  persistCompletedSessionSnapshot,
  persistSessionDraftSnapshot,
  setSessionDeletedState,
  upsertLocalGym,
  updateSessionMetadata,
  type ExerciseBlockHistorySuggestedPlan,
} from '@/src/data';
import { logEvent } from '@/src/logging';

import {
  appendSuggestedPlan,
  createExercise,
  mapDraftSnapshotToSession,
  toPersistCompletedExercises,
  toPersistDraftExercises,
} from './session-model';
import { clearRestTimerAutoStartSuppression, dismissRestTimer } from './rest-timer';
import type { SessionTimes } from './session-times';
import type { SessionTimingBaseline } from '@/src/data/session-inputs';
import { autoCompletePlanBlocksForSession } from '@/src/session-planner';

/**
 * Ends an active session the way the recorder always has: persist the
 * completed-history graph (confirmed sets only) over the draft, then mark it
 * completed, which stamps `completedAt` and materialises `durationSec`.
 * Shared by the recorder and the session view so both write the tables alike.
 */
export const completeActiveSession = async (input: {
  sessionId: string | undefined;
  gymId: string | null;
  startedAt: Date;
  completedHistorySession: Session;
}): Promise<string> => {
  const persisted = await persistSessionDraftSnapshot({
    sessionId: input.sessionId,
    gymId: input.gymId,
    startedAt: input.startedAt,
    status: 'active',
    exercises: toPersistCompletedExercises(input.completedHistorySession),
    mergeRevisions: input.completedHistorySession.mergeRevisions,
    editBaseline: input.completedHistorySession.editBaseline,
  });

  await completeSessionDraft(persisted.sessionId);
  const sourcedBlockIds = input.completedHistorySession.exercises
    .map((exercise) => exercise.sourcePlanExerciseId)
    .filter((id): id is string => id != null);
  if (sourcedBlockIds.length > 0) {
    await autoCompletePlanBlocksForSession(persisted.sessionId, { sourcedBlockIds });
  }
  dismissRestTimer(persisted.sessionId, { suppressAutoStart: false });
  clearRestTimerAutoStartSuppression(persisted.sessionId);
  snapshotAfterSessionCompleted();
  return persisted.sessionId;
};

/**
 * Abandons an active session: the same soft delete the Sessions list's
 * "Delete active session" performs, so it syncs as a tombstone.
 */
export const abandonActiveSession = async (sessionId: string, expectedRevision?: number): Promise<void> => {
  await setSessionDeletedState(sessionId, true, { expectedRevision });
  dismissRestTimer(sessionId, { suppressAutoStart: false });
  clearRestTimerAutoStartSuppression(sessionId);
};

export type ActiveSessionGraph = {
  sessionId: string;
  gymId: string | null;
  startedAt: Date;
  session: Session;
};

/** The persisted active draft, if it is still `sessionId`. */
export const loadActiveSessionGraph = async (sessionId: string): Promise<ActiveSessionGraph | null> => {
  const snapshot = await loadSessionSnapshotById(sessionId);
  if (!snapshot || snapshot.status !== 'active' || snapshot.deletedAt !== null) {
    return null;
  }
  const session = mapDraftSnapshotToSession(snapshot);
  return {
    sessionId: snapshot.sessionId,
    gymId: snapshot.gymId,
    // Ordinary edits preserve the exact instant used by dated-reading selection.
    startedAt: snapshot.startedAt,
    session,
  };
};

/**
 * A session the session view can edit: the active draft, or a completed
 * session (the recorder's completed edit, now on the session view). A
 * completed one keeps its persisted instants.
 */
export type EditableSessionGraph = ActiveSessionGraph &
  ({ status: 'active'; completedAt: null } | { status: 'completed'; completedAt: Date });

/** The active draft if it is still `sessionId`, else that completed session. */
export const loadEditableSessionGraph = async (sessionId: string): Promise<EditableSessionGraph | null> => {
  const active = await loadActiveSessionGraph(sessionId);
  if (active) {
    return { ...active, status: 'active', completedAt: null };
  }
  const snapshot = await loadSessionSnapshotById(sessionId);
  if (!snapshot || snapshot.status !== 'completed' || snapshot.deletedAt !== null) {
    return null;
  }
  return {
    sessionId: snapshot.sessionId,
    gymId: snapshot.gymId,
    startedAt: snapshot.startedAt,
    status: 'completed',
    completedAt: snapshot.completedAt ?? snapshot.startedAt,
    session: mapDraftSnapshotToSession(snapshot),
  };
};

/**
 * Writes the whole graph back with every row kept (autosave semantics), as an
 * active draft or as the completed session it is — never replaying completion.
 */
const persistSessionGraph = (
  graph: EditableSessionGraph,
  session: Session
) =>
  graph.status === 'completed'
    ? persistCompletedSessionSnapshot({
        sessionId: graph.sessionId,
        gymId: graph.gymId,
        startedAt: graph.startedAt,
        completedAt: graph.completedAt,
        exercises: toPersistDraftExercises(session),
        mergeRevisions: session.mergeRevisions,
        editBaseline: session.editBaseline,
      })
    : persistSessionDraftSnapshot({
        sessionId: graph.sessionId,
        gymId: graph.gymId,
        startedAt: graph.startedAt,
        status: 'active',
        exercises: toPersistDraftExercises(session),
        mergeRevisions: session.mergeRevisions,
        editBaseline: session.editBaseline,
      });

const requireEditableSessionGraph = async (sessionId: string): Promise<EditableSessionGraph> => {
  const graph = await loadEditableSessionGraph(sessionId);
  if (!graph) {
    throw new Error('This session can no longer be edited.');
  }
  return graph;
};

/**
 * Sets the session's gym, or clears it with `null`. A seeded gym is written to
 * the local `gyms` table first, as the recorder's autosave does, so the
 * session's `gymId` always names a local row.
 */
export const setSessionGym = async (sessionId: string, gym: { id: string; name: string } | null): Promise<void> => {
  await requireEditableSessionGraph(sessionId);
  if (gym) {
    await upsertLocalGym({ id: gym.id, name: gym.name });
  }
  await updateSessionMetadata(sessionId, { gymId: gym?.id ?? null });
};

/**
 * Adds an exercise with one empty set to the persisted session — the
 * recorder's "Add empty set", written straight to the graph because the
 * session view holds no in-memory copy.
 */
export const addExerciseToSession = async (
  sessionId: string,
  exercise: { id: string; name: string; excludeFromGroups?: boolean; recordingMode?: 'reps' | 'hold' }
): Promise<string> => {
  const graph = await requireEditableSessionGraph(sessionId);
  const added = createExercise(exercise.id, exercise.name, exercise.recordingMode);
  if (exercise.excludeFromGroups) {
    added.excludeFromGroups = true;
    added.shareIncognitoName = true;
  }
  await persistSessionGraph(graph, {
    ...graph.session,
    exercises: [...graph.session.exercises, added],
  });

  if (!exercise.excludeFromGroups) void logEvent({
    level: 'info',
    source: 'app',
    event: 'session.exercise_added',
    message: 'A session exercise was added to the active workout log.',
    userId: getAuthSnapshot().user?.id ?? null,
    context: { exerciseDefinitionId: exercise.id, exerciseName: exercise.name },
  });
  return added.id;
};

/** The recorder's "Append plan", written straight to the persisted session. */
export const appendPlanToSession = async (
  sessionId: string,
  exercise: { id: string; name: string; excludeFromGroups?: boolean },
  suggestion: ExerciseBlockHistorySuggestedPlan
): Promise<{ createdCardId: string | null }> => {
  const graph = await requireEditableSessionGraph(sessionId);
  const { session, targetExerciseId } = appendSuggestedPlan(graph.session, exercise, suggestion.sets);
  await persistSessionGraph(graph, session);

  if (!exercise.excludeFromGroups) void logEvent({
    level: 'info',
    source: 'app',
    event: 'session.exercise_plan_appended',
    message: 'A historical exercise plan was appended to the active workout log.',
    userId: getAuthSnapshot().user?.id ?? null,
    context: {
      exerciseDefinitionId: exercise.id,
      exerciseName: exercise.name,
      sourceSessionId: suggestion.sessionId,
      targetExerciseId,
      setCount: suggestion.sets.length,
    },
  });
  return { createdCardId: graph.session.exercises.some(card => card.id === targetExerciseId) ? null : targetExerciseId };
};

/** Autosaves a completed session's edited Start/End; its rows are kept as persisted. */
export const setCompletedSessionTimes = async (sessionId: string, times: SessionTimes, timesBaseline?: SessionTimingBaseline): Promise<SessionTimes> => {
  return (await updateSessionMetadata(sessionId, { times, timesBaseline })) ?? times;
};

/**
 * Done on a completed edit: the recorder's completed-edit save. Writes the
 * completed-history graph (confirmed sets only, after the submit cleanup) with
 * the edited times; the session stays completed and completion is not replayed.
 */
export const saveCompletedSessionEdit = async (input: {
  sessionId: string;
  gymId: string | null;
  times: SessionTimes;
  completedHistorySession: Session;
}): Promise<void> => {
  await persistCompletedSessionSnapshot({
    sessionId: input.sessionId,
    gymId: input.gymId,
    startedAt: input.times.startedAt,
    completedAt: input.times.completedAt,
    exercises: toPersistCompletedExercises(input.completedHistorySession),
    mergeRevisions: input.completedHistorySession.mergeRevisions,
    editBaseline: input.completedHistorySession.editBaseline,
  });
};
