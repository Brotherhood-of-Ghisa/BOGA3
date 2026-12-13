import { CARD_CLIP_IDS, type ClipId } from '@/src/sprites/clips';
import { COMPLETION_CLIPS } from '@/src/sprites/completion-clips';
import { STANDING_CLIPS } from '@/src/sprites/idle-clips';
import type { RampStep } from '@/src/sprites/palette';
import { drawPose, type SpriteFrame, type SpriteLook } from '@/src/sprites/raster';
import { bodyLayers, drawnPose, type BodyLayers, type BodyRegion } from '@/src/sprites/raster-body';
import type { Keyframe } from '@/src/sprites/rig';
import { paintedFrames } from './sprite-frames';

// The body is one shape: where two of its regions meet and the silhouette runs
// on (top/shorts, shorts/thigh, thigh/shin), the colour changes and nothing
// else. No outline or deep-shade pixel sits on such a seam at any scale; a seam
// that reads (the shorts hem) is one ramp step, never the outline's deep shade.
// Seams under the arm or its outline are the arm's edge, not a hinge.

const SEAMS: readonly (readonly [BodyRegion, BodyRegion])[] = [['top', 'shorts'], ['shorts', 'thigh'], ['thigh', 'shin']];
export const DEEP_SHADE: RampStep = 3;
export const NEIGHBOURS = [[0, 1], [1, 0], [0, -1], [-1, 0]] as const;
const ALL_CLIPS: readonly ClipId[] = [
  ...CARD_CLIP_IDS,
  'resting', 'ready', 'over', 'asleep', 'round',
  ...(Object.keys(COMPLETION_CLIPS) as ClipId[]),
  ...(Object.keys(STANDING_CLIPS) as ClipId[]),
];
export const HINGE_LOOKS: readonly SpriteLook[] = [
  { hairStyle: 'short', accessory: 'none', floor: true },
  { hairStyle: 'ponytail', accessory: 'belt', floor: false },
];

/** Each clip's distinct painted frames; a frame two clips share is checked under the first. */
export const framesByClip = (): Map<ClipId, { index: number; frame: Keyframe }[]> => {
  const byClip = new Map<ClipId, { index: number; frame: Keyframe }[]>();
  for (const { id, index, frame } of paintedFrames(ALL_CLIPS)) byClip.set(id, [...(byClip.get(id) ?? []), { index, frame }]);
  return byClip;
};

/**
 * Every distinct frame at 1×, in one look or the other. Above that, one of
 * each clip's frames, a different one at each scale, so every clip is checked
 * at every scale.
 */
const sampled = (byClip: ReturnType<typeof framesByClip>, scale: number) => [...byClip].flatMap(([id, frames]) => {
  const picked = scale === 1 ? frames : [frames[(scale * 7) % frames.length]];
  return picked.map(({ index, frame }) => ({ name: `${id} frame ${index}`, frame, look: HINGE_LOOKS[(index + scale) % HINGE_LOOKS.length] }));
});

const isSeam = (a: BodyRegion, b: BodyRegion) => SEAMS.some(([one, two]) => (a === one && b === two) || (a === two && b === one));

/** Trunk pixels on a seam, clear of the arm and the outline it draws over the trunk. */
export const seamPixels = ({ trunk, arm }: BodyLayers) => {
  const size = trunk.length;
  const clear = (x: number, y: number) => {
    if (arm[y][x]) return false;
    for (const [dx, dy] of NEIGHBOURS) if (arm[y + dy]?.[x + dx]) return false;
    return true;
  };
  const found: { x: number; y: number; m: string }[] = [];
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const part = trunk[y][x];
      if (!part || !clear(x, y)) continue;
      const across = NEIGHBOURS.some(([dx, dy]) => {
        const other = trunk[y + dy]?.[x + dx];
        return !!other && isSeam(part.region, other.region) && clear(x + dx, y + dy);
      });
      if (across) found.push({ x, y, m: part.m });
    }
  }
  return found;
};

/** Seam pixels the frame draws as the body (not covered by the head or what is held) in deep shade. */
export const hinges = (frame: SpriteFrame, layers: BodyLayers) => {
  const seams = seamPixels(layers);
  if (!seams.length) return [];
  const at = new Map(seams.map((seam) => [seam.y * layers.trunk.length + seam.x, seam]));
  const deep: { x: number; y: number }[] = [];
  for (const run of frame.pixels) {
    if (run.l !== DEEP_SHADE) continue;
    for (let x = run.x; x < run.x + run.w; x += 1) {
      const seam = at.get(run.y * layers.trunk.length + x);
      if (seam && seam.m === run.m) deep.push({ x, y: run.y });
    }
  }
  return deep;
};

/** Every sampled frame at `scale` with a hinge, and where. */
export const hingeProblems = (byClip: ReturnType<typeof framesByClip>, scale: number) =>
  sampled(byClip, scale).flatMap(({ name, frame, look }) => {
    const found = hinges(drawPose(frame.pose, frame.fx, look, scale), bodyLayers(drawnPose(frame.pose, frame.fx), look, scale));
    return found.length ? [`${name} (${look.accessory}): ${found.length} at ${found.slice(0, 3).map(({ x, y }) => `${x},${y}`).join(' ')}`] : [];
  });
