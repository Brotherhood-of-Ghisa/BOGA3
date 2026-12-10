import artwork from './platform-cartwheel.artwork.json';
import { SPRITE_FPS } from './clips';
import type { FloorJump } from './floor-jump';

const { frames, launchMs, contactMs, startX, takeoffY, finishX, landingY, viewBox } = artwork;
const scale = 0.72;

export const CARTWHEEL_FRAME_COUNT = frames.length;
export const CARTWHEEL_SIZE = 64 * scale;
export const CARTWHEEL_VIEW_BOX = viewBox;

export function platformCartwheelFrame({ from, to }: FloorJump, index: number) {
  const frame = frames[index];
  const progress = Math.max(0, Math.min(1, (index * 1000 / SPRITE_FPS - launchMs) / (contactMs - launchMs)));
  const mirrored = from.x < to.x;
  const direction = mirrored ? -1 : 1;
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const height = Math.max(dy < 0 ? 42 : 32, Math.abs(dy) / 4 + 8);
  const lift = 4 * height * progress * (1 - progress);
  return {
    frame,
    mirrored,
    at: {
      x: from.x + dx * progress + direction * scale * (frame.x - startX - (finishX - startX) * progress),
      y: from.y + dy * progress + scale * (frame.y - takeoffY - (landingY - takeoffY) * progress) - lift,
    },
  };
}
