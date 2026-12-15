import { incognitoFields } from '@/src/data/session-inputs';
import type { RecordingMode } from '@/src/exercise-core/recording-mode';
import type { Session, SessionExercise, SessionSet } from '@/components/session-recorder/types';
import type { ExerciseBlockHistorySuggestedSet, SessionDraftSnapshot, SessionDraftExerciseInput } from '@/src/data';
import type { SessionInsightExerciseInput } from '@/src/session-insights';
import { defaultSessionSetType, formatSessionSetType, normalizeSessionSetType, type SessionSetTypeValue } from '@/src/data/set-types';
import { getDisplayEfforts } from '@/src/config/personal-effort';
import {
  canonicalizeSetValues,
  canonicalizeWeightForReps,
  hasValidActualValues,
  isConfirmedPerformedSet,
} from '@/src/exercise-calculations/set-semantics';
import { parseSetReps, parseSetWeight } from '@/src/exercise-calculations/parse';
import { formatCurrentDateTime } from '@/src/utils/local-time';

/**
 * The session model: the in-memory `Session` shape, its mapping to and from the
 * persisted draft, set/exercise factories, and the submit-time cleanup rules.
 * Pure; the session view writes the session tables through it.
 */

// Reads an active draft or a completed session graph alike.
export function mapDraftSnapshotToSession(
  snapshot: Pick<SessionDraftSnapshot, 'startedAt' | 'gymId' | 'exercises' | 'editBaseline'>
): Session {
  return {
    editBaseline: snapshot.editBaseline,
    mergeRevisions: Object.fromEntries(snapshot.exercises.map(exercise => [exercise.id, exercise.mergeRevision ?? 0])),
    dateTime: formatCurrentDateTime(snapshot.startedAt),
    locationId: snapshot.gymId,
    exercises: snapshot.exercises.map((exercise) => ({
      id: exercise.id,
      exerciseDefinitionId: exercise.exerciseDefinitionId,
      mergeRevision: exercise.mergeRevision ?? 0,
      name: exercise.name,
      ...incognitoFields(exercise),
      machineName: exercise.machineName ?? '',
      loadContext: exercise.loadContext,
      recordingMode: exercise.recordingMode,
      sourcePlanExerciseId: exercise.sourcePlanExerciseId ?? null,
      ...(exercise.sourcePlanUseId ? { sourcePlanUseId: exercise.sourcePlanUseId } : {}),
      sets: exercise.sets.map((set) => ({
        id: set.id,
        recordingMode: set.recordingMode,
        durationSec: set.durationSec,
        reps: set.repsValue,
        weight: set.weightValue,
        setType: normalizeSessionSetType(set.setType),
        plannedReps: set.plannedRepsValue ?? null,
        plannedWeight: set.plannedWeightValue ?? null,
        plannedSetType: normalizeSessionSetType(set.plannedSetType),
        performanceStatus: set.performanceStatus ?? null,
        sourcePlanSetId: set.sourcePlanSetId ?? null,
        ...(set.sourcePlanUseId ? { sourcePlanUseId: set.sourcePlanUseId } : {}),
      })),
    })),
  };
}

export const toPersistDraftExercises = (session: Session): SessionDraftExerciseInput[] =>
  session.exercises.map((exercise) => ({
    id: exercise.id,
    exerciseDefinitionId: exercise.exerciseDefinitionId,
    mergeRevision: exercise.mergeRevision ?? 0,
    name: exercise.name,
    ...incognitoFields(exercise),
    machineName: exercise.machineName || null,
    sourcePlanExerciseId: exercise.sourcePlanExerciseId ?? null,
      ...(exercise.sourcePlanUseId ? { sourcePlanUseId: exercise.sourcePlanUseId } : {}),
    sets: exercise.sets.map((set) => {
      const committedSet = canonicalizeSetValues(set);
      return {
        id: committedSet.id,
        recordingMode: committedSet.recordingMode,
        durationSec: committedSet.durationSec,
        repsValue: committedSet.reps,
        weightValue: committedSet.weight,
        setType: committedSet.setType,
        plannedRepsValue: committedSet.plannedReps,
        plannedWeightValue: committedSet.plannedWeight,
        plannedSetType: committedSet.plannedSetType,
        performanceStatus: committedSet.performanceStatus,
        sourcePlanSetId: set.sourcePlanSetId ?? null,
        ...(set.sourcePlanUseId ? { sourcePlanUseId: set.sourcePlanUseId } : {}),
      };
    }),
  }));

const canonicalizeSessionSetWeights = (session: Session): Session => {
  let sessionChanged = false;
  const exercises = session.exercises.map((exercise) => {
    let exerciseChanged = false;
    const sets = exercise.sets.map((set) => {
      const committedSet = canonicalizeSetValues(set);
      exerciseChanged = exerciseChanged || committedSet !== set;
      return committedSet;
    });

    if (!exerciseChanged) {
      return exercise;
    }

    sessionChanged = true;
    return { ...exercise, sets };
  });

  return sessionChanged ? { ...session, exercises } : session;
};

function createExerciseId(): string {
  return `exercise-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function createSetId(): string {
  return `set-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

type SetFieldName = keyof Pick<SessionSet, 'reps' | 'weight'>;

function createEmptySet(recordingMode: RecordingMode = 'reps'): SessionSet {
  return {
    id: createSetId(),
    reps: '',
    weight: '',
    recordingMode,
    durationSec: null,
    setType: defaultSessionSetType(undefined, getDisplayEfforts(), recordingMode),
    plannedReps: null,
    plannedWeight: null,
    plannedSetType: null,
    performanceStatus: 'unperformed',
  };
}

export function createPlannedSetFromSuggestedSet(set: ExerciseBlockHistorySuggestedSet): SessionSet {
  return {
    id: createSetId(),
    recordingMode: set.recordingMode,
    durationSec: set.durationSec,
    reps: '',
    weight: set.recordingMode === 'hold' ? set.weightValue : '',
    setType: set.recordingMode === 'hold' ? normalizeSessionSetType(set.setType) : null,
    plannedReps: set.repsValue,
    plannedWeight: set.weightValue,
    plannedSetType: normalizeSessionSetType(set.setType),
    performanceStatus: 'planned',
  };
}

// A blank field is not an error; anything else must parse (`parse.ts`).
const isNonNegativeDecimalInput = (value: string): boolean =>
  value.trim().length === 0 || parseSetWeight(value) !== null;

const isPositiveIntegerInput = (value: string): boolean =>
  value.trim().length === 0 || parseSetReps(value) !== null;

const hasSetFieldValidationError = (field: SetFieldName, value: string): boolean =>
  field === 'weight' ? !isNonNegativeDecimalInput(value) : !isPositiveIntegerInput(value);

type PlannedSetRowState = 'planned' | 'matched' | 'modified' | 'added';
type PlannedSetMatchMode = 'volume' | 'quality' | 'volume-and-quality';

const PLANNED_SET_MATCH_MODE: PlannedSetMatchMode = 'volume';

export const hasPlannedTarget = (set: SessionSet): boolean =>
  set.performanceStatus === 'planned' || set.plannedReps !== null || set.plannedWeight !== null || set.plannedSetType !== null;

const hasPerformedActual = (set: SessionSet): boolean => isConfirmedPerformedSet(set);

const plannedSetVolumeMatches = (set: SessionSet): boolean =>
  canonicalizeWeightForReps(set.weight, set.reps).trim() ===
    canonicalizeWeightForReps(set.plannedWeight ?? '', set.plannedReps ?? '').trim() &&
  set.reps.trim() === (set.plannedReps ?? '').trim();

const plannedSetQualityMatches = (set: SessionSet): boolean =>
  normalizeSessionSetType(set.setType) === normalizeSessionSetType(set.plannedSetType);

const plannedSetMatches = (
  set: SessionSet,
  matchMode: PlannedSetMatchMode = PLANNED_SET_MATCH_MODE
): boolean => {
  switch (matchMode) {
    case 'quality':
      return plannedSetQualityMatches(set);
    case 'volume-and-quality':
      return plannedSetVolumeMatches(set) && plannedSetQualityMatches(set);
    case 'volume':
      return set.recordingMode === 'hold' || plannedSetVolumeMatches(set);
  }
};

const getSetRowState = (set: SessionSet): PlannedSetRowState => {
  if (!hasPlannedTarget(set)) {
    return 'added';
  }

  if (set.performanceStatus === 'planned' || set.performanceStatus === 'skipped') {
    return 'planned';
  }

  if (!hasValidActualValues(set)) {
    return 'planned';
  }

  return plannedSetMatches(set) ? 'matched' : 'modified';
};

export const sessionHasInvalidSetValues = (session: Session): boolean =>
  session.exercises.some((exercise) =>
    exercise.sets.some(
      (set) =>
        getSetRowState(set) !== 'planned' &&
        (hasSetFieldValidationError('weight', set.weight) || hasSetFieldValidationError('reps', set.reps))
    )
  );

const toCompletedHistorySession = (session: Session): Session => ({
  ...session,
  exercises: session.exercises.map((exercise) => ({
    ...exercise,
    sets: exercise.sets.filter(hasPerformedActual).map((set) => ({
      ...set,
      plannedReps: null,
      plannedWeight: null,
      plannedSetType: null,
      performanceStatus: null,
    })),
  })),
});

export const toPersistCompletedExercises = (session: Session) =>
  toPersistDraftExercises(toCompletedHistorySession(session));

export function createExercise(exerciseDefinitionId: string, name: string, recordingMode: RecordingMode = 'reps'): SessionExercise {
  return {
    id: createExerciseId(),
    exerciseDefinitionId,
    name,
    machineName: '',
    recordingMode,
    sets: [createEmptySet(recordingMode)],
  };
}

function removeIncompleteSets(session: Session): { session: Session; removedSets: number } {
  let removedSets = 0;

  const exercises = session.exercises.map((exercise) => {
    const sets = exercise.sets.filter((set) => {
      if (hasPlannedTarget(set) && !hasValidActualValues(set)) {
        return true;
      }
      const isComplete = hasValidActualValues(set);
      if (!isComplete) {
        removedSets += 1;
      }
      return isComplete;
    });

    return {
      ...exercise,
      sets,
    };
  });

  return {
    session: {
      ...session,
      exercises,
    },
    removedSets,
  };
}

function removeUnconfirmedSets(session: Session): { session: Session; removedSets: number } {
  let removedSets = 0;

  const exercises = session.exercises.map((exercise) => ({
    ...exercise,
    sets: exercise.sets.filter((set) => {
      const isEnteredButUnconfirmed =
        set.performanceStatus === 'unperformed' && hasValidActualValues(set);
      if (isEnteredButUnconfirmed) {
        removedSets += 1;
        return false;
      }
      return true;
    }),
  }));

  return {
    session: {
      ...session,
      exercises,
    },
    removedSets,
  };
}

function removeExercisesWithNoSets(session: Session): { session: Session; removedExercises: number } {
  let removedExercises = 0;
  const exercises = session.exercises.filter((exercise) => {
    const hasSets = exercise.sets.length > 0;
    if (!hasSets) {
      removedExercises += 1;
    }
    return hasSets;
  });

  return {
    session: {
      ...session,
      exercises,
    },
    removedExercises,
  };
}

/**
 * Appends a historical plan as planned rows: onto the last exercise when it is
 * the same definition, otherwise as a new exercise with `createdExerciseId`.
 */
export const appendSuggestedPlan = (
  session: Session,
  exercise: { id: string; name: string; excludeFromGroups?: boolean },
  suggestedSets: ExerciseBlockHistorySuggestedSet[],
  createdExerciseId: string = createExerciseId()
): { session: Session; targetExerciseId: string } => {
  const plannedSets = suggestedSets.map(createPlannedSetFromSuggestedSet);
  const lastExercise = session.exercises[session.exercises.length - 1];

  // A repeat added today must never append to a legacy anonymous occurrence.
  if (lastExercise?.exerciseDefinitionId === exercise.id &&
      (exercise.excludeFromGroups ? lastExercise.shareIncognitoName : !lastExercise.excludeFromGroups)) {
    return {
      session: {
        ...session,
        exercises: session.exercises.map((candidate) =>
          candidate.id === lastExercise.id
            ? { ...candidate, sets: [...candidate.sets, ...plannedSets] }
            : candidate
        ),
      },
      targetExerciseId: lastExercise.id,
    };
  }

  const appended: SessionExercise = {
    id: createdExerciseId,
    ...(exercise.excludeFromGroups ? { excludeFromGroups: true, shareIncognitoName: true } : {}),
    exerciseDefinitionId: exercise.id,
    name: exercise.name,
    machineName: '',
    sets: plannedSets,
  };
  return {
    session: { ...session, exercises: [...session.exercises, appended] },
    targetExerciseId: createdExerciseId,
  };
};

export const getSetQualityDisplayLabel = (setType: SessionSetTypeValue): string =>
  formatSessionSetType(setType) ?? '•';

export const formatSetRepsLabel = (value: string | null | undefined): string => {
  const trimmed = (value ?? '').trim() || '0';
  return `${trimmed} ${trimmed === '1' ? 'rep' : 'reps'}`;
};

/** What one cleanup prompt removes; the copy is chosen from these counts. */
type SubmitCleanupCounts =
  | { step: 'unconfirmed-sets'; affectedCount: number }
  | { step: 'empty-sets-and-exercises'; incompleteSetCount: number; emptyExerciseCount: number };

type SubmitCleanupPrompt = SubmitCleanupCounts & { nextSession: Session };

export type SubmitCleanupResult =
  | { kind: 'prompt'; prompt: SubmitCleanupPrompt }
  | { kind: 'ready'; session: Session };

/**
 * One step of the submit cleanup: the next discard the user must confirm, or
 * the completed-history session once nothing is left to confirm. Confirming a
 * prompt runs this again on its `nextSession`.
 *
 * Entered-but-unconfirmed sets are asked about first, on their own, because
 * they discard values the lifter typed. Incomplete sets and the exercises left
 * with no sets are then removed together behind one prompt (decided
 * 2026-09-23 on device: one tidy-up, not two).
 */
export const nextSubmitCleanup = (candidate: Session): SubmitCleanupResult => {
  const committedSession = canonicalizeSessionSetWeights(candidate);
  const { session: withoutUnconfirmedSets, removedSets: removedUnconfirmedSets } =
    removeUnconfirmedSets(committedSession);
  if (removedUnconfirmedSets > 0) {
    return {
      kind: 'prompt',
      prompt: {
        step: 'unconfirmed-sets',
        affectedCount: removedUnconfirmedSets,
        nextSession: withoutUnconfirmedSets,
      },
    };
  }

  const { session: withoutIncompleteSets, removedSets: removedIncompleteSets } =
    removeIncompleteSets(committedSession);
  const completedHistorySession = toCompletedHistorySession(withoutIncompleteSets);
  const { session: withoutEmptyExercises, removedExercises } = removeExercisesWithNoSets(completedHistorySession);
  if (removedIncompleteSets > 0 || removedExercises > 0) {
    return {
      kind: 'prompt',
      prompt: {
        step: 'empty-sets-and-exercises',
        incompleteSetCount: removedIncompleteSets,
        emptyExerciseCount: removedExercises,
        nextSession: withoutEmptyExercises,
      },
    };
  }

  return { kind: 'ready', session: completedHistorySession };
};

export const SUBMIT_CLEANUP_CANCEL_LABEL = 'Go back to edit session';

const countOf = (count: number, noun: string) => `${count} ${noun}${count === 1 ? '' : 's'}`;

/** The confirmation copy for a submit cleanup prompt, shared by both recorders. */
export const describeSubmitCleanupPrompt = (
  prompt: SubmitCleanupCounts,
  mode: 'active' | 'completed-edit'
): { title: string; message: string; confirmLabel: string } => {
  const outcome = mode === 'completed-edit' ? 'save changes' : 'submit';
  if (prompt.step === 'unconfirmed-sets') {
    const count = prompt.affectedCount;
    return {
      title: 'Discard unconfirmed sets and submit?',
      message: `${countOf(count, 'set')} with entered values ${
        count === 1 ? 'is' : 'are'
      } not confirmed and will be discarded.`,
      confirmLabel: `Discard unconfirmed sets and ${outcome}`,
    };
  }

  const { incompleteSetCount, emptyExerciseCount } = prompt;
  if (emptyExerciseCount === 0) {
    return {
      title: 'Remove incomplete sets and submit?',
      message: `${countOf(incompleteSetCount, 'incomplete set')} missing reps or weight will be removed.`,
      confirmLabel: `Remove incomplete sets and ${outcome}`,
    };
  }
  if (incompleteSetCount === 0) {
    return {
      title: 'Remove exercises with no sets and submit?',
      message: `${countOf(emptyExerciseCount, 'exercise')} with no sets will be removed.`,
      confirmLabel: `Remove empty exercises and ${outcome}`,
    };
  }
  return {
    title: 'Remove incomplete sets and empty exercises?',
    message: `${countOf(incompleteSetCount, 'incomplete set')} missing reps or weight and ${countOf(
      emptyExerciseCount,
      'exercise'
    )} left with no sets will be removed.`,
    confirmLabel: `Remove and ${outcome}`,
  };
};

/** The session as `session-insights` reads it (records, muscle load). */
export const toSessionInsightExercises = (
  session: Session,
  currentExerciseNameByDefinitionId: ReadonlyMap<string, string>
): SessionInsightExerciseInput[] =>
  session.exercises.map((exercise, exerciseIndex) => ({
    id: exercise.id,
    orderIndex: exerciseIndex,
    loadContext: exercise.loadContext,
    exerciseDefinitionId: exercise.exerciseDefinitionId,
    exerciseName:
      currentExerciseNameByDefinitionId.get(exercise.exerciseDefinitionId) ?? exercise.name,
    sets: exercise.sets.map((set, setIndex) => ({
      id: set.id,
      orderIndex: setIndex,
      weightValue: set.weight,
      recordingMode: set.recordingMode,
      durationSec: set.durationSec,
      repsValue: set.reps,
      setType: set.setType,
      performanceStatus: set.performanceStatus,
    })),
  }));
