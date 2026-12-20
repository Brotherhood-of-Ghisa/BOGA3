import type { SpriteAnimation } from '@/src/sprites/animations';
import type { Keyframe } from '@/src/sprites/rig';

/** The browser defers rasterisation until it knows which resolutions to show. */
export const unifiedFrame = (lift: SpriteAnimation | null, key: Keyframe) => ({ lift, key });
