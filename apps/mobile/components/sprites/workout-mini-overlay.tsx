import { useEffect, useLayoutEffect, useState } from 'react';
import { StyleSheet, View, useWindowDimensions } from 'react-native';
import { GestureDetector, useCompetingGestures, usePanGesture, useTapGesture } from 'react-native-gesture-handler';
import Animated, { ReduceMotion, runOnJS, useAnimatedStyle, useReducedMotion, useSharedValue, withTiming } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { uiSpace } from '@/components/ui/tokens';
import { updatePreferences } from '@/src/preferences/hooks';
import { WORKOUT_MINI_SIZES, type WorkoutMiniSize } from '@/src/preferences/model';
import {
  BACK_SQUAT_ANIMATION, KETTLEBELL_SWING_ANIMATION, isBoGaAnimation, type BoGaAnimation, type ExerciseSpriteAnimation, type SpriteAnimation,
} from '@/src/sprites/animations';
import type { SpriteCharacter } from '@/src/sprites/character';
import { SPRITE_FPS } from '@/src/sprites/clips';
import { spriteReaction } from '@/src/sprites/reactions';
import type { UmarellStyle } from '@/src/sprites/umarell';

import { BoGaRoutinePlayer, type BoGaCue } from './boga-routine-player';
import { ExerciseRepSprite } from './exercise-rep-sprite';
import { KettlebellSwingSprite } from './kettlebell-swing-sprite';
import { PickUpBarSprite, WorkoutReactionSprite, type SquatBar } from './reaction-sprite';
import { bogaClip, useLongIdle } from './sprite-set-playback';
import { UmarellSprite } from './umarell-sprite';
import { useSpriteSettings } from './use-sprite-settings';
import { WorkoutMiniIdle } from './workout-mini-idle';
import { stopWorkoutMiniCue, type WorkoutMiniCue } from './workout-mini-selection';

// Reserve the app chrome above and the bottom tabs / workout actions below.
const HEADER_SPACE = 56;
const FOOTER_SPACE = 104;
const COMPLETION_FADE_MS = 120;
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
  { kind: 'geezer'; animation: SpriteAnimation; character: SpriteCharacter; cue: WorkoutMiniCue | null; seed: string; sessionId: string } |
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
            : <Geezer animation={props.animation} character={props.character} cue={props.cue} seed={props.seed} sessionId={props.sessionId} size={size} />}
        </View>
      </GestureDetector>
    </Animated.View>
  );
}

type GeezerProps<Animation extends SpriteAnimation> = {
  animation: Animation; character: SpriteCharacter; cue: WorkoutMiniCue | null; seed: string; sessionId: string; size: WorkoutMiniSize;
};

function Geezer({ animation, ...props }: GeezerProps<SpriteAnimation>) {
  return isBoGaAnimation(animation)
    ? <GeezerRoutine key={animation} animation={animation} {...props} />
    : <GeezerArtwork key={animation} animation={animation} {...props} />;
}

/** What Geezer is playing, for tests: the completion, a set, or waiting. */
const geezerTestId = (cue: WorkoutMiniCue | null) => {
  if (cue?.kind === 'complete') return `workout-mini-${cue.outcome}-${cue.clip}`;
  return cue ? 'workout-mini-set' : 'workout-mini-idle';
};

/**
 * A BoGa Geezer through the routine player ([[sprites.workout-reactions]]):
 * a set's reps, the held final pose and the set reaction, or the completion
 * reaction, each bridged from the frame on screen; between sets it waits in
 * the lift's scene through the session's long idle ([[sprites.sleep]]),
 * stepping off equipment for its idle clips. A new cue or a touch wakes it. A set's end
 * stops its cue; the completion's end returns from the logger (with Reduce
 * Motion the logger's own timeout does, after the still).
 */
function GeezerRoutine({ animation, character, cue, seed, sessionId, size }: GeezerProps<BoGaAnimation>) {
  const reduced = useReducedMotion();
  const { routine } = useSpriteSettings();
  const { stage, wake, cueEnded } = useLongIdle(sessionId, true);
  const cueId = cue?.id;
  useEffect(() => {
    if (cueId !== undefined) wake();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cueId]);
  const reaction = cue && bogaClip(cue.clip);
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
  // A touch on Geezer wakes it; its drag and double-tap still work.
  return (
    <View onTouchStart={wake} testID="workout-mini-wake">
      <BoGaRoutinePlayer
        character={character} cue={routineCue} lift={animation} onCueEnd={end} onEquipmentSec={routine.onEquipmentSec}
        rest={stage} seed={seed} size={size} testID={geezerTestId(cue)}
      />
    </View>
  );
}

/** An Exercise Sprites Geezer: each phase is its own sprite, and the completion crossfades in. */
function GeezerArtwork({ animation, character, cue, size }: GeezerProps<ExerciseSpriteAnimation>) {
  const { reactions } = useSpriteSettings();
  const reduced = useReducedMotion();
  const completion = cue?.kind === 'complete' ? cue : null;
  const rep = cue?.kind === 'rep' ? cue : completion?.previousRep;
  const backSquat = animation === BACK_SQUAT_ANIMATION;
  const [barPosition, setBarPosition] = useState(0);
  // A new cue can interrupt either direction of the rack transition.
  const idle = spriteReaction(reactions, animation, 'idle');
  const bar = backSquat ? { position: barPosition, setPosition: setBarPosition } : undefined;
  const fade = !!completion && !reduced && (!!rep || !!idle);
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
            ? <WorkoutMiniRepSprite animation={animation} bar={bar} character={character} cue={rep} paused={fade} size={size} />
            : <WorkoutMiniIdle animation={animation} bar={bar} character={character} clip={idle} paused={fade} size={size} />}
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
  return <WorkoutReactionSprite animation={cue.animation} bar={bar} character={character} clip={clip}
    onEnd={reduced ? undefined : cue.onEnd} size={size} testID={`workout-mini-${outcome}-${clip}`} />;
}

// `animation` is the cue's: the host plays only a cue for Geezer's own lift.
function WorkoutMiniRepSprite({ animation, bar, character, cue, paused, size }: {
  animation: ExerciseSpriteAnimation; bar?: SquatBar; character: SpriteCharacter;
  cue: Extract<WorkoutMiniCue, { kind: 'rep' }>; paused: boolean; size: WorkoutMiniSize;
}) {
  const [loaded, setLoaded] = useState(!bar?.position);
  const [phase, setPhase] = useState<'rep' | 'hold' | 'reaction'>('rep');
  const { clip } = cue;
  useEffect(() => {
    if (phase !== 'hold' || paused) return;
    const hold = setTimeout(() => {
      if (clip) setPhase('reaction');
      else stopWorkoutMiniCue(cue);
    }, SET_FINISH_HOLD_MS);
    return () => clearTimeout(hold);
  }, [clip, cue, phase, paused]);

  if (bar && !loaded) return <PickUpBarSprite bar={bar} character={character} onEnd={() => setLoaded(true)} paused={paused} size={size} />;
  if (phase === 'reaction' && clip) {
    return <WorkoutReactionSprite animation={animation} bar={bar} character={character} clip={clip}
      onEnd={() => stopWorkoutMiniCue(cue)} paused={paused} size={size} testID={`workout-mini-set-reaction-${clip}`} />;
  }

  const artwork = { character, onEnd: () => setPhase('hold'), paused: paused || phase === 'hold', repeat: cue.reps, size };
  if (animation === KETTLEBELL_SWING_ANIMATION) return <KettlebellSwingSprite {...artwork} />;
  return <ExerciseRepSprite {...artwork} animation={animation} />;
}

const styles = StyleSheet.create({
  target: { position: 'absolute', top: 0, left: 0 },
  artwork: { flex: 1 },
});
