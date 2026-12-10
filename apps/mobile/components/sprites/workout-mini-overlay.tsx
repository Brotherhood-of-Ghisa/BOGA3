import { useEffect, useLayoutEffect, useState } from 'react';
import { StyleSheet, View, useWindowDimensions } from 'react-native';
import { GestureDetector, useCompetingGestures, usePanGesture, useTapGesture } from 'react-native-gesture-handler';
import Animated, { ReduceMotion, runOnJS, useAnimatedStyle, useReducedMotion, useSharedValue, withTiming } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { G } from 'react-native-svg';

import { uiSpace } from '@/components/ui/tokens';
import { updatePreferences } from '@/src/preferences/hooks';
import { WORKOUT_MINI_SIZES, type WorkoutMiniSize } from '@/src/preferences/model';
import { BACK_SQUAT_ANIMATION, KETTLEBELL_SWING_ANIMATION, LYING_FACE_PULL_ANIMATION, isBoGaAnimation, type SpriteAnimation } from '@/src/sprites/animations';
import type { SpriteCharacter } from '@/src/sprites/character';
import { cardClipId, clipById } from '@/src/sprites/clips';
import { isImportedReaction } from '@/src/sprites/reaction-artwork';
import type { UmarellStyle } from '@/src/sprites/umarell';

import { ExerciseRepSprite, SetReactionMarks, exerciseRepReactionPlacement } from './exercise-rep-sprite';
import { KettlebellSwingSprite } from './kettlebell-swing-sprite';
import { PickUpBarSprite, ReactionSprite, type SquatBar } from './reaction-sprite';
import { SpriteView } from './sprite-view';
import { UmarellSprite } from './umarell-sprite';
import { useSpriteSettings } from './use-sprite-settings';
import { WorkoutMiniIdle } from './workout-mini-idle';
import { stopWorkoutMiniCue, type WorkoutMiniCue } from './workout-mini-selection';

// Reserve the app chrome above and the bottom tabs / workout actions below.
const HEADER_SPACE = 56;
const FOOTER_SPACE = 104;
const COMPLETION_FADE_MS = 120;
const SET_FINISH_HOLD_MS = 1000;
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
  { kind: 'geezer'; animation: SpriteAnimation; character: SpriteCharacter; cue: WorkoutMiniCue | null } |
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
          accessibilityLabel={`${isUmarell ? 'Umarell' : 'Geezer'}, ${exerciseName}`}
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
            : <GeezerArtwork animation={props.animation} character={props.character} cue={props.cue} size={size} />}
        </View>
      </GestureDetector>
    </Animated.View>
  );
}

function GeezerArtwork({ animation, character, cue, size }: {
  animation: SpriteAnimation; character: SpriteCharacter; cue: WorkoutMiniCue | null; size: WorkoutMiniSize;
}) {
  const { reactions } = useSpriteSettings();
  const reduced = useReducedMotion();
  const completion = cue?.kind === 'complete' ? cue : null;
  const rep = cue?.kind === 'rep' ? cue : completion?.previousRep;
  const backSquat = animation === BACK_SQUAT_ANIMATION;
  const [barPosition, setBarPosition] = useState(0);
  // A new cue can interrupt either direction of the rack transition.
  const bar = backSquat && reactions.exerciseIdle ? { position: barPosition, setPosition: setBarPosition } : undefined;
  const customIdle = isBoGaAnimation(animation) ? reactions.idle !== null : reactions.exerciseIdle != null;
  const fade = !!completion && !reduced && (!!rep || customIdle);
  const progress = useSharedValue(0);
  useLayoutEffect(() => {
    progress.set(fade ? withTiming(1, { duration: COMPLETION_FADE_MS, reduceMotion: ReduceMotion.System }) : 0);
  }, [fade, progress]);
  const outgoing = useAnimatedStyle(() => ({ opacity: fade ? 1 - progress.get() : 1 }));
  const incoming = useAnimatedStyle(() => ({ opacity: fade ? progress.get() : 1 }));

  return (
    <>
      {(!completion || fade) && (
        <Animated.View key={rep?.id ?? 'idle'} style={[StyleSheet.absoluteFill, outgoing]}>
          {rep
            ? <WorkoutMiniRepSprite bar={bar} character={character} cue={rep} paused={fade} size={size} />
            : <WorkoutMiniIdle animation={animation} bar={bar} character={character} paused={fade} size={size} />}
        </Animated.View>
      )}
      {completion && (
        <Animated.View key={completion.id} style={[StyleSheet.absoluteFill, incoming]} testID={fade ? 'geezer-completion-fade' : undefined}>
          <WorkoutMiniCompletionSprite bar={bar} character={character} cue={completion} reduced={reduced} size={size} />
        </Animated.View>
      )}
    </>
  );
}

function WorkoutMiniCompletionSprite({ bar, character, cue, reduced, size }: {
  bar?: SquatBar;
  character: SpriteCharacter;
  cue: Extract<WorkoutMiniCue, { kind: 'complete' }>;
  reduced: boolean;
  size: WorkoutMiniSize;
}) {
  const { clip, outcome } = cue;
  const artwork = { character, size, onEnd: reduced ? undefined : cue.onEnd, testID: `workout-mini-${outcome}-${clip}` };
  return isImportedReaction(clip)
    ? <ReactionSprite {...artwork} afterSquat={cue.animation === BACK_SQUAT_ANIMATION} bar={bar} clip={clip} />
    : <SpriteView {...artwork} clip={clip} />;
}

function WorkoutMiniRepSprite({ bar, character, cue, paused, size }: {
  bar?: SquatBar; character: SpriteCharacter; cue: Extract<WorkoutMiniCue, { kind: 'rep' }>; paused: boolean; size: WorkoutMiniSize;
}) {
  const [loaded, setLoaded] = useState(!bar?.position);
  const [finished, setFinished] = useState(false);
  useEffect(() => {
    if (!finished || paused) return;
    const hold = setTimeout(() => stopWorkoutMiniCue(cue), SET_FINISH_HOLD_MS);
    return () => clearTimeout(hold);
  }, [cue, finished, paused]);

  if (bar && !loaded) return <PickUpBarSprite bar={bar} character={character} onEnd={() => setLoaded(true)} paused={paused} size={size} />;

  // Hold the current artwork's exact final frame for the set reaction.
  const artwork = { character, onEnd: () => setFinished(true), paused: paused || finished, repeat: cue.reps, size };
  const { animation, tone } = cue;
  return (
    <>
      {animation === KETTLEBELL_SWING_ANIMATION ? <KettlebellSwingSprite {...artwork} />
        : isBoGaAnimation(animation) ? <SpriteView {...artwork} clip={cardClipId(animation, 'rep')} />
          : <ExerciseRepSprite {...artwork} animation={animation} />}
      {finished && tone && <WorkoutMiniSetMarks animation={animation} size={size} tone={tone} />}
    </>
  );
}

function WorkoutMiniSetMarks({ animation, size, tone }: { animation: SpriteAnimation; size: number; tone: 'up' | 'down' }) {
  const { x, y, viewBox } = workoutMiniSetMarkPlacement(animation);
  return (
    <Svg
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      pointerEvents="none"
      style={StyleSheet.absoluteFill}
      width={size}
      height={size}
      viewBox={viewBox}
      testID={`workout-mini-set-reaction-${tone}`}>
      <G x={x} y={y}><SetReactionMarks tone={tone} /></G>
    </Svg>
  );
}

function workoutMiniSetMarkPlacement(animation: SpriteAnimation) {
  const viewBox = '0 0 256 256';
  if (isBoGaAnimation(animation)) {
    const { keyframes } = clipById(cardClipId(animation, 'rep'));
    const [headX, headY] = keyframes[keyframes.length - 1].pose.head;
    return { x: Math.min(225, headX * 8 + 24) - 225, y: Math.max(5, headY * 8 - 24) - 30, viewBox };
  }
  if (animation === LYING_FACE_PULL_ANIMATION) return { x: -100, y: 78, viewBox };
  if (animation === KETTLEBELL_SWING_ANIMATION || animation === BACK_SQUAT_ANIMATION) return { x: -35, y: 0, viewBox };
  return exerciseRepReactionPlacement(animation);
}

const styles = StyleSheet.create({
  target: { position: 'absolute', top: 0, left: 0 },
  artwork: { flex: 1 },
});
