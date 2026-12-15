import { useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, View, type LayoutChangeEvent } from 'react-native';

import { uiSpace } from '@/components/ui/tokens';
import { walkRange, type WalkRange } from '@/src/sprites/walk-plan';

import type { SpriteWrap } from './boga-routine-player';
import { STANDING_SPRITE_SIZE } from './sprite-set-playback';

/** The sprite as a button that walks with it: a tap anywhere it stands. */
export const pressableSprite = ({ onPress, label, testID }: { onPress: () => void; label: string; testID: string }): SpriteWrap =>
  function PressableSprite(frame, style) {
    return (
      <Pressable accessibilityLabel={label} accessibilityRole="button" onPress={onPress} style={style} testID={testID}>
        {frame}
      </Pressable>
    );
  };

/**
 * The strip above a button a standing BoGa sprite walks along
 * ([[sprites.placement]]): as wide as the button, the sprite resting centred
 * (Bottom) or at its right (the exercise logger). It hands the sprite the
 * span it may walk once it knows its width, short of `endInset` points at
 * its right end that are not the button (a button beside it). Touches pass
 * through the strip to whatever is under it; only the sprite is a button.
 */
export function WalkLane({ children, endInset = 0, rest }: {
  children: (walk: WalkRange | null) => ReactNode; endInset?: number; rest: 'centre' | 'right';
}) {
  const [width, setWidth] = useState(0);
  const onLayout = (event: LayoutChangeEvent) => setWidth(event.nativeEvent.layout.width);
  const frameLeft = rest === 'centre' ? (width - STANDING_SPRITE_SIZE) / 2 : width - uiSpace.md - STANDING_SPRITE_SIZE;
  const walk = width > 0 ? walkRange(width - endInset, frameLeft, STANDING_SPRITE_SIZE) : null;
  return (
    <View onLayout={onLayout} pointerEvents="box-none" style={[styles.lane, rest === 'centre' ? styles.centre : styles.right]} testID="walk-lane">
      {children(walk)}
    </View>
  );
}

// The feet meet the button's top across the scroll's `uiSpace.md` gap; the
// rig's floor is two sprite pixels above the frame's foot.
const styles = StyleSheet.create({
  lane: { alignSelf: 'stretch', height: STANDING_SPRITE_SIZE, marginBottom: -uiSpace.md - (STANDING_SPRITE_SIZE * 2) / 32 },
  centre: { alignItems: 'center' },
  right: { alignItems: 'flex-end', paddingRight: uiSpace.md },
});
