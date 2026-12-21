import { useContext, useMemo } from 'react';

import { activeRig, type SpriteCharacter } from '@/src/sprites/character';
import { paintRig, unifiedRamps } from '@/src/sprites/unified-art';

import { DisplayContext } from './display';
import { FrameCanvas } from './frame-canvas';
import type { unifiedFrame } from './player-raster';

export function UnifiedArtwork({ frame, character, size }: {
  frame: ReturnType<typeof unifiedFrame>; character: SpriteCharacter; size: number;
}) {
  const { scales, floor } = useContext(DisplayContext);
  const ramps = useMemo(() => unifiedRamps(character), [character]);
  const look = { ...character, ...activeRig(character), floor };
  return (
    <div className="frames">
      {scales.map((scale) => (
        <FrameCanvas frame={paintRig(frame.lift, frame.key, look, scale)} key={scale} ramps={ramps} scale={scale} size={size} />
      ))}
    </div>
  );
}
