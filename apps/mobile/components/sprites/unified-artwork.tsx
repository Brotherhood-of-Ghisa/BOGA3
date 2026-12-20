import { useMemo } from 'react';
import { PixelRatio } from 'react-native';
import Svg, { Path } from 'react-native-svg';

import type { SpriteCharacter } from '@/src/sprites/character';
import type { SpriteFrame } from '@/src/sprites/raster';
import { unifiedRamps } from '@/src/sprites/unified-art';

type Paths = { fill: string; d: string; opacity: number }[];

// At 64×64 a separate native view per run would cost hundreds of nodes per
// character. Pack opaque runs by colour. Preserve paint order for overlays.
function paths(frame: SpriteFrame, character: SpriteCharacter, resolution: number): Paths {
  const ramps = unifiedRamps(character);
  const layers = new Map<string, string>();
  const at = (x: number) => Math.round(x * resolution / (frame.grid ?? 32));
  const pixel = (x: number, y: number, w: number) => {
    const width = at(x + w) - at(x);
    return `M${at(x)} ${at(y)}h${width}v${at(y + 1) - at(y)}h-${width}z`;
  };
  for (const { x, y, w, m, l } of frame.pixels) {
    const fill = ramps[m][l];
    layers.set(fill, (layers.get(fill) ?? '') + pixel(x, y, w));
  }
  const result = Array.from(layers, ([fill, d]) => ({ fill, d, opacity: 1 }));
  let last: Paths[number] | undefined;
  for (const { x, y, colour, alpha } of frame.overlay) {
    if (!last || last.fill !== colour || last.opacity !== alpha) {
      last = { fill: colour, d: '', opacity: alpha };
      result.push(last);
    }
    last.d += pixel(x, y, 1);
  }
  return result;
}

export function UnifiedArtwork({ character, frame, size, testID }: {
  character: SpriteCharacter; frame: SpriteFrame; size: number; testID?: string;
}) {
  const resolution = Math.round(size * PixelRatio.get());
  const layers = useMemo(() => paths(frame, character, resolution), [frame, character, resolution]);
  return (
    <Svg height={size} testID={testID} viewBox={`0 0 ${resolution} ${resolution}`} width={size}>
      {layers.map((layer, index) => <Path key={index} {...layer} />)}
    </Svg>
  );
}
