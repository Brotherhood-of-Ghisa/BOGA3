import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { View } from 'react-native';
import { useReducedMotion } from 'react-native-reanimated';
import Svg, { G, Path } from 'react-native-svg';

import preview from '@/src/sprites/barbell-back-squat.preview.json';
import type { SpriteCharacter } from '@/src/sprites/character';
import { buildRamps, SPRITE_EFFECT_COLOURS } from '@/src/sprites/palette';

import { MirrorScene } from './mirror-scene';
import { useSpriteFrame } from './sprite-view';
import { useSpriteActive } from './use-sprite-active';

const { frames, heads, hats, viewBox } = preview;
const last = frames.length - 1;

function useBackSquatFrame(loop: boolean, repeat: number, paused: boolean) {
  const active = useSpriteActive();
  const reduced = useReducedMotion();
  const [index, setIndex] = useState(0);
  const [ended, setEnded] = useState(false);
  const cursor = useRef({ index: 0, completed: 0 });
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
  }, [active, ended, loop, paused, reduced, repeat]);
  return { frame: frames[reduced ? 0 : index], ended: ended && active && !paused };
}

function paint(paths: readonly string[][], fills: Readonly<Record<string, string>>) {
  return paths.map(([fill, d]) => <Path d={d} fill={fills[fill] ?? fill} key={fill} />);
}

/** The imported side-view rep, with the saved character in the picker and on workout cards. */
export function BackSquatSprite({ character, size, loop = false, repeat = 1, paused = false, standing = false, onEnd, testID }: {
  character: SpriteCharacter;
  size: number;
  loop?: boolean;
  repeat?: number;
  paused?: boolean;
  standing?: boolean;
  // Called after the requested reps have played.
  onEnd?: () => void;
  testID?: string;
}) {
  const { frame, ended } = useBackSquatFrame(loop, repeat, paused || standing);
  useEffect(() => {
    if (ended) onEnd?.();
  }, [ended, onEnd]);
  return <ImportedSpriteArtwork character={character} frame={frame} size={size} testID={testID} viewBox={viewBox} />;
}

const SET_REACTION_FRAMES = 12;

// A loaded lifter can react after a set while keeping both hands on the bar.
export function BackSquatSetReaction({ character, onEnd, size, testID, tone }: {
  character: SpriteCharacter; onEnd?: () => void; size: number; testID: string; tone: 'up' | 'down';
}) {
  const active = useSpriteActive();
  const index = useSpriteFrame(SET_REACTION_FRAMES, null, 3, tone, !active);
  useEffect(() => {
    if (active && index === SET_REACTION_FRAMES - 1) onEnd?.();
  }, [active, index, onEnd]);
  const rising = tone === 'up';
  const offset = Math.floor(index / 2) * (rising ? -5 : 5);
  return (
    <ImportedSpriteArtwork character={character} frame={frames[last]} size={size} testID={testID} viewBox={viewBox}>
      {index > 0 && index < SET_REACTION_FRAMES - 1 && (
        <G y={offset}>
          {rising ? <Path d="M225 30h5v5h5v5h-5v5h-5v-5h-5v-5h5z M245 50h5v5h-5z" fill={SPRITE_EFFECT_COLOURS.sparkle} />
            : <Path d="M225 42h5v5h5v10h-10v-5h-5v-5h5z" fill={SPRITE_EFFECT_COLOURS.sweat} />}
        </G>
      )}
    </ImportedSpriteArtwork>
  );
}

export function ImportedSpriteArtwork({ character, children, frame, mirror, size, testID, viewBox }: {
  character: SpriteCharacter;
  children?: ReactNode;
  frame: Omit<typeof frames[number], 'atMs'> & { headTilt?: number };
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
