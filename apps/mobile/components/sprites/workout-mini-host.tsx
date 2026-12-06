import { usePathname } from 'expo-router';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { AppState, Keyboard } from 'react-native';

import { useTechniqueVideo } from '@/components/technique-video/playback-context';
import { loadSessionSnapshotById } from '@/src/data/session-drafts';
import { useExerciseCatalog } from '@/src/exercise-catalog/cache';
import { subscribeToExerciseCatalogInvalidation } from '@/src/exercise-catalog/invalidation';
import { useRootRouteAccess } from '@/src/navigation/root-route-access';
import { isSpriteAnimation } from '@/src/sprites/animations';
import { cardClipId } from '@/src/sprites/clips';
import { subscribeToLocalDataReset } from '@/src/sync/account-wipe';
import { subscribeToLocalWrites } from '@/src/sync/write-nudge';

import { useSpriteSettings, type SpriteSettings } from './use-sprite-settings';
import { WorkoutMiniOverlay } from './workout-mini-overlay';
import { discardWorkoutMiniSelection, useWorkoutMiniSelection, type WorkoutMiniSelection } from './workout-mini-selection';

const subscribeAppState = (listener: () => void) => {
  const subscription = AppState.addEventListener('change', listener);
  return () => subscription.remove();
};
const isForeground = () => AppState.currentState === 'active';

// The exercise picker is a native stack modal; in-route sheets register their own cover.
const PICKER_PATH = /^\/session\/[^/]+\/add-exercise$/;
const LOGGER_PATH = /^\/session\/[^/]+\/exercise\/[^/]+$/;

function useKeyboardVisible() {
  const [visible, setVisible] = useState(() => Keyboard.isVisible());
  useEffect(() => {
    const subscriptions = [
      Keyboard.addListener('keyboardWillShow', () => setVisible(true)),
      Keyboard.addListener('keyboardDidShow', () => setVisible(true)),
      Keyboard.addListener('keyboardDidHide', () => setVisible(false)),
    ];
    return () => subscriptions.forEach(subscription => subscription.remove());
  }, []);
  return visible;
}

/** A workout can finish or disappear while its logger is out of view. */
function useConfirmActiveSelection(selection: WorkoutMiniSelection, pathname: string, foreground: boolean) {
  useEffect(() => {
    if (!foreground) return;
    let current = true;
    const { exercise, sessionId } = selection;
    const inLogger = pathname === `/session/${sessionId}/exercise/${exercise?.id}`;
    const confirm = async () => {
      try {
        const session = await loadSessionSnapshotById(sessionId);
        if (!current) return;
        if (session?.status !== 'active' || session.deletedAt !== null) {
          discardWorkoutMiniSelection(selection, true);
        } else if (exercise && !session.exercises.some(row =>
          row.id === exercise.id && (inLogger || row.exerciseDefinitionId === exercise.definitionId))) {
          discardWorkoutMiniSelection(selection, false);
        }
      } catch {
        if (current) discardWorkoutMiniSelection(selection, true);
      }
    };
    const refresh = () => { void confirm(); };
    const stopWrites = subscribeToLocalWrites(refresh);
    // Committed pulls invalidate the catalogue even when only session rows changed.
    const stopPulls = subscribeToExerciseCatalogInvalidation(refresh);
    const stopReset = subscribeToLocalDataReset(() => discardWorkoutMiniSelection(selection, true));
    void confirm();
    return () => {
      current = false;
      stopWrites();
      stopPulls();
      stopReset();
    };
  }, [foreground, pathname, selection]);
}

export function WorkoutMiniHost() {
  const settings = useSpriteSettings();
  const selection = useWorkoutMiniSelection();
  return settings.inMini && selection?.accountRevision === settings.accountRevision
    ? <SelectedWorkoutMini key={selection.sessionId} selection={selection} character={settings.character} />
    : null;
}

function SelectedWorkoutMini({ selection, character }: {
  selection: WorkoutMiniSelection;
  character: SpriteSettings['character'];
}) {
  const pathname = usePathname();
  const access = useRootRouteAccess();
  const foreground = useSyncExternalStore(subscribeAppState, isForeground);
  const keyboard = useKeyboardVisible();
  const covered = useTechniqueVideo()?.coversOverlays;
  const { exercises } = useExerciseCatalog();
  useConfirmActiveSelection(selection, pathname, foreground && access === 'app');

  const { exercise, sessionId } = selection;
  const animation = exercises.find(item => item.id === exercise?.definitionId)?.spriteAnimation;
  const otherLogger = LOGGER_PATH.test(pathname) && pathname !== `/session/${sessionId}/exercise/${exercise?.id}`;
  const hidden = access !== 'app' || !foreground || keyboard || covered || otherLogger ||
    PICKER_PATH.test(pathname) || pathname === `/completed-session/${sessionId}`;
  return (
    <WorkoutMiniOverlay
      character={character}
      clip={!hidden && isSpriteAnimation(animation) ? cardClipId(animation, 'rep') : null}
      exerciseName={exercise?.name ?? ''}
      exerciseId={exercise?.id}
    />
  );
}
