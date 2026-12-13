import { clipById, type ClipId } from '@/src/sprites/clips';
import type { Keyframe } from '@/src/sprites/rig';

// Effects drawn only on the overlay: frames that differ in nothing else paint
// the same pixels. `tick` paints only with balls in the air (the football's
// patch turns).
export const OVERLAY_ONLY: ReadonlySet<string> = new Set(['eyes', 'mouth', 'shades', 'cigar', 'sweat', 'qmark', 'fly', 'ghost', 'sparkle', 'chalk', 'zzz', 'flash']);

/** One frame for each distinct set of painted pixels in the clips, so a rule about them draws each once. */
export const paintedFrames = (ids: readonly ClipId[]): { id: ClipId; index: number; frame: Keyframe }[] => {
  const distinct = new Map<string, { id: ClipId; index: number; frame: Keyframe }>();
  for (const id of ids) {
    const clip = clipById(id);
    [...clip.keyframes, ...clip.tail].forEach((frame, index) => {
      const painted = Object.entries(frame.fx).filter(([name]) => !OVERLAY_ONLY.has(name) && (name !== 'tick' || frame.fx.balls));
      const key = JSON.stringify([frame.pose, painted]);
      if (!distinct.has(key)) distinct.set(key, { id, index, frame });
    });
  }
  return [...distinct.values()];
};
