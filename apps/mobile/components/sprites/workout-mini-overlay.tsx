import { StyleSheet, View, useWindowDimensions } from 'react-native';
import { GestureDetector, useCompetingGestures, usePanGesture, useTapGesture } from 'react-native-gesture-handler';
import Animated, { runOnJS, useAnimatedStyle, useSharedValue } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { uiSpace } from '@/components/ui/tokens';
import { updatePreferences } from '@/src/preferences/hooks';
import { WORKOUT_MINI_SIZES, type WorkoutMiniSize } from '@/src/preferences/model';
import type { SpriteCharacter } from '@/src/sprites/character';
import type { ClipId } from '@/src/sprites/clips';

import { SpriteView } from './sprite-view';

// Reserve the app chrome above and the bottom tabs / workout actions below.
const HEADER_SPACE = 56;
const FOOTER_SPACE = 104;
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

export function WorkoutMiniOverlay({ character, clip, exerciseName, exerciseId, size }: {
  character: SpriteCharacter;
  clip: ClipId | null;
  exerciseName: string;
  exerciseId?: string;
  size: WorkoutMiniSize;
}) {
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const left = insets.left + uiSpace.sm;
  const right = Math.max(left, width - insets.right - uiSpace.sm - size);
  const top = insets.top + HEADER_SPACE;
  const bottom = Math.max(top, height - insets.bottom - FOOTER_SPACE - size);
  const position = useSharedValue<Position | null>(null);
  const origin = useSharedValue<Position>({ x: 0, y: 0 });
  const resize = () => {
    const index = WORKOUT_MINI_SIZES.indexOf(size);
    updatePreferences({ workoutMiniSize: WORKOUT_MINI_SIZES[(index + 1) % WORKOUT_MINI_SIZES.length] });
  };

  const animation = useAnimatedStyle(() => {
    const point = position.get();
    return {
      transform: [
        { translateX: clamp(point?.x ?? right, left, right) },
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
      origin.set({ x: clamp(point?.x ?? right, left, right), y: clamp(point?.y ?? bottom, top, bottom) });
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

  if (!clip) return null;
  return (
    <View pointerEvents="box-none" style={styles.overlay}>
      <GestureDetector gesture={gesture}>
        <Animated.View
          accessible
          accessibilityActions={MOVE_ACTIONS}
          accessibilityLabel={`Workout Mini, ${exerciseName}`}
          accessibilityValue={{ text: SIZE_LABELS[size] }}
          onAccessibilityAction={({ nativeEvent: { actionName } }) => {
            if (actionName === 'resize') {
              resize();
              return;
            }
            const point = position.get() ?? { x: right, y: bottom };
            position.set({
              x: actionName === 'moveLeft' ? left : actionName === 'moveRight' ? right : point.x,
              y: actionName === 'moveTop' ? top : actionName === 'moveBottom' ? bottom : point.y,
            });
          }}
          style={[styles.target, { width: size, height: size }, animation]}
          testID="workout-mini">
          <SpriteView character={character} clip={clip} loop playKey={exerciseId} size={size} />
        </Animated.View>
      </GestureDetector>
    </View>
  );
}

const styles = StyleSheet.create({
  overlay: { ...StyleSheet.absoluteFill, zIndex: 1 },
  target: { position: 'absolute', top: 0, left: 0 },
});
