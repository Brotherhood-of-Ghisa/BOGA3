import { useEffect } from 'react';
import { StyleSheet, View, useWindowDimensions } from 'react-native';
import { GestureDetector, useCompetingGestures, usePanGesture, useTapGesture } from 'react-native-gesture-handler';
import Animated, { runOnJS, useAnimatedStyle, useReducedMotion, useSharedValue } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { uiSpace } from '@/components/ui/tokens';
import { updatePreferences } from '@/src/preferences/hooks';
import { WORKOUT_MINI_SIZES, type WorkoutMiniSize } from '@/src/preferences/model';
import type { SpriteAnimation } from '@/src/sprites/animations';
import { activeRig, RIG_PRESETS, type SpriteCharacter } from '@/src/sprites/character';
import { SPRITE_FPS } from '@/src/sprites/clips';
import type { UmarellStyle } from '@/src/sprites/umarell';

import { BoGaRoutinePlayer, type BoGaCue } from './boga-routine-player';
import { useLongIdle } from './sprite-set-playback';
import { UmarellSprite } from './umarell-sprite';
import { useSpriteSettings } from './use-sprite-settings';
import { stopWorkoutMiniCue, type WorkoutMiniCue } from './workout-mini-selection';

// Reserve the app chrome above and the bottom tabs / workout actions below.
const HEADER_SPACE = 56;
const FOOTER_SPACE = 104;
const SET_FINISH_HOLD_MS = 1000;
const SET_FINISH_HOLD_FRAMES = (SET_FINISH_HOLD_MS * SPRITE_FPS) / 1000;
const MOVE_ACTIONS = [
  { name: 'moveTop', label: 'Move up' },
  { name: 'moveBottom', label: 'Move down' },
  { name: 'moveLeft', label: 'Move left' },
  { name: 'moveRight', label: 'Move right' },
  { name: 'resize', label: 'Change size' },
];
const SIZE_LABELS: Record<WorkoutMiniSize, string> = { 64: 'Small', 96: 'Medium', 128: 'Large' };

type Position = { x: number; y: number };

function clamp(value: number, low: number, high: number) {
  'worklet';
  return Math.max(low, Math.min(high, value));
}

export function WorkoutMiniOverlay(props: {
  exerciseName: string;
  visible: boolean;
  size: WorkoutMiniSize;
} & (
  { kind: 'floating'; animation: SpriteAnimation; character: SpriteCharacter; cue: WorkoutMiniCue | null; seed: string; sessionId: string } |
  { kind: 'umarell'; variant: UmarellStyle }
)) {
  const { exerciseName, visible, size } = props;
  const isUmarell = props.kind === 'umarell';
  const testID = isUmarell ? 'workout-umarell' : 'workout-mini';
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const left = insets.left + uiSpace.sm;
  const right = Math.max(left, width - insets.right - uiSpace.sm - size);
  const top = insets.top + HEADER_SPACE;
  const bottom = Math.max(top, height - insets.bottom - FOOTER_SPACE - size);
  const initialX = isUmarell ? left : right;
  const position = useSharedValue<Position | null>(null);
  const origin = useSharedValue<Position>({ x: 0, y: 0 });
  const resize = () => {
    const index = WORKOUT_MINI_SIZES.indexOf(size);
    const nextSize = WORKOUT_MINI_SIZES[(index + 1) % WORKOUT_MINI_SIZES.length];
    updatePreferences(isUmarell ? { umarellSize: nextSize } : { workoutMiniSize: nextSize });
  };

  const animation = useAnimatedStyle(() => {
    const point = position.get();
    return {
      transform: [
        { translateX: clamp(point?.x ?? initialX, left, right) },
        { translateY: clamp(point?.y ?? bottom, top, bottom) },
      ],
    };
  });
  const pan = usePanGesture({
    minDistance: 4,
    maxPointers: 1,
    onActivate: () => {
      'worklet';
      const point = position.get();
      origin.set({ x: clamp(point?.x ?? initialX, left, right), y: clamp(point?.y ?? bottom, top, bottom) });
    },
    onUpdate: ({ translationX, translationY }) => {
      'worklet';
      const start = origin.get();
      position.set({ x: clamp(start.x + translationX, left, right), y: clamp(start.y + translationY, top, bottom) });
    },
  });
  const doubleTap = useTapGesture({
    numberOfTaps: 2,
    maxDelay: 450,
    onActivate: () => {
      'worklet';
      runOnJS(resize)();
    },
  });
  const gesture = useCompetingGestures(pan, doubleTap);

  if (!visible) return null;
  // Move the native detector with its hit target.
  return (
    <Animated.View
      pointerEvents="box-none"
      style={[styles.target, { width: size, height: size }, animation]}
      testID={`${testID}-frame`}>
      <GestureDetector gesture={gesture}>
        <View
          accessible
          accessibilityActions={MOVE_ACTIONS}
          accessibilityLabel={`${isUmarell ? 'Umarell' : RIG_PRESETS[activeRig(props.character).build].name}, ${exerciseName}`}
          accessibilityValue={{ text: SIZE_LABELS[size] }}
          onAccessibilityAction={({ nativeEvent: { actionName } }) => {
            if (actionName === 'resize') {
              resize();
              return;
            }
            const point = position.get() ?? { x: initialX, y: bottom };
            position.set({
              x: actionName === 'moveLeft' ? left : actionName === 'moveRight' ? right : point.x,
              y: actionName === 'moveTop' ? top : actionName === 'moveBottom' ? bottom : point.y,
            });
          }}
          style={styles.artwork}
          testID={testID}>
          {isUmarell
            ? <UmarellSprite size={size} testID="workout-umarell-sprite" variant={props.variant} />
            : <FloatingRoutine key={props.animation} animation={props.animation} character={props.character} cue={props.cue} seed={props.seed} sessionId={props.sessionId} size={size} />}
        </View>
      </GestureDetector>
    </Animated.View>
  );
}

type FloatingProps = {
  animation: SpriteAnimation; character: SpriteCharacter; cue: WorkoutMiniCue | null; seed: string; sessionId: string; size: WorkoutMiniSize;
};

/** What the floating logger is playing, for tests: the completion, a set, or waiting. */
const floatingTestId = (cue: WorkoutMiniCue | null) => {
  if (cue?.kind === 'complete') return `workout-mini-${cue.outcome}-${cue.clip}`;
  return cue ? 'workout-mini-set' : 'workout-mini-idle';
};

/**
 * The floating logger through the routine player ([[sprites.workout-reactions]]):
 * a set's reps, the held final pose and the set reaction, or the completion
 * reaction, each bridged from the frame on screen; between sets it waits in
 * the lift's scene through the session's long idle ([[sprites.sleep]]),
 * stepping off equipment for its idle clips. A new cue or a touch wakes it. A set's end
 * stops its cue; the completion's end returns from the logger (with Reduce
 * Motion the logger's own timeout does, after the still).
 */
function FloatingRoutine({ animation, character, cue, seed, sessionId, size }: FloatingProps) {
  const reduced = useReducedMotion();
  const { routine, reactions } = useSpriteSettings();
  const { stage, wake, cueEnded } = useLongIdle(sessionId, true);
  const cueId = cue?.id;
  useEffect(() => {
    if (cueId !== undefined) wake();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cueId]);
  const reaction = cue && cue.clip;
  // A completion is its reaction alone; without a BoGa clip there is nothing to play.
  const routineCue: BoGaCue | undefined = cue?.kind === 'rep'
    ? { id: cue.id, reps: cue.reps, hold: SET_FINISH_HOLD_FRAMES, reaction }
    : cue && reaction ? { id: cue.id, reps: 0, reaction } : undefined;
  const end = (id: number, onEquipment: boolean) => {
    if (cue?.id !== id) return;
    cueEnded(onEquipment);
    if (cue.kind === 'rep') stopWorkoutMiniCue(cue);
    else if (!reduced) cue.onEnd();
  };
  // A touch on the character wakes it; its drag and double-tap still work.
  return (
    <View onTouchStart={wake} testID="workout-mini-wake">
      <BoGaRoutinePlayer
        character={character} idle={reactions.idle} cue={routineCue} lift={animation} onCueEnd={end} onEquipmentSec={routine.onEquipmentSec}
        rest={stage} seed={seed} size={size} testID={floatingTestId(cue)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  target: { position: 'absolute', top: 0, left: 0 },
  artwork: { flex: 1 },
});
