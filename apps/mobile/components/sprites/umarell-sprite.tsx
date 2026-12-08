import { View } from 'react-native';
import Svg, { Path } from 'react-native-svg';

import artwork from '@/src/sprites/umarell-artwork.json';
import type { UmarellStyle } from '@/src/sprites/umarell';

import { useSpriteFrame } from './sprite-view';
import { useSpriteActive } from './use-sprite-active';

/** The approved rear-side poses use their own colours and the shared 12 fps clock. */
export function UmarellSprite({ variant, size, testID }: { variant: UmarellStyle; size: number; testID: string }) {
  const { frames, poses } = artwork[variant];
  const active = useSpriteActive();
  const index = useSpriteFrame(frames.length, 0, 0, variant, !active);
  return (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" pointerEvents="none">
      <Svg height={size} testID={testID} viewBox="6 0 52 52" width={size}>
        {poses[frames[index]].map(([fill, path]) => <Path d={path} fill={fill} key={fill} />)}
      </Svg>
    </View>
  );
}
