import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { View } from 'react-native';
import { useReducedMotion } from 'react-native-reanimated';
import Svg, { G, Path } from 'react-native-svg';

import { BACK_SQUAT_ANIMATION, KETTLEBELL_SWING_ANIMATION, LYING_FACE_PULL_ANIMATION, type ExerciseSpriteAnimation } from '@/src/sprites/animations';
import squat from '@/src/sprites/barbell-back-squat.preview.json';
import type { SpriteCharacter } from '@/src/sprites/character';
import arnoldPress from '@/src/sprites/dumbbell-arnold-press-exercise-sprites.preview.json';
import bicepsCurl from '@/src/sprites/dumbbell-biceps-curl.preview.json';
import inclineBench from '@/src/sprites/incline-dumbbell-bench-press.preview.json';
import facePull from '@/src/sprites/lying-face-pull.preview.json';
import { buildRamps, SPRITE_EFFECT_COLOURS } from '@/src/sprites/palette';
import preacherCurl from '@/src/sprites/preacher-curl-exercise-sprites.preview.json';
import legCurl from '@/src/sprites/seated-leg-curl-machine-exercise-sprites.preview.json';
import legExtension from '@/src/sprites/seated-leg-extension-machine-exercise-sprites.preview.json';

import { MirrorScene } from './mirror-scene';
import { useSpriteFrame } from './sprite-view';
import { useSpriteActive } from './use-sprite-active';

type ExerciseRepAnimation = Exclude<ExerciseSpriteAnimation, typeof KETTLEBELL_SWING_ANIMATION>;
type ArtworkFrame = Omit<typeof squat.frames[number], 'atMs'> & { headTilt?: number };
type RepFrame = ArtworkFrame & { atMs: number };
type Adornments = Pick<typeof squat, 'heads' | 'hats'>;
type RepArtwork = { frames: readonly RepFrame[]; viewBox: string; adornments?: Adornments };

const artwork: Readonly<Record<ExerciseRepAnimation, RepArtwork>> = {
  [BACK_SQUAT_ANIMATION]: squat,
  [LYING_FACE_PULL_ANIMATION]: facePull,
  'dumbbell-biceps-curl': bicepsCurl,
  'incline-dumbbell-bench-press': inclineBench,
  'preacher-curl-exercise-sprites': preacherCurl,
  'seated-leg-curl-machine-exercise-sprites': legCurl,
  'seated-leg-extension-machine-exercise-sprites': legExtension,
  'dumbbell-arnold-press-exercise-sprites': arnoldPress,
};

function useExerciseRepFrame(frames: readonly RepFrame[], loop: boolean, repeat: number, paused: boolean) {
  const active = useSpriteActive();
  const reduced = useReducedMotion();
  const [index, setIndex] = useState(0);
  const [ended, setEnded] = useState(false);
  const cursor = useRef({ index: 0, completed: 0 });
  const last = frames.length - 1;
  useEffect(() => {
    if (reduced || !active || ended || paused) return undefined;
    const step = cursor.current;
    function schedule() {
      return setTimeout(advance, frames[step.index + 1].atMs - frames[step.index].atMs);
    }
    function advance() {
      step.index += 1;
      if (step.index === last) {
        step.completed += 1;
        if (!loop && step.completed >= repeat) {
          setIndex(last);
          setEnded(true);
          return;
        }
        step.index = 0;
      }
      setIndex(step.index);
      timer = schedule();
    }
    let timer = schedule();
    return () => clearTimeout(timer);
  }, [active, ended, frames, last, loop, paused, reduced, repeat]);
  return { frame: frames[reduced ? 0 : index], ended: ended && active && !paused };
}

function paint(paths: readonly string[][], fills: Readonly<Record<string, string>>) {
  return paths.map(([fill, d]) => <Path d={d} fill={fills[fill] ?? fill} key={fill} />);
}

/** Imported reps share the picker and workout playback clock. */
export function ExerciseRepSprite({ animation, ...props }: ExerciseRepProps & { animation: ExerciseRepAnimation }) {
  return <ExerciseRepPlayback key={animation} {...props} animation={animation} />;
}

type ExerciseRepProps = {
  character: SpriteCharacter;
  size: number;
  loop?: boolean;
  repeat?: number;
  paused?: boolean;
  still?: boolean;
  // Called after the requested reps have played.
  onEnd?: () => void;
  testID?: string;
};

function ExerciseRepPlayback({ animation, character, size, loop = false, repeat = 1, paused = false, still = false, onEnd, testID }: ExerciseRepProps & { animation: ExerciseRepAnimation }) {
  const { adornments, frames, viewBox } = artwork[animation];
  const { frame, ended } = useExerciseRepFrame(frames, loop, repeat, paused || still);
  useEffect(() => {
    if (ended) onEnd?.();
  }, [ended, onEnd]);
  return <ImportedSpriteArtwork adornments={adornments} character={character} frame={frame} size={size} testID={testID} viewBox={viewBox} />;
}

const SET_REACTION_FRAMES = 12;

function reactionOffset(animation: ExerciseRepAnimation, { head }: ArtworkFrame) {
  if (animation === BACK_SQUAT_ANIMATION) return [0, 0];
  if (animation === LYING_FACE_PULL_ANIMATION) return [-60, 78];
  return [head[0] - 135, head[1] + 20];
}

export function exerciseRepReactionPlacement(animation: ExerciseRepAnimation) {
  const { frames, viewBox } = artwork[animation];
  const [x, y] = reactionOffset(animation, frames[frames.length - 1]);
  return { x, y, viewBox };
}

// The lifter reacts in the final pose while holding the equipment.
export function ExerciseRepReaction({ animation, character, onEnd, size, testID, tone }: {
  animation: ExerciseRepAnimation; character: SpriteCharacter; onEnd?: () => void; size: number; testID: string; tone: 'up' | 'down';
}) {
  const active = useSpriteActive();
  const index = useSpriteFrame(SET_REACTION_FRAMES, null, 3, tone, !active);
  useEffect(() => {
    if (active && index === SET_REACTION_FRAMES - 1) onEnd?.();
  }, [active, index, onEnd]);
  const rising = tone === 'up';
  const offset = Math.floor(index / 2) * (rising ? -5 : 5);
  const { adornments, frames, viewBox } = artwork[animation];
  const frame = frames[frames.length - 1];
  const [x, y] = reactionOffset(animation, frame);
  return (
    <ImportedSpriteArtwork adornments={adornments} character={character} frame={frame} size={size} testID={testID} viewBox={viewBox}>
      {index > 0 && index < SET_REACTION_FRAMES - 1 && (
        <G x={x} y={y + offset}>
          <SetReactionMarks tone={tone} />
        </G>
      )}
    </ImportedSpriteArtwork>
  );
}

export function SetReactionMarks({ tone }: { tone: 'up' | 'down' }) {
  return tone === 'up'
    ? <Path d="M225 30h5v5h5v5h-5v5h-5v-5h-5v-5h5z M245 50h5v5h-5z" fill={SPRITE_EFFECT_COLOURS.sparkle} />
    : <Path d="M225 42h5v5h5v10h-10v-5h-5v-5h5z" fill={SPRITE_EFFECT_COLOURS.sweat} />;
}

export function ImportedSpriteArtwork({ adornments = squat, character, children, frame, mirror, size, testID, viewBox }: {
  adornments?: Adornments;
  character: SpriteCharacter;
  children?: ReactNode;
  frame: ArtworkFrame;
  mirror?: boolean;
  size: number;
  testID?: string;
  viewBox: string;
}) {
  const fills = useMemo(() => {
    const { hair, skin, top, bottoms, acc } = buildRamps(character);
    return {
      hairHighlight: hair[0], hairBase: hair[1],
      skinHighlight: skin[0], skinBase: skin[1], skinShadow: skin[2],
      topHighlight: top[0], topBase: top[1], topShadow: top[2],
      bottomsHighlight: bottoms[0], bottomsBase: bottoms[1], bottomsShadow: bottoms[2],
      accessoryBase: acc[1], accessoryShadow: acc[2],
    };
  }, [character]);
  const { accessory, hairStyle } = character;
  const { heads, hats } = adornments;
  const figure = (
    <>
      {paint(frame.body, fills)}
      {accessory === 'belt' ? paint(frame.belt, fills) : null}
      <G x={frame.head[0]} y={frame.head[1]}>
        <G originX={54} originY={77} rotation={frame.headTilt}>
          {paint(heads[hairStyle], fills)}
          {accessory === 'headband' || accessory === 'cap' ? paint(hats[accessory], fills) : null}
        </G>
      </G>
      {paint(frame.front, fills)}
      {accessory === 'wraps' ? paint(frame.wraps, fills) : null}
    </>
  );
  return (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" pointerEvents="none">
      <Svg height={size} testID={testID} viewBox={viewBox} width={size}>
        {mirror ? <MirrorScene>{figure}</MirrorScene> : figure}
        {children}
      </Svg>
    </View>
  );
}
