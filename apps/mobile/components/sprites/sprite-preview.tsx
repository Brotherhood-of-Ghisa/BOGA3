import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useReducedMotion } from 'react-native-reanimated';

import { uiSpace } from '@/components/ui';
import type { SpriteCharacter } from '@/src/sprites/character';
import { clipById, SPRITE_FPS, type CardClipId } from '@/src/sprites/clips';

import { SpriteView } from './sprite-view';
import { useSpriteActive } from './use-sprite-active';

const PREVIEW_SIZE = 128;
const PREVIEW_PAUSE_MS = 1200;

type PreviewProps = {
  clips: readonly CardClipId[];
  character: SpriteCharacter;
  testID: string;
};

export function SpritePreview({ clips, character, testID }: PreviewProps) {
  const [index, setIndex] = useState(0);
  const active = useSpriteActive();
  const reduced = useReducedMotion();
  const clip = clips[index % clips.length];
  useEffect(() => {
    if (!active || reduced) return;
    const durationMs = (clipById(clip).keyframes.length * 1000) / SPRITE_FPS + PREVIEW_PAUSE_MS;
    const timer = setTimeout(() => setIndex(current => (current + 1) % clips.length), durationMs);
    return () => clearTimeout(timer);
  }, [active, clip, clips.length, reduced]);
  return <View style={styles.preview}><SpriteView character={character} clip={clip} floor size={PREVIEW_SIZE} testID={testID} /></View>;
}

const styles = StyleSheet.create({
  preview: {
    alignItems: 'center',
    paddingVertical: uiSpace.sm,
  },
});
