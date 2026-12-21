import { usePathname } from 'expo-router';
import { useEffect, useMemo, useRef, useSyncExternalStore } from 'react';
import { AppState, Keyboard, StyleSheet, View } from 'react-native';
import { useReducedMotion } from 'react-native-reanimated';

import { useTechniqueVideo } from '@/components/technique-video/playback-context';
import { loadSessionSnapshotById } from '@/src/data/session-drafts';
import { useExerciseCatalog } from '@/src/exercise-catalog/cache';
import { subscribeToExerciseCatalogInvalidation } from '@/src/exercise-catalog/invalidation';
import { useRootRouteAccess } from '@/src/navigation/root-route-access';
import { readAssignment } from '@/src/sprites/animations';
import { atAngle } from '@/src/sprites/character';
import { subscribeToLocalDataReset } from '@/src/sync/account-wipe';
import { subscribeToLocalWrites } from '@/src/sync/write-nudge';

import { useSpriteSettings, type SpriteSettings } from './use-sprite-settings';
import { WorkoutMiniOverlay } from './workout-mini-overlay';
import { discardWorkoutMiniSelection, stopWorkoutMiniCue, useWorkoutMiniSelection, type WorkoutMiniCue, type WorkoutMiniSelection } from './workout-mini-selection';

const subscribeAppState = (listener: () => void) => {
  const subscription = AppState.addEventListener('change', listener);
  return () => subscription.remove();
};
const isForeground = () => AppState.currentState === 'active';

// The host outlives screens. Scope WillShow to one visit so an interrupted
// opening without DidHide cannot hide both sprites on the next visit.
function keyboardStore(logger: string | null) {
  let visible = !!logger && Keyboard.isVisible();
  const subscribe = (notify: () => void) => {
    if (!logger) return () => {};
    const setVisible = (value: boolean) => {
      visible = value;
      notify();
    };
    visible = Keyboard.isVisible();
    const subscriptions = [
      Keyboard.addListener('keyboardWillShow', () => setVisible(true)),
      Keyboard.addListener('keyboardDidShow', () => setVisible(true)),
      Keyboard.addListener('keyboardDidHide', () => setVisible(false)),
    ];
    return () => subscriptions.forEach(subscription => subscription.remove());
  };
  return { subscribe, read: () => visible };
}

function useKeyboardVisible(logger: string | null) {
  const store = useMemo(() => keyboardStore(logger), [logger]);
  return useSyncExternalStore(store.subscribe, store.read, store.read);
}

/** A workout can finish or disappear while its logger is out of view. */
function useConfirmActiveSelection(selection: WorkoutMiniSelection, pathname: string, foreground: boolean) {
  const { accountRevision, exercise, sessionId } = selection;
  useEffect(() => {
    if (!foreground) return;
    let current = true;
    const owner = { accountRevision, exercise, sessionId };
    const inLogger = pathname === `/session/${sessionId}/exercise/${exercise?.id}`;
    const confirm = async () => {
      try {
        const session = await loadSessionSnapshotById(sessionId);
        if (!current) return;
        if (session?.status !== 'active' || session.deletedAt !== null) {
          discardWorkoutMiniSelection(owner, true);
        } else if (exercise && !session.exercises.some(row =>
          row.id === exercise.id && (inLogger || row.exerciseDefinitionId === exercise.definitionId))) {
          discardWorkoutMiniSelection(owner, false);
        }
      } catch {
        if (current) discardWorkoutMiniSelection(owner, true);
      }
    };
    const refresh = () => { void confirm(); };
    const stopWrites = subscribeToLocalWrites(refresh);
    // Committed pulls invalidate the catalogue even when only session rows changed.
    const stopPulls = subscribeToExerciseCatalogInvalidation(refresh);
    const stopReset = subscribeToLocalDataReset(() => discardWorkoutMiniSelection(owner, true));
    void confirm();
    return () => {
      current = false;
      stopWrites();
      stopPulls();
      stopReset();
    };
  }, [accountRevision, exercise, foreground, pathname, sessionId]);
}

export function WorkoutMiniHost() {
  const settings = useSpriteSettings();
  const selection = useWorkoutMiniSelection();
  return (settings.exerciseMode === 'mini' || settings.inUmarell) && selection?.accountRevision === settings.accountRevision
    ? <SelectedWorkoutMini key={selection.sessionId} selection={selection} settings={settings} />
    : null;
}

function SelectedWorkoutMini({ selection, settings }: {
  selection: WorkoutMiniSelection;
  settings: SpriteSettings;
}) {
  const pathname = usePathname();
  const access = useRootRouteAccess();
  const foreground = useSyncExternalStore(subscribeAppState, isForeground);
  const covered = useTechniqueVideo()?.coversOverlays;
  const reduced = useReducedMotion();
  const { exercises } = useExerciseCatalog();
  useConfirmActiveSelection(selection, pathname, foreground && access === 'app');

  const { cue, exercise, sessionId } = selection;
  const animation = exercises.find(item => item.id === exercise?.definitionId)?.spriteAnimation;
  const inLogger = !!exercise && pathname === `/session/${sessionId}/exercise/${exercise.id}`;
  const available = access === 'app' && inLogger && foreground && !covered;
  const keyboard = useKeyboardVisible(available ? pathname : null);
  const floating = settings.exerciseMode === 'mini';
  const assignment = readAssignment(animation);
  const floatingAnimation = assignment?.lift ?? null;
  const floatingAvailable = floating && available && floatingAnimation !== null;
  const matchingCue = cue?.animation === floatingAnimation && !(reduced && cue?.kind === 'rep') ? cue : null;
  const shownRep = useRef<WorkoutMiniCue | null>(null);
  useEffect(() => {
    if (cue && (!floatingAvailable || !matchingCue || (keyboard && shownRep.current === cue))) {
      stopWorkoutMiniCue(cue);
    }
    // A rep confirmed behind the keyboard can start after dismissal. A rep the
    // keyboard interrupts has already played and must not restart.
    if (!keyboard) shownRep.current = floatingAvailable && matchingCue?.kind === 'rep' ? matchingCue : null;
  }, [floatingAvailable, cue, keyboard, matchingCue]);
  const exerciseName = exercise?.name ?? '';
  return (
    <View pointerEvents="box-none" style={styles.overlay}>
      {floating && floatingAnimation && (
        <WorkoutMiniOverlay
          kind="floating"
          animation={floatingAnimation}
          character={atAngle(settings.character, assignment?.angle)}
          exerciseName={exerciseName}
          visible={floatingAvailable && !keyboard}
          cue={matchingCue}
          seed={exercise?.definitionId ?? ''}
          sessionId={sessionId}
          size={settings.miniSize}
        />
      )}
      {settings.inUmarell && (
        <WorkoutMiniOverlay
          kind="umarell"
          variant={settings.umarellStyle}
          exerciseName={exerciseName}
          visible={available && !keyboard}
          size={settings.umarellSize}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  overlay: { ...StyleSheet.absoluteFill, zIndex: 1 },
});
