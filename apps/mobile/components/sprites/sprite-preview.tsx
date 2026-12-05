import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { uiSpace } from '@/components/ui';
import type { SpriteCharacter } from '@/src/sprites/character';
import { clipById, SPRITE_FPS, type CardClipId } from '@/src/sprites/clips';

import { SpriteView } from './sprite-view';

// The pause after a clip ends before the next one starts.
const PREVIEW_PAUSE_MS = 1200;

/** The character playing `clips` in turn, each to its end and a pause. */
export function SpritePreview({ clips, character, testID }: {
  clips: readonly CardClipId[];
  character: SpriteCharacter;
  testID: string;
}) {
  const [index, setIndex] = useState(0);
  const clip = clips[index % clips.length];
  useEffect(() => {
    const durationMs = (clipById(clip).keyframes.length * 1000) / SPRITE_FPS + PREVIEW_PAUSE_MS;
    const timer = setTimeout(() => setIndex((current) => (current + 1) % clips.length), durationMs);
    return () => clearTimeout(timer);
  }, [clip, clips.length]);
  return (
    <View style={styles.preview}>
      <SpriteView character={character} clip={clip} floor size={128} testID={testID} />
    </View>
  );
}

const styles = StyleSheet.create({
  preview: {
    alignItems: 'center',
    paddingVertical: uiSpace.md,
  },
});
