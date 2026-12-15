import { useBodyWeightContextRevision } from '@/src/bodyweight/use-context-revision';
import { useFocusEffect, useNavigation } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { AppState } from 'react-native';

import { EMPTY_SESSION_WEIGHT, type ResolvedSessionWeight } from '@/src/bodyweight/as-of';
import type { SessionDraftExerciseSnapshot, SessionGraphSnapshot } from '@/src/data/session-drafts';
import { WorkoutChangesSavedForReview } from '@/src/data/session-edit-baseline';
import type { MergeWireEntity } from '@/src/exercise-core/merge-types';

import { createDraftAutosaveController } from './draft-autosave';
import { createSessionRecorderLifecycleHelpers } from './lifecycle-helpers';
import {
  defaultSessionExerciseDraftClient,
  loadSessionExerciseDraft,
  saveSessionExerciseDraft,
  type SessionExerciseDraftClient,
  type SessionBlock,
  type SessionExerciseDraftLoadError,
} from './session-exercise-draft';

/**
 * The exercise page's persistence: loads one session exercise and keeps it
 * saved with the recorder's own autosave controller and lifecycle helpers —
 * the same debounce, structural writes, background/blur flushes and
 * flush-on-dispose — so the two screens cannot drift on when a draft is saved.
 */

export type SessionExerciseDraftState =
  | { status: 'loading' }
  | { status: 'error'; reason: SessionExerciseDraftLoadError | 'load-failed' }
  | {
      status: 'ready';
      exercise: SessionDraftExerciseSnapshot;
      // A completed session is edited in place (history, not a draft).
      sessionStatus: SessionGraphSnapshot['status'];
      startedAt: Date;
      bodyWeight: ResolvedSessionWeight;
      gymId: string | null;
      sessionBlocks: SessionBlock[];
    };

// `text`: typing, saved after the debounce. `structural`: a commit, toggle,
// add, swap or complete, saved at once.
export type SessionExerciseMutationKind = 'text' | 'structural';
type ExerciseDraftSaveOutcome = 'saved' | 'saved-for-review' | 'failed';

export type UseSessionExerciseDraft = {
  state: SessionExerciseDraftState;
  // The last save failure, cleared by the next successful save.
  saveError: string | null;
  update: (
    recipe: (exercise: SessionDraftExerciseSnapshot) => SessionDraftExerciseSnapshot,
    kind: SessionExerciseMutationKind
  ) => void;
  // A committed save or a change preserved for review lets the caller leave.
  flush: () => Promise<boolean>;
  flushOutcome: () => Promise<ExerciseDraftSaveOutcome>;
  // Removes the exercise from its session. Pending edits are dropped.
  remove: () => Promise<void>;
  reload: () => Promise<boolean>;
  setBodyWeight: (snapshot: ResolvedSessionWeight) => void;
};

const describeSaveError = (error: unknown) =>
  error instanceof Error ? error.message : 'Changes could not be saved.';

// What the autosave controller writes, kept outside React state so the
// controller — created once, on first render — always writes the latest.
type ExerciseDraftLive = {
  exercise: SessionDraftExerciseSnapshot | null;
  sessionStatus: SessionGraphSnapshot['status'];
  startedAt: Date;
  bodyWeight: ResolvedSessionWeight;
  gymId: string | null;
  sessionBlocks: SessionBlock[];
  editBaseline?: MergeWireEntity[];
  saveOutcome: ExerciseDraftSaveOutcome;
  mounted: boolean;
};

const createExerciseDraftPersistence = ({
  sessionId,
  sessionExerciseId,
  client,
  setSaveError,
  setState,
}: {
  sessionId: string;
  sessionExerciseId: string;
  client: SessionExerciseDraftClient;
  setSaveError: (message: string | null) => void;
  setState: (state: SessionExerciseDraftState) => void;
}) => {
  const live: ExerciseDraftLive = {
    exercise: null,
    sessionStatus: 'active',
    startedAt: new Date(0),
    bodyWeight: { ...EMPTY_SESSION_WEIGHT },
    gymId: null,
    sessionBlocks: [],
    saveOutcome: 'saved',
    mounted: true,
  };
  const reloadPreserved = async () => {
    const prior = live.exercise;
    try {
      const result = await loadSessionExerciseDraft(sessionId, sessionExerciseId, client);
      if (!live.mounted || prior !== live.exercise) return;
      if (result.status === 'ready') {
        Object.assign(live, result);
        setState(result);
      } else {
        live.exercise = null;
        setState({ status: 'error', reason: result.status });
      }
    } catch (error) {
      if (live.mounted) setSaveError(describeSaveError(error));
    }
  };
  const autosave = createDraftAutosaveController({
    persistDraft: async () => {
      const exercise = live.exercise;
      if (!exercise) return;
      const result = await saveSessionExerciseDraft(
        sessionId,
        { sessionExerciseId, exercise, sessionStatus: live.sessionStatus, editBaseline: live.editBaseline },
        client
      );
      live.saveOutcome = 'saved';
      if (result?.status === 'ready' && live.exercise === exercise) {
        live.exercise = result.exercise;
        live.editBaseline = result.editBaseline;
        live.sessionBlocks = result.sessionBlocks;
        if (live.mounted) setState(result);
      }
      if (live.mounted) setSaveError(null);
    },
    onError: (error) => {
      live.saveOutcome = error instanceof WorkoutChangesSavedForReview ? 'saved-for-review' : 'failed';
      if (live.mounted) setSaveError(describeSaveError(error));
      if (live.saveOutcome === 'saved-for-review') void reloadPreserved();
    },
  });
  return {
    live: live as Readonly<ExerciseDraftLive>,
    setLive: (patch: Partial<ExerciseDraftLive>) => {
      Object.assign(live, patch);
    },
    autosave,
    lifecycle: createSessionRecorderLifecycleHelpers(autosave),
  };
};

export const useSessionExerciseDraft = ({
  sessionId,
  sessionExerciseId,
  client = defaultSessionExerciseDraftClient,
}: {
  sessionId: string;
  sessionExerciseId: string;
  client?: SessionExerciseDraftClient;
}): UseSessionExerciseDraft => {
  const [state, setState] = useState<SessionExerciseDraftState>({
    status: 'loading',
  });
  const [saveError, setSaveError] = useState<string | null>(null);
  const navigation = useNavigation();
  const [{ live, setLive, autosave, lifecycle }] = useState(() =>
    createExerciseDraftPersistence({ sessionId, sessionExerciseId, client, setSaveError, setState })
  );

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (nextState) => {
      void lifecycle.onAppStateChange(nextState);
    });
    return () => subscription.remove();
  }, [lifecycle]);

  useEffect(
    () => () => {
      setLive({ mounted: false });
      void lifecycle.onRouteChange();
      void autosave.dispose({ flushDirty: true });
    },
    [autosave, lifecycle, setLive]
  );

  // Leaving the page writes pending edits before the screen goes, so the
  // session view it returns to reads them.
  useEffect(() => {
    if (!navigation || typeof navigation.addListener !== 'function') return;
    let replaying = false;
    return (navigation as any).addListener('beforeRemove', (event: any) => {
      if (replaying || !autosave.isDirty()) return;
      event.preventDefault();
      void autosave.flushNow().finally(() => {
        replaying = true;
        navigation.dispatch(event.data.action);
      });
    });
  }, [autosave, navigation]);

  const update = useCallback<UseSessionExerciseDraft['update']>(
    (recipe, kind) => {
      const current = live.exercise;
      if (!current) return;
      const next = recipe(current);
      if (next === current) return;
      setLive({ exercise: next });
      setState({ status: 'ready', exercise: next, sessionStatus: live.sessionStatus, startedAt: live.startedAt, bodyWeight: live.bodyWeight, gymId: live.gymId, sessionBlocks: live.sessionBlocks });
      if (kind === 'text') {
        autosave.markTextMutation();
      } else {
        void autosave.markStructuralMutation();
      }
    },
    [autosave, live, setLive]
  );

  const flushOutcome = useCallback(async () => {
    await autosave.flushNow();
    return live.saveOutcome;
  }, [autosave, live]);
  const flush = useCallback(async () => (await flushOutcome()) !== 'failed', [flushOutcome]);

  const remove = useCallback(async () => {
    await autosave.dispose({ flushDirty: false });
    await saveSessionExerciseDraft(
      sessionId,
      { sessionExerciseId, exercise: null, mergeRevision: live.exercise?.mergeRevision ?? 0, sessionStatus: live.sessionStatus,
        editBaseline: live.editBaseline },
      client
    );
  }, [autosave, client, live, sessionExerciseId, sessionId]);

  const setBodyWeight = useCallback((snapshot: ResolvedSessionWeight) => {
    setLive({ bodyWeight: snapshot });
    setState(current => current.status === 'ready' ? { ...current, bodyWeight: snapshot } : current);
  }, [setLive]);
  const datedWeightRevision = useBodyWeightContextRevision();
  const reload = useCallback(async () => {
    if (!await flush()) return false;
    const prior = live.exercise;
    try {
    const result = await loadSessionExerciseDraft(sessionId, sessionExerciseId, client);
    if (!live.mounted || prior !== live.exercise) return false;
    if (result.status === 'ready') {
      setLive({ exercise: result.exercise, editBaseline: result.editBaseline,
        sessionStatus: result.sessionStatus, startedAt: result.startedAt, bodyWeight: result.bodyWeight, gymId: result.gymId, sessionBlocks: result.sessionBlocks });
      setState({ status: 'ready', exercise: result.exercise, sessionStatus: result.sessionStatus, startedAt: result.startedAt, bodyWeight: result.bodyWeight, gymId: result.gymId, sessionBlocks: result.sessionBlocks });
    } else {
      setLive({ exercise: null });
      setState({ status: 'error', reason: result.status });
    }
    return result.status === 'ready';
    } catch (error) {
      if (live.mounted) { setState({ status: 'error', reason: 'load-failed' }); setSaveError(describeSaveError(error)); }
      return false;
    }
  }, [client, flush, live, sessionExerciseId, setLive, sessionId]);
  useFocusEffect(useCallback(() => {
    void reload();
    return () => { void lifecycle.onScreenBlur(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- A committed timeline change must reload the focused projection.
  }, [lifecycle, reload, datedWeightRevision]));
  return { state, saveError, update, flush, flushOutcome, remove, reload, setBodyWeight };
};
