import { View } from 'react-native';
import Svg, { Path } from 'react-native-svg';

import { observerFrame, tapFrames } from '@/src/sprites/observer';
import type { UmarellStyle } from '@/src/sprites/umarell';

import { useSpriteFrame } from './sprite-view';
import { useSpriteActive } from './use-sprite-active';

/** The approved rear-side poses use their own colours and the shared 12 fps clock. */
export function UmarellSprite({ variant, size, testID }: { variant: UmarellStyle; size: number; testID: string }) {
  const active = useSpriteActive();
  const index = useSpriteFrame(tapFrames(variant), 0, 0, variant, !active);
  return (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" pointerEvents="none">
      <Svg height={size} testID={testID} viewBox="6 0 52 52" width={size}>
        {observerFrame(variant, index).map(([fill, path]) => <Path d={path} fill={fill} key={fill} />)}
      </Svg>
    </View>
  );
}
