import { Tag } from '@/components/ui/tag';
import { personalCalculationContext } from '@/src/config/personal-effort';
import { useFocusEffect, useNavigation, useRouter, type Href } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  Text,
  type TextInputInstance,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useReducedMotion } from 'react-native-reanimated';

import { WorkoutWatchAudience } from '@/components/groups/workout-watch-audience';
import { EMPTY_SESSION_WEIGHT, isValidSessionWeight } from '@/src/bodyweight/weight-entry';
import { useBodyweightCalculationsEnabled } from '@/src/bodyweight/calculation-preference';
import { useOpenExerciseEditor } from '@/components/exercise-catalog/exercise-editor-request';
import { useLoggerTechniqueVideos } from '@/components/technique-video/logger-video-library';
import { RecordBand } from '@/components/session-detail';
import { Card } from '@/components/ui/card';
import { uiHairline } from '@/components/ui/edge';
import { FormError } from '@/components/ui/form-section';
import { Icon } from '@/components/ui/icon';
import { Notice } from '@/components/ui/notice';
import { ScreenScroll } from '@/components/ui/screen';
import { completePlanBlock, loadPlanBlockProgressStatus, skipPlanBlock } from '@/src/session-planner';
import { StatePanel } from '@/components/ui/state-panel';
import { useUiText, useUiTextTone } from '@/components/ui/text-roles';
import { makeStyles } from '@/components/ui/theme-context';
import { uiBorder, uiGeometry, uiSpace } from '@/components/ui/tokens';
import { nextSessionSetType, type SessionSetTypeValue } from '@/src/data/set-types';
import { useExerciseCatalog } from '@/src/exercise-catalog/cache';
import { useExerciseListPreferences } from '@/src/exercise-catalog/list-preferences';
import { resolveRestTimerSec } from '@/src/exercise-core/rest-timer';
import { useAccountLocalPreferenceState } from '@/src/preferences/hooks';
import { useGroupLinkingUserId } from '@/src/groups/use-group-exercise-linking';
import { AttachedNoteSheet } from '@/components/notes/attached-note-sheet';
import { exerciseHistoryHref, exerciseLinkHref, notesHref, progressHistoryHref } from '@/src/navigation/routes';
import { loadOwnBookGymId } from '@/src/data/exercise-session-facts';
import { exerciseHistoryOpeningGym } from '@/src/session-recorder/exercise-history-view';
import {
  addSet,
  buildSetRows,
  sessionRecordBlocks,
  commitSet,
  describeCompleteExercisePlan,
  dropSet,
   type ExercisePageSet,
  findCursorIndex,
  isPerformed,
  loggerValuesFor,
  confirmedSetSpriteMetrics,
  exercisePageBestOneRepMax,
  takesOneRepMaxRecord,
  planCompleteExercise,
  recordBandFor,
  toggleSetPerformed,
  updateLoggerValues,
} from '@/src/session-recorder/exercise-page-model';
import { recordBaselineOf } from '@/src/session-recorder/exercise-records';
import { buildExerciseSwitcherRows } from '@/src/session-recorder/exercise-switcher';
import { useSessionRestTimer } from '@/src/session-recorder/rest-timer';
import { recordLoggedSet } from '@/src/sprites/last-activity';
import { ExercisePageSprite, useExercisePageSpritePlayback, usePageSpriteAssignment } from '@/components/sprites/exercise-page-sprite';
import type { SessionDraftExerciseSnapshot } from '@/src/data/session-drafts';
import type { SessionExerciseDraftClient } from '@/src/session-recorder/session-exercise-draft';
import { useExerciseRecords, type LoadExerciseRecords } from '@/src/session-recorder/use-exercise-records';
import { useSessionExerciseDraft, type SessionExerciseMutationKind } from '@/src/session-recorder/use-session-exercise-draft';
import { RestTimerBar } from '@/components/session-recorder/rest-timer-bar';
import { useTitleBarTimer } from '@/components/session-recorder/title-bar-timer';
import { stopWorkoutMiniCue, useWorkoutMiniExercise, type WorkoutMiniCue } from '@/components/sprites/workout-mini-selection';
import { oneRmTier, setOutcome, tierOutcome } from '@/src/sprites/mood';

import {
  EffortSheet,
  ExerciseInjuryModals,
  ExerciseOptionsSheet,
  ExerciseSwitcherSheet,
} from './exercise-sheets';
import { ExerciseSwapSheet } from './exercise-swap-sheet';
import { ExercisePageLoading } from './exercise-page-loading';
import { ExerciseTopBar } from './exercise-top-bar';
import { RecordsPanel, type RecordsView } from './records-panel';
import { ExerciseSetRowItem } from './exercise-set-row-item';
import { InjuryBadge } from '@/components/injuries/injury-badge';
import { InjuryWarningBanner } from '@/components/injuries/injury-warning-banner';
import type { InjuryWarning } from '@/src/injuries/injury-warning-engine';
import {
  useSessionInjuryWarnings,
  type ExerciseWarningResult,
} from '@/src/injuries/use-session-injury-warnings';

export function resolveActiveWarning(warningResult: ExerciseWarningResult | null) {
  const active = warningResult?.activeWarning ?? null;
  if (!active || active.isDismissed) {
    return { activeWarning: active, isAcute: false, nonAcuteWarning: null };
  }
  const isAcute = active.severity === 'acute';
  return {
    activeWarning: active,
    isAcute,
    nonAcuteWarning: isAcute ? null : active,
  };
}

function renderInjuryBadge(
  warning: InjuryWarning | null,
  onPress: () => void
) {
  if (!warning) return undefined;
  return (
    <InjuryBadge
      onPress={onPress}
      severity={warning.severity}
      status={warning.injury.status}
      testID="exercise-page-injury-badge"
    />
  );
}

function ExerciseInjuryBanner({
  activeWarning,
  isAcute,
  sessionExerciseId,
  dismissWarning,
  onSwap,
}: {
  activeWarning: InjuryWarning | null;
  isAcute: boolean;
  sessionExerciseId: string;
  dismissWarning: (injuryId: string, exerciseId?: string) => void;
  onSwap: () => void;
}) {
  if (!isAcute || !activeWarning) return null;
  return (
    <InjuryWarningBanner
      onDismiss={() => dismissWarning(activeWarning.injury.id, sessionExerciseId)}
      onSwap={onSwap}
      testID="exercise-page-injury-banner"
      warning={activeWarning}
    />
  );
}

function removeExerciseAndGoBack(
  draft: { remove: () => Promise<unknown> },
  goBack: () => void,
  alertTitle: string,
  sourcePlanExerciseId?: string | null
) {
  if (sourcePlanExerciseId) {
    void skipPlanBlock(sourcePlanExerciseId).catch(() => {});
  }
  void draft
    .remove()
    .then(goBack)
    .catch((error: unknown) =>
      Alert.alert(alertTitle, error instanceof Error ? error.message : 'Nothing was changed.')
    );
}

function resolveRecordSession(
  exercise: SessionDraftExerciseSnapshot | null,
  draftState: { status: string; sessionBlocks?: any }
) {
  return exercise && draftState.status === 'ready' && draftState.sessionBlocks
    ? sessionRecordBlocks(exercise, draftState.sessionBlocks)
    : null;
}

function resolveSwitcherRows(
  exercise: SessionDraftExerciseSnapshot | null,
  draftState: { status: string; sessionBlocks?: any }
) {
  return exercise && draftState.status === 'ready' && draftState.sessionBlocks
    ? buildExerciseSwitcherRows(draftState.sessionBlocks, exercise)
    : [];
}

type ExercisePageScreenProps = {
  initialSetId?: string;
  sessionId: string;
  sessionExerciseId: string;
  // Injected by tests; production uses the session repositories.
  draftClient?: SessionExerciseDraftClient;
  loadRecords?: LoadExerciseRecords;
};

type OpenSheet =
  | 'none'
  | 'technique-videos'
  | 'effort'
  | 'options'
  | 'swap'
  | 'switcher'
  | 'injury'
  | 'injury-substitution'
  | 'skip'
  | 'note';

const LOAD_ERROR_MESSAGES = {
  'ai-controlled': 'AI is logging this session. Take over logging in Session options to edit.',
  'control-unconfirmed': 'Session control is not confirmed. Retry the handoff in Session options.',
  'missing-session': 'This session no longer exists.',
  'not-editable': 'This session was deleted, so its sets cannot be edited here.',
  'missing-exercise': 'This exercise is no longer in the session.',
  'load-failed': 'The exercise could not be loaded.',
} as const;

/** The records panel filters to the current gym only under that preference. */
const isGymFiltered = (scope: string, gymId: string | null): boolean => scope === 'current-gym' && gymId !== null;

/** A completed session is edited in place (history, not a draft). */
const isCompletedEdit = (state: { status: string; sessionStatus?: string }): boolean =>
  state.status === 'ready' && state.sessionStatus === 'completed';

const notifyIfSetConfirmed = (
  previous: ExercisePageSet[],
  next: ExercisePageSet[],
  setId: string,
  onConfirmed: (set: ExercisePageSet, sets: ExercisePageSet[]) => void,
): void => {
  const before = previous.find((set) => set.id === setId);
  const after = next.find((set) => set.id === setId);
  if (before && after && !isPerformed(before) && isPerformed(after)) {
    onConfirmed(after, next);
  }
};

/** The inline words for one typed block-resolution result, against the
 * block state the page already knows. */
const blockResolutionNotice = (status: string, knownStatus: 'pending' | 'resolved' | null): string => {
  if (status === 'completed') return 'Block completed. It no longer counts as waiting.';
  if (status === 'not-resolvable') {
    return knownStatus === 'pending'
      ? 'Finish one planned set first: confirm a set the block planned.'
      : 'This block is already resolved.';
  }
  return "Couldn't complete the block. Try again.";
};

// Until the session view (step 5) is the entry point, a page opened without
// history (a deep link) has nothing to go back to; Train is the training hub.
const FALLBACK_BACK_ROUTE = '/train' as Href;
const MINI_COMPLETION_STILL_MS = 2000;
// Artwork owns the normal exit; this allows for the keyboard to clear first and
// for the longest BoGa completion, which steps off its equipment (about 5.3 s).
export const MINI_COMPLETION_TIMEOUT_MS = 6000;
type CompletionAttempt = { cue?: WorkoutMiniCue; timer?: ReturnType<typeof setTimeout> };

/**
 * The exercise page: one page per session
 * exercise, the set list with the in-place logger, and two exits — Back leaves
 * set states untouched, `Complete exercise` resolves the sets still waiting.
 * The same page edits an exercise of a completed session (opened from the
 * session view's completed edit); its records then leave that session out.
 */
const consumablePlanSourceId = (exercise: { sourcePlanUseId?: string | null; sourcePlanExerciseId?: string | null } | null | undefined) =>
  exercise?.sourcePlanUseId ? null : exercise?.sourcePlanExerciseId ?? null;

function IncognitoTag({ visible }: { visible?: boolean }) {
  return visible ? <View style={{ alignSelf: 'flex-start' }}><Tag label="Incognito" /></View> : null;
}

export function ExercisePageScreen({
  initialSetId,
  sessionId,
  sessionExerciseId,
  draftClient,
  loadRecords,
}: ExercisePageScreenProps) {
  const styles = useStyles();
  const text = useUiText();
  const tone = useUiTextTone();
  const router = useRouter();
  const navigation = useNavigation<{ setParams: (params: { sessionExerciseId: string }) => void }>();
  const switching = useRef(false);
  const bodyweightCalculationsEnabled = useBodyweightCalculationsEnabled();
  const [, setPreferenceFocusRevision] = useState(0);
  useFocusEffect(useCallback(() => {
    setPreferenceFocusRevision((value) => value + 1);
  }, []));
  const groupLinkingUserId = useGroupLinkingUserId();
  const draft = useSessionExerciseDraft({
    sessionId,
    sessionExerciseId,
    client: draftClient,
  });
  const exercise = draft.state.status === 'ready' ? draft.state.exercise : null;
  const isCompletedSession = isCompletedEdit(draft.state);
  const catalog = useExerciseCatalog();
  const editingExercise = exercise
    ? (catalog.exercises.find((candidate) => candidate.id === exercise.exerciseDefinitionId) ?? null)
    : null;
  const [recordsRevision, setRecordsRevision] = useState(0);
  const openExerciseEditor = useOpenExerciseEditor();
  // The editor page opens over this one, which stays mounted beneath it.
  const openEditor = () => {
    setOpenSheet('none');
    if (!editingExercise) return;
    openExerciseEditor({
      exerciseDefinitionId: editingExercise.id,
      onSaved: (saved) => {
        // Review may have converted sets outside this page's draft. Reload
        // them before any graph autosave can write the older values back.
        void draft.reload().then(loaded => {
          setRecordsRevision(value => value + 1);
          if (loaded) draft.update((current) => ({ ...current, name: saved.name }), 'structural');
        });
      },
    });
  };
  const currentGymId = draft.state.status === 'ready' ? draft.state.gymId : null;
  const [listPreferences] = useExerciseListPreferences();
  const { values: trainingPreferences, accountRevision } = useAccountLocalPreferenceState();
  const miniExercise = useWorkoutMiniExercise(
    sessionId, sessionExerciseId, draft.state, accountRevision, editingExercise?.spriteAnimation,
  );
  const restTimer = useSessionRestTimer(sessionId, {
    defaultDurationSec: resolveRestTimerSec(editingExercise?.restTimerSec, trainingPreferences.restTimerDurationSec),
    defaultRepeatingIntervalSec: trainingPreferences.repeatingTimerIntervalSec,
    autoStart: trainingPreferences.restTimerAutoStart,
    isActiveSession: !isCompletedSession,
  });
  const timerHost = useTitleBarTimer(restTimer, trainingPreferences.timerInTitleBar);
  const spriteAssignment = usePageSpriteAssignment(exercise?.exerciseDefinitionId ?? null, !isCompletedSession);
  const spriteLift = spriteAssignment?.lift ?? null;
  const spritePlayback = useExercisePageSpritePlayback(
    spriteLift, exercise?.exerciseDefinitionId ?? null, sessionId,
  );
  const isFilteredByGym = isGymFiltered(listPreferences.pastRecordsGymScope, currentGymId);
  const records = useExerciseRecords(
    exercise?.exerciseDefinitionId ?? null,
    loadRecords,
    isCompletedSession ? sessionId : null,
    {
      scope: listPreferences.pastRecordsGymScope,
      currentGymId,
      // Not a filter: this session's gym picks a split exercise's bucket.
      sessionId,
    },
    JSON.stringify([recordsRevision, editingExercise?.bodyweightContribution, editingExercise?.loadInputMode])
  );

  const [recordsExpanded, setRecordsExpanded] = useState(false);
  const [recordsView, setRecordsView] = useState<RecordsView>('records');
  const [openSheet, setOpenSheet] = useState<OpenSheet>('none');
  const techniqueVideos = useLoggerTechniqueVideos(sessionId, {
    userId: groupLinkingUserId,
    exerciseId: exercise?.exerciseDefinitionId ?? null,
    visible: openSheet === 'technique-videos',
    open: () => setOpenSheet('technique-videos'),
    dismiss: () => setOpenSheet('none'),
  });
  const { getWarningForExercise, dismissWarning } = useSessionInjuryWarnings(sessionId);

  const warningResult = exercise
    ? getWarningForExercise({
        id: sessionExerciseId,
        exerciseDefinitionId: exercise.exerciseDefinitionId,
        name: exercise.name,
      })
    : null;
  const { activeWarning, isAcute, nonAcuteWarning } = resolveActiveWarning(warningResult);

  // `null` follows the cursor: the logger sits on the first set not performed.
  const [openSetId, setOpenSetId] = useState<string | null>(initialSetId ?? null);
  const [isCompleting, setIsCompleting] = useState(false);
  const reducedMotion = useReducedMotion();
  const completionAttempt = useRef<CompletionAttempt | null>(null);
  const cancelCompletion = useCallback(() => {
    const attempt = completionAttempt.current;
    if (!attempt) return;
    clearTimeout(attempt.timer);
    if (attempt.cue) stopWorkoutMiniCue(attempt.cue);
    completionAttempt.current = null;
    setIsCompleting(false);
  }, []);
  useFocusEffect(useCallback(() => cancelCompletion, [cancelCompletion]));
  const [blockNotice, setBlockNotice] = useState<string | null>(null);
  // The sourced card's block state: Complete block is offered while the
  // block is still pending, never after it is resolved.
  const [blockStatus, setBlockStatus] = useState<'pending' | 'resolved' | null>(null);
  const weightInputRef = useRef<TextInputInstance>(null);

  // The sourced card's block state decides whether Complete block is
  // offered at all: a block that is already resolved never offers it again.
  const sourcePlanExerciseId = consumablePlanSourceId(exercise);
  useEffect(() => {
    if (sourcePlanExerciseId === null) {
      return;
    }
    let cancelled = false;
    void loadPlanBlockProgressStatus(sourcePlanExerciseId).then((status) => {
      if (cancelled) return;
      // Settled asynchronously, so the effect never sets state synchronously.
      setBlockStatus(status === 'pending' ? 'pending' : status === 'not-found' ? null : 'resolved');
    });
    return () => {
      cancelled = true;
    };
  }, [sourcePlanExerciseId]);

  const goBack = useCallback(() => {
    cancelCompletion();
    if (router.canGoBack()) router.back();
    else router.replace(FALLBACK_BACK_ROUTE);
  }, [cancelCompletion, router]);

  // Swap the route's params in place, never navigate: a stack replace waits
  // for the sheet's native modal to finish dismissing and then slides the new
  // page in (about a second on device), while new params re-key the page at
  // once. The history is untouched, so Back still returns to the session in
  // one step. Pending edits are saved first, exactly as leaving the page does.
  // A failed save stays on the page with its error, as every other exit does;
  // a second pick while the save is in flight is ignored. `navigation` targets
  // this route even if focus moves during the save.
  const switchExercise = (targetId: string) => {
    setOpenSheet('none');
    if (targetId === sessionExerciseId || switching.current) return;
    cancelCompletion();
    switching.current = true;
    void draft.flush().then((saved) => {
      switching.current = false;
      if (saved) navigation.setParams({ sessionExerciseId: targetId });
    });
  };

  const sets = useMemo(() => exercise?.sets ?? [], [exercise]);
  const bodyWeight = draft.state.status === 'ready' ? draft.state.bodyWeight : EMPTY_SESSION_WEIGHT;
  const loadContext = personalCalculationContext(
    bodyweightCalculationsEnabled,
    editingExercise ? {
      bodyweightContribution: editingExercise.bodyweightContribution,
      loadInputMode: editingExercise.loadInputMode,
    } : null,
    isValidSessionWeight(bodyWeight) ? bodyWeight : null,
  );
  const baseline = records.status === 'ready'
    ? recordBaselineOf(records.summary.records) : null;
  const recordSession = resolveRecordSession(exercise, draft.state);
  const rows = buildSetRows(sets, baseline, loadContext, recordSession);
  const switcherRows = resolveSwitcherRows(exercise, draft.state);
  const recordLines = recordBandFor(sets, baseline, loadContext, recordSession);
  const cursorIndex = findCursorIndex(sets);
  const openSet =
    sets.find((set) => set.id === openSetId) ?? (cursorIndex !== null ? sets[cursorIndex] : undefined);
  const loggerValues = openSet ? loggerValuesFor(openSet) : null;

  const applyDraftUpdate = useCallback(
    (
      recipe: (exercise: SessionDraftExerciseSnapshot) => SessionDraftExerciseSnapshot,
      kind: SessionExerciseMutationKind,
    ) => {
      draft.update(recipe, kind);
    },
    [draft]
  );

  const updateSets = useCallback(
    (recipe: (current: typeof sets) => typeof sets, kind: SessionExerciseMutationKind) =>
      applyDraftUpdate((current) => {
        const nextSets = recipe(current.sets);
        return nextSets === current.sets ? current : { ...current, sets: nextSets };
      }, kind),
    [applyDraftUpdate]
  );

  const swapExercise = (picked: { id: string; name: string }) => {
    cancelCompletion();
    applyDraftUpdate(
      current => ({ ...current, exerciseDefinitionId: picked.id, name: picked.name }),
      'structural'
    );
  };

  const onChangeLogger = (values: { weightValue?: string; repsValue?: string; durationSec?: number | null }) => {
    spritePlayback.wake();
    if (!openSet) return;
    updateSets((current) => updateLoggerValues(current, openSet.id, values), 'text');
  };

  const onSelectEffort = (setType: SessionSetTypeValue) => {
    spritePlayback.wake();
    setOpenSheet('none');
    if (!openSet) return;
    updateSets((current) => updateLoggerValues(current, openSet.id, { setType }), 'structural');
  };

  const onSetConfirmed = (set: ExercisePageSet, nextSets: ExercisePageSet[]) => {
    restTimer.onSetConfirmed();
    // A set reacts only when it took the 1RM record ([[sprites.workout-reactions]]); the Bottom sprite replays it.
    const outcome = setOutcome(takesOneRepMaxRecord(nextSets, set.id, baseline, loadContext, recordSession));
    recordLoggedSet(sessionId, { setId: set.id, outcome });
    if (!spriteLift && !miniExercise.playsSets) return;
    const played = { reps: confirmedSetSpriteMetrics(set, loadContext).reps, outcome };
    if (spriteLift) spritePlayback.confirm(played);
    else if (!completionAttempt.current) miniExercise.playSet(played);
  };

  const onCommit = () => {
    if (!openSet || !loggerValues) return;
    Keyboard.dismiss();
    const next = commitSet(sets, openSet.id, loggerValues);
    updateSets(() => next, 'structural');
    notifyIfSetConfirmed(sets, next, openSet.id, onSetConfirmed);
    setOpenSetId(null);
  };

  const onToggle = (setId: string) => {
    spritePlayback.wake();
    const next = toggleSetPerformed(sets, setId);
    if (next === null) {
      setOpenSetId(setId);
      return;
    }
    updateSets(() => next, 'structural');
    notifyIfSetConfirmed(sets, next, setId, onSetConfirmed);
    if (setId === openSet?.id) setOpenSetId(null);
  };

  const onAddSet = () => {
    spritePlayback.wake();
    cancelCompletion();
    const next = addSet(sets, undefined, trainingPreferences.displayEfforts, editingExercise?.recordingMode ?? exercise?.recordingMode ?? 'reps');
    const added = next[next.length - 1];
    updateSets(() => next, 'structural');
    setOpenSetId(added?.id ?? null);
    // Ready to overwrite the copied weight.
    requestAnimationFrame(() => weightInputRef.current?.focus());
  };

  /**
   * Swipe right on the in-progress set (`ux-rules.md` "Swipes on the exercise page"):
   * confirm it and move on — the same write as the tick. On the last set, the deterministic
   * continuation is Add set: the fresh row opens in the logger with the
   * copied values and the weight focused. Invalid values change nothing.
   */
  const onSwipeRight = (setId: string) => {
    spritePlayback.wake();
    Keyboard.dismiss();
    const isTargetOpen = openSet?.id === setId;
    const target = sets.find((s) => s.id === setId);
    if (!target) return;
    const committed = commitSet(sets, setId, loggerValuesFor(target));
    if (committed === sets) return;
    const addsSet = sets[sets.length - 1]?.id === setId;
    if (addsSet) cancelCompletion();
    notifyIfSetConfirmed(sets, committed, setId, onSetConfirmed);
    if (!addsSet) {
      updateSets(() => committed, 'structural');
      if (isTargetOpen) setOpenSetId(null);
      return;
    }
    const next = addSet(committed, undefined, trainingPreferences.displayEfforts, editingExercise?.recordingMode ?? exercise?.recordingMode ?? 'reps');
    updateSets(() => next, 'structural');
    setOpenSetId(next[next.length - 1]?.id ?? null);
    requestAnimationFrame(() => weightInputRef.current?.focus());
  };

  /**
   * Swipe left on any set (`ux-rules.md` "Swipes on the exercise page"):
   * drop it (`dropSet`) — the row is removed, planned or ad-hoc, confirmed or
   * not, and the logger falls back to the cursor. Never navigates.
   */
  const onSwipeLeft = (setId: string) => {
    spritePlayback.wake();
    Keyboard.dismiss();
    const next = dropSet(sets, setId);
    if (next === sets) return;
    updateSets(() => next, 'structural');
    if (!next.some((set) => set.id === setId)) setOpenSetId(null);
  };

  const finishComplete = async (nextSets: typeof sets) => {
    if (completionAttempt.current) return;
    const attempt: CompletionAttempt = {};
    completionAttempt.current = attempt;
    setIsCompleting(true);
    updateSets(() => nextSets, 'structural');
    const outcome = await draft.flushOutcome();
    if (completionAttempt.current !== attempt) return;
    const onEnd = () => {
      if (completionAttempt.current === attempt) goBack();
    };
    // The session's best working-set 1RM against the 1RM record ([[sprites.workout-reactions]]).
    const reaction = tierOutcome(oneRmTier(exercisePageBestOneRepMax(nextSets, loadContext, recordSession), baseline?.oneRepMax ?? null));
    const cue = outcome === 'saved' ? miniExercise.playCompletion({ outcome: reaction, onEnd }) : null;
    if (cue) {
      attempt.cue = cue;
      attempt.timer = setTimeout(onEnd, reducedMotion ? MINI_COMPLETION_STILL_MS : MINI_COMPLETION_TIMEOUT_MS);
      return;
    }
    if (outcome === 'failed') cancelCompletion();
    else goBack();
  };

  const onComplete = () => {
    Keyboard.dismiss();
    const plan = planCompleteExercise(sets);
    if (!plan.needsConfirmation) {
      void finishComplete(plan.nextSets);
      return;
    }
    Alert.alert('Complete exercise?', describeCompleteExercisePlan(plan), [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Complete',
        style: 'destructive',
        onPress: () => void finishComplete(plan.nextSets),
      },
    ]);
  };

  const leaveMiniExercise = () => {
    miniExercise.clear();
    goBack();
  };

  const performSkip = () => {
    cancelCompletion();
    setOpenSheet('none');
    removeExerciseAndGoBack(draft, leaveMiniExercise, 'Could not skip', exercise?.sourcePlanExerciseId);
  };

  const onRemove = () => {
    setOpenSheet('none');
    if (!exercise) return;
    Alert.alert(
      'Remove from session?',
      `${exercise.name} and its ${sets.length} ${sets.length === 1 ? 'set' : 'sets'} will be removed from this session.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Remove',
          style: 'destructive',
          onPress: () => {
            cancelCompletion();
            removeExerciseAndGoBack(draft, leaveMiniExercise, 'Could not remove');
          },
        },
      ]
    );
  };

  // This exercise's notes. Pending edits are written first, as for Link.
  const onOpenNotes = () => {
    setOpenSheet('none');
    if (!exercise) return;
    const { exerciseDefinitionId } = exercise;
    void draft.flush().then((saved) => {
      if (saved) router.push(notesHref(exerciseDefinitionId));
    });
  };

  /**
   * Exercise history, opened on the gym [[gym.view-filter]] names
   * (`exerciseHistoryOpeningGym`). Pending edits are written first, so a
   * completed session being edited lists as it reads; a failed save stays on
   * the page with its save error, as Link does. A failed read says so rather
   * than opening on the wrong gym.
   */
  const onOpenHistory = () => {
    setOpenSheet('none');
    if (!exercise) return;
    const { exerciseDefinitionId } = exercise;
    void draft.flush()
      .then(async (saved) => {
        if (!saved) return;
        const ownBookGymId = await loadOwnBookGymId(exerciseDefinitionId, currentGymId);
        router.push(exerciseHistoryHref(exerciseDefinitionId, exerciseHistoryOpeningGym({
          ownBookGymId,
          scope: listPreferences.pastRecordsGymScope,
          currentGymId,
        })));
      })
      .catch((error: unknown) =>
        Alert.alert('Could not open history', error instanceof Error ? error.message : 'Try again.'));
  };

  /**
   * Complete block: the sourced card's explicit resolution — the only
   * operation that advances the plan block, never attachment or confirming
   * alone. A refusal (no confirmed source-derived set yet) says so inline
   * and the recorder stays open.
   */
  const onCompleteBlock = () => {
    setOpenSheet('none');
    const sourceId = exercise?.sourcePlanExerciseId;
    if (!sourceId) return;
    void completePlanBlock(sourceId).then((result) => {
      if (result.status === 'completed') {
        setBlockStatus('resolved');
      }
      setBlockNotice(blockResolutionNotice(result.status, blockStatus));
    });
  };

  if (draft.state.status !== 'ready' || !exercise) {
    return (
      <SafeAreaView edges={['top']} style={styles.screen}>
        <ExerciseTopBar onBack={goBack} title="" />
        {draft.state.status === 'error' ? (
          <StatePanel kind="error" testID="exercise-page-state" title={LOAD_ERROR_MESSAGES[draft.state.reason]} />
        ) : (
          <ExercisePageLoading />
        )}
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView edges={['top', 'bottom']} style={styles.screen} testID="exercise-page">
      <ExerciseTopBar
        injuryBadge={renderInjuryBadge(nonAcuteWarning, () => setOpenSheet('injury'))}
        onBack={goBack}
        onOpenOptions={() => {
          if (Platform.OS === 'android') Keyboard.dismiss();
          setOpenSheet('options');
        }}
        onOpenSwitcher={() => setOpenSheet('switcher')}
        onToggleRestTimer={restTimer.toggleForSession}
        restTimerActive={restTimer.isActive}
        titleBarTimer={timerHost.titleBarTimer}
        title={exercise.name}
      />
      {timerHost.cardVisible ? (
        <RestTimerBar
          onAdjust={restTimer.adjust}
          onCollapse={timerHost.collapseCard}
          onDismiss={restTimer.dismiss}
          onResetRepeating={restTimer.resetRepeating}
          onRestart={restTimer.restart}
          onSwitchMode={restTimer.switchMode}
          onToggleRepeating={restTimer.toggleRepeating}
          sprite={spriteLift === null}
          view={restTimer.view}
        />
      ) : null}
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={styles.body}>
        {/* Page gutter: the target's 14 snaps to `md` 12, the same inset as a
            card's content, so page and card share one rhythm. */}
        <ScreenScroll gutter="md" keyboardShouldPersistTaps="handled" onTouchStart={spritePlayback.wake} testID="exercise-page-scroll">
          <IncognitoTag visible={exercise.excludeFromGroups} />
          {!isCompletedSession ? (
            <WorkoutWatchAudience key={sessionId} sessionId={sessionId} startedAtMs={draft.state.startedAt.getTime()} />
          ) : null}
          {!(sets.length > 0 ? sets.every(set => set.recordingMode === 'hold') :
            (editingExercise?.recordingMode ?? exercise.recordingMode) === 'hold') ? <RecordsPanel
            dateFormat={listPreferences.dateFormat}
            expanded={recordsExpanded}
            isFilteredByGym={isFilteredByGym}
            onOpenProgress={() =>
              router.push(progressHistoryHref({ exerciseDefinitionId: exercise.exerciseDefinitionId }))
            }
            onSelectView={setRecordsView}
            onToggleExpanded={() => setRecordsExpanded((current) => !current)}
            state={records}
            view={recordsView}
          /> : null}
          <ExerciseInjuryBanner
            activeWarning={activeWarning}
            dismissWarning={dismissWarning}
            isAcute={isAcute}
            onSwap={() => setOpenSheet('injury-substitution')}
            sessionExerciseId={sessionExerciseId}
          />
          <Card testID="exercise-set-list">
            {blockNotice ? (
              <Notice live message={blockNotice} testID="exercise-block-notice" tone="neutral" />
            ) : null}
            <RecordBand lines={recordLines} placement="header" testID="exercise-record-band" />
            <View testID="exercise-set-list-rows">
              {rows.map((row, index) => (
                <ExerciseSetRowItem
                  allSets={sets}
                  index={index}
                  key={row.id}
                  loadContext={loadContext}
                  loggerValues={loggerValues}
                  nextSessionSetType={(setType) => nextSessionSetType(setType, trainingPreferences.displayEfforts)}
                  onChangeLogger={onChangeLogger}
                  onCommit={onCommit}
                  onCycleEffort={onSelectEffort}
                  onOpenEffort={() => { spritePlayback.wake(); setOpenSheet('effort'); }}
                  onOpenRow={(id) => { spritePlayback.wake(); setOpenSetId(id); }}
                  onSwipeLeft={onSwipeLeft}
                  onSwipeRight={onSwipeRight}
                  onToggleRow={onToggle}
                  openSetId={openSet?.id ?? null}
                  row={row}
                  weightInputRef={weightInputRef}
                />
              ))}
            </View>
            <Pressable
              accessibilityRole="button"
              onPress={onAddSet}
              style={({ pressed }) => [
                styles.addSet,
                rows.length > 0 ? styles.addSetDivider : null,
                pressed ? styles.pressed : null,
              ]}
              testID="exercise-add-set">
              <Icon name="plus" size="xs" />
              <Text allowFontScaling={false} style={[text.label, tone.ink]}>Add set</Text>
            </Pressable>
          </Card>
          {draft.saveError ? (
            <FormError message={`Not saved: ${draft.saveError}`} testID="exercise-save-error" textRole="body" />
          ) : null}
          {/* In the scroll, after the set list — not a pinned footer, which
              cost a row of screen above the keyboard on every set. */}
          <ExercisePageSprite angle={spriteAssignment?.angle} key={spriteLift} lift={spriteLift} playback={spritePlayback} />
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ busy: isCompleting }}
            disabled={isCompleting}
            onPress={onComplete}
            style={({ pressed }) => [styles.complete, pressed ? styles.completePressed : null]}
            testID="exercise-complete">
            <Text allowFontScaling={false} style={[text.label, tone.page]}>Complete exercise</Text>
          </Pressable>
        </ScreenScroll>
      </KeyboardAvoidingView>

      <EffortSheet
        onDismiss={() => setOpenSheet('none')}
        onSelect={onSelectEffort}
        selected={loggerValues?.setType ?? null}
        visible={openSheet === 'effort'}
      />
      <ExerciseOptionsSheet
        exerciseName={exercise.name}
        onCompleteBlock={
          sourcePlanExerciseId !== null && blockStatus !== 'resolved' ? onCompleteBlock : undefined
        }
        onDismiss={() => setOpenSheet('none')}
        onDismissed={techniqueVideos.onOptionsDismissed}
        onEdit={() => { void draft.flush().then(saved => { if (saved) openEditor(); }); }}
        onLink={
          !exercise.excludeFromGroups && groupLinkingUserId && exercise.exerciseDefinitionId
            ? () => {
                setOpenSheet('none');
                // Pending edits are written before the Link screen opens, so
                // linking mid-session cannot race the autosave debounce and
                // the session is left exactly as it reads.
                void draft.flush().then((saved) => {
                  if (saved) router.push(exerciseLinkHref(exercise.exerciseDefinitionId));
                });
              }
            : undefined
        }
        onOpenHistory={onOpenHistory}
        onOpenNotes={onOpenNotes}
        onAddNote={() => setOpenSheet('note')}
        onOpenTechniqueVideos={techniqueVideos.onOpen}
        onReportInjury={() => setOpenSheet('injury')}
        onSkip={() => setOpenSheet('skip')}
        onRemove={onRemove}
        onSwap={() => setOpenSheet('swap')}
        visible={openSheet === 'options'}
      />
      {techniqueVideos.sheet}
      <AttachedNoteSheet
        onDismiss={() => setOpenSheet('none')}
        sessionId={sessionId}
        target={{ kind: 'exercise', exerciseId: exercise.exerciseDefinitionId, exerciseName: exercise.name }}
        visible={openSheet === 'note'}
      />
      <ExerciseInjuryModals
        editingExercise={editingExercise}
        exercise={exercise}
        onPerformSkip={performSkip}
        onSwapExercise={swapExercise}
        openSheet={openSheet}
        setOpenSheet={setOpenSheet}
      />
      <ExerciseSwitcherSheet
        onDismiss={() => setOpenSheet('none')}
        onOpenSession={() => {
          setOpenSheet('none');
          goBack();
        }}
        onSelect={switchExercise}
        rows={switcherRows}
        visible={openSheet === 'switcher'}
      />
      <ExerciseSwapSheet
        currentExerciseDefinitionId={exercise.exerciseDefinitionId}
        onDismiss={() => setOpenSheet('none')}
        onSelect={(picked) => {
          setOpenSheet('none');
          swapExercise(picked);
        }}
        visible={openSheet === 'swap'}
      />
    </SafeAreaView>
  );
}

const useStyles = makeStyles((roles) => ({
  screen: {
    flex: 1,
    backgroundColor: roles.paper,
  },
  body: {
    flex: 1,
  },
  addSet: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: uiSpace.xs,
    minHeight: uiGeometry.tapTarget,
    backgroundColor: roles.inset,
  },
  addSetDivider: {
    borderTopWidth: uiBorder.width,
    borderTopColor: roles.ruleSoft,
  },
  pressed: {
    backgroundColor: roles.inset,
  },
  // An outline, not a second `accent`: the logger's tick is the screen's one
  // primary (`design-language.md` §5).
  complete: {
    minHeight: uiGeometry.tapTarget,
    alignItems: 'center',
    justifyContent: 'center',
    // On the page, below the card: drawn in the page's ink.
    ...uiHairline(roles, { shape: 'control', tone: 'pageInk' }),
  },
  completePressed: {
    backgroundColor: roles.paper,
  },
}));
