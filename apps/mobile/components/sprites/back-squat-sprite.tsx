import { useEffect, useMemo, useState } from 'react';
import { View } from 'react-native';
import { useReducedMotion } from 'react-native-reanimated';
import Svg, { G, Path } from 'react-native-svg';

import preview from '@/src/sprites/barbell-back-squat.preview.json';
import type { SpriteCharacter } from '@/src/sprites/character';
import { buildRamps } from '@/src/sprites/palette';

const { frames, heads, hats, viewBox } = preview;
const durationMs = frames[frames.length - 1].atMs;

function useBackSquatFrame(loop: boolean) {
  const reduced = useReducedMotion();
  const [index, setIndex] = useState(0);
  const [ended, setEnded] = useState(false);
  useEffect(() => {
    if (reduced) return undefined;
    const startedAt = performance.now();
    function advance() {
      const elapsed = performance.now() - startedAt;
      if (!loop && elapsed >= durationMs) {
        setIndex(frames.length - 1);
        setEnded(true);
        return;
      }
      const playhead = elapsed % durationMs;
      const next = frames.findIndex((frame) => frame.atMs > playhead);
      setIndex(next - 1);
      timer = setTimeout(advance, frames[next].atMs - playhead);
    }
    let timer = setTimeout(advance, frames[1].atMs);
    return () => clearTimeout(timer);
  }, [loop, reduced]);
  return { frame: frames[reduced ? 0 : index], ended };
}

function paint(paths: readonly string[][], fills: Readonly<Record<string, string>>) {
  return paths.map(([fill, d]) => <Path d={d} fill={fills[fill] ?? fill} key={fill} />);
}

/** The imported side-view rep, with the saved character in the picker and on workout cards. */
export function BackSquatSprite({ character, size, loop = false, onEnd, testID }: {
  character: SpriteCharacter;
  size: number;
  loop?: boolean;
  // Called once a one-shot rep has played its last frame.
  onEnd?: () => void;
  testID?: string;
}) {
  const { frame, ended } = useBackSquatFrame(loop);
  useEffect(() => {
    if (ended) onEnd?.();
  }, [ended, onEnd]);
  return <ImportedSpriteArtwork character={character} frame={frame} size={size} testID={testID} viewBox={viewBox} />;
}

export function ImportedSpriteArtwork({ character, frame, size, testID, viewBox }: {
  character: SpriteCharacter;
  frame: Omit<typeof frames[number], 'atMs'>;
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
  return (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" pointerEvents="none">
      <Svg height={size} testID={testID} viewBox={viewBox} width={size}>
        {paint(frame.body, fills)}
        {accessory === 'belt' ? paint(frame.belt, fills) : null}
        <G x={frame.head[0]} y={frame.head[1]}>
          {paint(heads[hairStyle], fills)}
          {accessory === 'headband' || accessory === 'cap' ? paint(hats[accessory], fills) : null}
        </G>
        {paint(frame.front, fills)}
        {accessory === 'wraps' ? paint(frame.wraps, fills) : null}
      </Svg>
    </View>
  );
}
