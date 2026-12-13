import type { SpriteFrame, SpriteLook } from '@/src/sprites/raster';
import type { Effects, Pose } from '@/src/sprites/rig';

// The rest of what the player imports from the rasteriser.
export type { SpriteFrame, SpriteLook } from '@/src/sprites/raster';

/** A frame that still knows what it was drawn from. */
export type SourcedFrame = SpriteFrame & { source: { pose: Pose; fx: Effects & { tick: number }; look: SpriteLook } };

/** What the routine player calls to draw: nothing yet, the view draws it at each scale. */
export const drawPose = (pose: Pose, fx: Effects & { tick: number }, look: SpriteLook): SourcedFrame =>
  ({ pixels: [], overlay: [], source: { pose, fx, look } });
