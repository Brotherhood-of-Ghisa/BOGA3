import { StyleSheet, View, useWindowDimensions } from 'react-native';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import Animated, { useAnimatedStyle, useSharedValue } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { uiSpace } from '@/components/ui/tokens';
import type { SpriteCharacter } from '@/src/sprites/character';
import type { CardClipId } from '@/src/sprites/clips';

import { SpriteView } from './sprite-view';

const SIZE = 64;
// Reserve the app chrome above and the bottom tabs / workout actions below.
const HEADER_SPACE = 56;
const FOOTER_SPACE = 104;
const MOVE_ACTIONS = [
  { name: 'moveTop', label: 'Move up' },
  { name: 'moveBottom', label: 'Move down' },
  { name: 'moveLeft', label: 'Move left' },
  { name: 'moveRight', label: 'Move right' },
];

type Position = { x: number; y: number };

function clamp(value: number, low: number, high: number) {
  'worklet';
  return Math.max(low, Math.min(high, value));
}

export function WorkoutMiniOverlay({ character, clip, exerciseName, exerciseId }: {
  character: SpriteCharacter;
  clip: CardClipId | null;
  exerciseName: string;
  exerciseId?: string;
}) {
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const left = insets.left + uiSpace.sm;
  const right = Math.max(left, width - insets.right - uiSpace.sm - SIZE);
  const top = insets.top + HEADER_SPACE;
  const bottom = Math.max(top, height - insets.bottom - FOOTER_SPACE - SIZE);
  const position = useSharedValue<Position | null>(null);
  const origin = useSharedValue<Position>({ x: 0, y: 0 });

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

  if (!clip) return null;
  return (
    <View pointerEvents="box-none" style={styles.overlay}>
      <GestureDetector gesture={pan}>
        <Animated.View
          accessible
          accessibilityActions={MOVE_ACTIONS}
          accessibilityLabel={`Workout Mini, ${exerciseName}`}
          onAccessibilityAction={({ nativeEvent: { actionName } }) => {
            const point = position.get() ?? { x: right, y: bottom };
            position.set({
              x: actionName === 'moveLeft' ? left : actionName === 'moveRight' ? right : point.x,
              y: actionName === 'moveTop' ? top : actionName === 'moveBottom' ? bottom : point.y,
            });
          }}
          style={[styles.target, animation]}
          testID="workout-mini">
          <SpriteView character={character} clip={clip} loop playKey={exerciseId} size={SIZE} />
        </Animated.View>
      </GestureDetector>
    </View>
  );
}

const styles = StyleSheet.create({
  overlay: { ...StyleSheet.absoluteFill, zIndex: 1 },
  target: { position: 'absolute', top: 0, left: 0, width: SIZE, height: SIZE },
});
