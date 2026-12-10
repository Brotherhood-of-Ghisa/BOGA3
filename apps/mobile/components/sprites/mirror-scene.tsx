import type { ReactNode } from 'react';
import { ClipPath, Defs, G, Path, Rect } from 'react-native-svg';

import { MIRROR_COLOURS as colours } from '@/src/sprites/palette';

/** The side-view reflection follows the live pose and shares its character colours. */
export function MirrorScene({ children }: { children: ReactNode }) {
  return (
    <>
      <Defs>
        <ClipPath id="mirror-glass"><Rect x={180} y={10} width={110} height={220} /></ClipPath>
      </Defs>
      <Rect x={25} y={230} width={275} height={5} fill={colours.floor} />
      <Path d="M170 5h5V0h115v5h10v230h-10v5H175v-5h-5z" fill={colours.frame} />
      <Rect x={180} y={10} width={110} height={220} fill={colours.glass} />
      <Path d="M180 5h105v5H180z M295 25h5v200h-5z M180 230h110v5H180z" fill={colours.edge} />
      <G clipPath="url(#mirror-glass)">
        <G opacity={0.67} transform="translate(410 0) scale(-1 1)">{children}</G>
        <Path d="M185 105h5v-5h5v-5h5v-5h5v-5h5v-5h5v-5h5v-5h5v-5h5v-5h5v-5h5v-5h5v10h-5v5h-5v5h-5v5h-5v5h-5v5h-5v5h-5v5h-5v5h-5v5h-5v5h-5v5h-5z" fill={colours.shine} opacity={0.65} />
      </G>
      <G x={-70}>{children}</G>
    </>
  );
}
