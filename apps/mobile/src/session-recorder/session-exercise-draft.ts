import { incognitoFields } from '@/src/data/session-inputs';
import {
  loadSessionSnapshotById,
  persistCompletedSessionSnapshot,
  persistSessionDraftSnapshot,
  type SessionDraftExerciseSnapshot,
  type SessionDraftExerciseInput,
  type SessionGraphSnapshot,
} from '@/src/data/session-drafts';
import type { ResolvedSessionWeight } from '@/src/bodyweight/as-of';
import type { MergeWireEntity } from '@/src/exercise-core/merge-types';
import { workoutLoggingClientId } from '@/src/exercise-core/workout-control';
import { loadPendingWorkoutControl } from '@/src/data/workout-control';

/**
 * One session exercise of an active draft or a completed session, read and
 * written through the same repository the recorder uses. The repository saves a
 * whole session graph, so a write reads the latest persisted graph and replaces
 * only this exercise: the page never writes other exercises back from its own
 * (possibly stale) copy. A completed session is written back as completed, with
 * its times as persisted, and every row kept (`05-data-model.md`: completed-edit
 * autosave is lossless; only the session view's Done drops unconfirmed rows).
 */

export type SessionExerciseDraftClient = {
  loadSessionSnapshotById: (sessionId: string) => Promise<SessionGraphSnapshot | null>;
  persistSessionDraftSnapshot: typeof persistSessionDraftSnapshot;
  persistCompletedSessionSnapshot: typeof persistCompletedSessionSnapshot;
  loadPendingWorkoutControl?: typeof loadPendingWorkoutControl;
};

export const defaultSessionExerciseDraftClient: SessionExerciseDraftClient = {
  loadSessionSnapshotById,
  persistSessionDraftSnapshot,
  persistCompletedSessionSnapshot,
  loadPendingWorkoutControl,
};

// `not-editable`: the session was abandoned or deleted.
export type SessionExerciseDraftLoadError = 'missing-session' | 'not-editable' | 'missing-exercise' | 'ai-controlled' | 'control-unconfirmed';

export type SessionExerciseDraftLoad =
  | {
      status: 'ready';
      exercise: SessionDraftExerciseSnapshot;
      sessionStatus: SessionGraphSnapshot['status'];
      startedAt: Date;
      editBaseline?: MergeWireEntity[];
      bodyWeight: ResolvedSessionWeight;
      gymId: string | null;
      // Every block of the session as loaded, in session order: a record is
      // the session's, not a block's (`sessionRecordBlocks` picks this
      // exercise's blocks at render, so a swap regroups them). The title's
      // exercise switcher lists them too.
      sessionBlocks: SessionBlock[];
    }
  | { status: SessionExerciseDraftLoadError };

export type SessionBlock = Pick<SessionDraftExerciseSnapshot, 'id' | 'exerciseDefinitionId' | 'name' | 'sets'>;

export class SessionExerciseDraftError extends Error {
  constructor(readonly reason: SessionExerciseDraftLoadError) {
    super(`Cannot save the session exercise: ${reason}`);
    this.name = 'SessionExerciseDraftError';
  }
}

const isEditable = (session: SessionGraphSnapshot) =>
  (session.status === 'active' || session.status === 'completed') && session.deletedAt === null;

export const loadSessionExerciseDraft = async (
  sessionId: string,
  sessionExerciseId: string,
  client: SessionExerciseDraftClient = defaultSessionExerciseDraftClient
): Promise<SessionExerciseDraftLoad> => {
  const session = await client.loadSessionSnapshotById(sessionId);
  if (!session) return { status: 'missing-session' };
  if (!isEditable(session)) return { status: 'not-editable' };
  if (workoutLoggingClientId(session.editBaseline)) return { status: 'ai-controlled' };
  if (await client.loadPendingWorkoutControl?.(sessionId)) return { status: 'control-unconfirmed' };
  const exercise = session.exercises.find((candidate) => candidate.id === sessionExerciseId);
  const sessionBlocks = session.exercises.map(({ id, exerciseDefinitionId, name, sets }) => ({ id, exerciseDefinitionId, name, sets }));
  return exercise ? { status: 'ready', exercise, editBaseline: session.editBaseline, sessionStatus: session.status, startedAt: session.startedAt, gymId: session.gymId, sessionBlocks, bodyWeight: {
    bodyWeightKg: session.bodyWeightKg, bodyWeightSource: session.bodyWeightSource,
    bodyWeightMeasurementId: session.bodyWeightMeasurementId, bodyWeightMeasuredAt: session.bodyWeightMeasuredAt,

  } } : { status: 'missing-exercise' };
};

export const toSessionExerciseInput = (exercise: SessionDraftExerciseSnapshot): SessionDraftExerciseInput => ({
  id: exercise.id,
  exerciseDefinitionId: exercise.exerciseDefinitionId,
  mergeRevision: exercise.mergeRevision ?? 0,
  name: exercise.name,
  ...incognitoFields(exercise),
  machineName: exercise.machineName,
  sourcePlanExerciseId: exercise.sourcePlanExerciseId ?? null,
      ...(exercise.sourcePlanUseId ? { sourcePlanUseId: exercise.sourcePlanUseId } : {}),
  sets: exercise.sets.map((set) => ({
    id: set.id,
    weightValue: set.weightValue,
    repsValue: set.repsValue,
    recordingMode: set.recordingMode,
    durationSec: set.durationSec,
    setType: set.setType,
    plannedWeightValue: set.plannedWeightValue,
    plannedRepsValue: set.plannedRepsValue,
    plannedSetType: set.plannedSetType,
    performanceStatus: set.performanceStatus,
    sourcePlanSetId: set.sourcePlanSetId ?? null,
        ...(set.sourcePlanUseId ? { sourcePlanUseId: set.sourcePlanUseId } : {}),
  })),
});

/**
 * Writes `exercise` into its session, or removes the exercise when `null` is
 * passed with its id. Throws `SessionExerciseDraftError` rather than recreate a
 * session or exercise that is gone (abandoned, deleted or removed elsewhere),
 * or write into a session whose status is no longer the one the page loaded
 * (an active session finished elsewhere is history, not a draft).
 */
export const saveSessionExerciseDraft = async (
  sessionId: string,
  change: {
    sessionExerciseId: string;
    mergeRevision?: number;
    exercise: SessionDraftExerciseSnapshot | null;
    // The status the page loaded the session with.
    sessionStatus: SessionGraphSnapshot['status'];
    editBaseline?: MergeWireEntity[];
  },
  client: SessionExerciseDraftClient = defaultSessionExerciseDraftClient
): Promise<SessionExerciseDraftLoad | undefined> => {
  const session = await client.loadSessionSnapshotById(sessionId);
  if (!session) throw new SessionExerciseDraftError('missing-session');
  if ((!isEditable(session) || session.status !== change.sessionStatus) && !change.editBaseline) {
    throw new SessionExerciseDraftError('not-editable');
  }
  const found = session.exercises.some((exercise) => exercise.id === change.sessionExerciseId);
  if (!found && !change.editBaseline) {
    throw new SessionExerciseDraftError('missing-exercise');
  }

  const exercises = session.exercises.flatMap((exercise) => {
    if (exercise.id !== change.sessionExerciseId) return [exercise];
    return change.exercise ? [change.exercise] : [];
  });
  if (!found && change.exercise) exercises.push(change.exercise);

  const targetIds = new Set(change.editBaseline?.filter(row => row.type === 'session_exercises' && row.id === change.sessionExerciseId)
    .map(row => row.id));
  const belongsToTarget = (row: MergeWireEntity) => row.type === 'sessions' ||
    (row.type === 'session_exercises' ? targetIds.has(row.id) : targetIds.has(String(row.fields.session_exercise_id)));
  const editBaseline = change.editBaseline && [
    ...change.editBaseline.filter(belongsToTarget),
    ...(session.editBaseline ?? []).filter(row => !belongsToTarget(row)),
  ];

  const graph = {
    sessionId: session.sessionId,
    gymId: session.gymId,
    startedAt: session.startedAt,
    sourcePlanId: session.sourcePlanId ?? null,
    sourcePlanUseId: session.sourcePlanUseId ?? null,
    editBaseline,
    mergeRevisions: {
      ...Object.fromEntries(session.exercises.map(exercise => [exercise.id, exercise.mergeRevision ?? 0])),
      [change.sessionExerciseId]: change.mergeRevision ?? change.exercise?.mergeRevision ?? 0,
    },
    exercises: exercises.map(toSessionExerciseInput),
  };
  if (change.sessionStatus === 'completed') {
    await client.persistCompletedSessionSnapshot({
      ...graph,
      completedAt: session.completedAt ?? session.startedAt,
    });
    return loadSessionExerciseDraft(sessionId, change.sessionExerciseId, client);
  }
  await client.persistSessionDraftSnapshot({ ...graph, status: 'active' });
  return loadSessionExerciseDraft(sessionId, change.sessionExerciseId, client);
};
