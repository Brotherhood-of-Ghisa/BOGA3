import { useEffect, useState, useSyncExternalStore } from 'react';
import { StyleSheet, View } from 'react-native';
import { useReducedMotion } from 'react-native-reanimated';

import { SegmentRow, uiGeometry, uiSpace } from '@/components/ui';
import { BACK_SQUAT_ANIMATION, SPRITE_LIBRARIES, type SpriteLibrary } from '@/src/sprites/animations';
import type { SpriteCharacter } from '@/src/sprites/character';
import { clipById, SPRITE_FPS, type CardClipId } from '@/src/sprites/clips';

import { ExerciseRepSprite } from './exercise-rep-sprite';
import { SpriteView } from './sprite-view';
import { useSpriteActive } from './use-sprite-active';

const LIBRARIES = SPRITE_LIBRARIES.map(({ id, label }) => ({ value: id, label }));
const PREVIEW_SIZE = 128;
const PREVIEW_PAUSE_MS = 1200;

// All three Settings routes share the preview selection for this app run.
let library: SpriteLibrary = 'exercise-sprites';
const listeners = new Set<() => void>();
const readLibrary = () => library;
const subscribeLibrary = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};
const selectLibrary = (next: SpriteLibrary) => {
  library = next;
  listeners.forEach(listener => listener());
};

type PreviewProps = {
  clips: readonly CardClipId[];
  character: SpriteCharacter;
  testID: string;
};

export const useSpriteLibrary = () => useSyncExternalStore(subscribeLibrary, readLibrary, readLibrary);

/** A live view of the same character in each library ([[sprites.settings]]). */
export function SpritePreview({ clips, character, testID, libraryLabel = 'Preview library' }: PreviewProps & { libraryLabel?: string }) {
  const selected = useSpriteLibrary();
  return (
    <>
      <SegmentRow
        label={libraryLabel}
        onChange={selectLibrary}
        options={LIBRARIES}
        controlStyle={styles.library}
        testIDPrefix={`${testID}-library`}
        value={selected}
      />
      <View style={styles.preview}>
        {selected === 'exercise-sprites' ? (
          <ExerciseRepSprite animation={BACK_SQUAT_ANIMATION} character={character} loop size={PREVIEW_SIZE} testID={testID} />
        ) : (
          <BoGaPreview character={character} clips={clips} testID={testID} />
        )}
      </View>
    </>
  );
}

function BoGaPreview({ clips, character, testID }: PreviewProps) {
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
  return <SpriteView character={character} clip={clip} floor size={PREVIEW_SIZE} testID={testID} />;
}

const styles = StyleSheet.create({
  preview: {
    alignItems: 'center',
    paddingVertical: uiSpace.sm,
  },
  library: { minHeight: uiGeometry.tapTarget },
});
