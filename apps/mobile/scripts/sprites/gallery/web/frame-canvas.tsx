import { useEffect, useRef } from 'react';

import type { Ramps } from '@/src/sprites/palette';
import type { SpriteFrame } from '@/src/sprites/raster';

import { frameRects, frameSize } from '../paint';

/** One frame at its own resolution, one canvas pixel per sprite pixel, shown `size` CSS px wide. */
export function FrameCanvas({ frame, ramps, scale, size }: { frame: SpriteFrame; ramps: Ramps; scale: number; size: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const grid = frameSize(frame);
  useEffect(() => {
    const context = canvas.current?.getContext('2d');
    if (!context) return;
    context.clearRect(0, 0, grid, grid);
    for (const { x, y, w, colour, alpha } of frameRects(frame, ramps)) {
      context.fillStyle = colour;
      context.globalAlpha = alpha;
      context.fillRect(x, y, w, 1);
    }
  });
  return (
    <figure>
      <canvas data-scale={scale} height={grid} ref={canvas} style={{ width: size }} width={grid} />
      <figcaption>{scale}× · {grid} px</figcaption>
    </figure>
  );
}
