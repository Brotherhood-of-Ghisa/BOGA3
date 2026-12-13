import { useContext, useMemo } from 'react';

import type { SpriteCharacter } from '@/src/sprites/character';
import { buildRamps } from '@/src/sprites/palette';
import { drawPose, type SpriteFrame } from '@/src/sprites/raster';

import { DisplayContext } from './display';
import { FrameCanvas } from './frame-canvas';
import type { SourcedFrame } from './player-raster';

export { useSpriteFrame } from '@/components/sprites/sprite-view';

/** In place of the app's `SpriteArtwork`: the same frame, painted at each scale shown. */
export function SpriteArtwork({ frame, character, size }: { frame: SpriteFrame; character: SpriteCharacter; size: number }) {
  const { scales, floor } = useContext(DisplayContext);
  const ramps = useMemo(() => buildRamps(character), [character]);
  const { pose, fx, look } = (frame as SourcedFrame).source;
  return (
    <div className="frames">
      {scales.map((scale) => (
        <FrameCanvas frame={drawPose(pose, fx, { ...look, floor }, scale)} key={scale} ramps={ramps} scale={scale} size={size} />
      ))}
    </div>
  );
}
