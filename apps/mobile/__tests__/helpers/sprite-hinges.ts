import { CARD_CLIP_IDS, type ClipId } from '@/src/sprites/clips';
import { COMPLETION_CLIPS } from '@/src/sprites/completion-clips';
import { STANDING_CLIPS } from '@/src/sprites/idle-clips';
import type { RampStep } from '@/src/sprites/palette';
import { drawPose } from './sprite-primitive-pose';
import { type SpriteFrame, type SpriteLook } from '@/src/sprites/raster';
import { bodyLayers, drawnPose, type BodyLayers, type BodyRegion } from '@/src/sprites/raster-body';
import type { Keyframe } from '@/src/sprites/rig';
import { paintedFrames } from './sprite-frames';

// The body is one shape: where two of its regions meet and the silhouette runs
// on (top/shorts, shorts/thigh, thigh/shin), the colour changes and nothing
// else. No outline or deep-shade pixel sits on such a seam at any scale, and no
// highlight or shadow line either: a seam pixel is lit only near the top of the
// silhouette and shaded only near its bottom or right edge. A seam that reads
// (the shorts hem) is one ramp step, never the deep shade. Seams under the arm
// or its outline are the arm's edge, not a hinge.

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

/** The scales above 4× that take turns at the clips. */
export const LARGE_SCALES = [5, 6, 7, 8];

/**
 * Every distinct frame at 1×, in one look or the other. At 2–4×, one of each
 * clip's frames, a different one at each scale, so every clip is checked at
 * every scale. Above 4×, where a frame costs the most to draw, each clip once,
 * at 5, 6, 7 or 8× by turns.
 */
export const sampled = (byClip: ReturnType<typeof framesByClip>, scale: number) => [...byClip].flatMap(([id, frames], at) => {
  if (LARGE_SCALES.includes(scale) && LARGE_SCALES[at % LARGE_SCALES.length] !== scale) return [];
  const picked = scale === 1 ? frames : [frames[(scale * 7) % frames.length]];
  return picked.map(({ index, frame }) => ({ name: `${id} frame ${index}`, frame, look: HINGE_LOOKS[(index + scale) % HINGE_LOOKS.length] }));
});

const isSeam = (a: BodyRegion, b: BodyRegion) => SEAMS.some(([one, two]) => (a === one && b === two) || (a === two && b === one));

/** How far in from the silhouette the light and the shade may reach, in pixels: half a unit, at least one. */
const edgeDepth = (scale: number) => Math.max(1, Math.round(scale * 0.5));

export type SeamPixel = {
  x: number; y: number;
  /** The materials either side: anything else drawn there covers the body (the head, what is held). */
  materials: ReadonlySet<string>;
  /** Steps the shape allows here: lit near the top edge, shaded near the bottom or right edge. */
  lit: boolean; shaded: boolean;
  /** On the shorts hem, which is one ramp step darker. */
  hem: boolean;
};

/** Trunk pixels on a seam, clear of the arm and the outline it draws over the trunk. */
export const seamPixels = ({ scale, trunk, arm }: BodyLayers): SeamPixel[] => {
  const size = trunk.length;
  const depth = edgeDepth(scale);
  const clear = (x: number, y: number) => {
    if (arm[y][x]) return false;
    for (const [dx, dy] of NEIGHBOURS) if (arm[y + dy]?.[x + dx]) return false;
    return true;
  };
  const outside = (x: number, y: number) => !trunk[y]?.[x];
  const nearEdge = (x: number, y: number, steps: readonly (readonly [number, number])[]) =>
    Array.from({ length: depth }, (_, k) => k + 1).some((k) => steps.some(([dx, dy]) => outside(x + dx * k, y + dy * k)));
  const found: SeamPixel[] = [];
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const part = trunk[y][x];
      if (!part || !clear(x, y)) continue;
      const partners = NEIGHBOURS.flatMap(([dx, dy]) => {
        const other = trunk[y + dy]?.[x + dx];
        return other && isSeam(part.region, other.region) && clear(x + dx, y + dy) ? [other] : [];
      });
      if (!partners.length) continue;
      const hem = part.region === 'thigh' && partners.some((other) => other.region === 'shin');
      found.push({
        x, y,
        materials: new Set([part.m, ...partners.map((other) => other.m)]),
        lit: nearEdge(x, y, [[0, -1]]),
        shaded: nearEdge(x, y, [[0, 1], [1, 0]]),
        hem,
      });
    }
  }
  return found;
};

/**
 * Seam pixels the frame draws as the body in a step its shape does not give:
 * the outline's deep shade, or a highlight or shadow line that only the seam explains.
 */
export const hinges = (frame: SpriteFrame, layers: BodyLayers) => {
  const seams = seamPixels(layers);
  if (!seams.length) return [];
  const size = layers.trunk.length;
  const at = new Map(seams.map((seam) => [seam.y * size + seam.x, seam]));
  const found: { x: number; y: number; l: number }[] = [];
  for (const run of frame.pixels) {
    for (let x = run.x; x < run.x + run.w; x += 1) {
      const seam = at.get(run.y * size + x);
      if (!seam || !seam.materials.has(run.m)) continue;
      const wrong = run.l === DEEP_SHADE || (run.l === 0 && !seam.lit) || (run.l === 2 && !seam.shaded && !seam.hem);
      if (wrong) found.push({ x, y: run.y, l: run.l });
    }
  }
  return found;
};

/** Every sampled frame at `scale` with a hinge, and where. */
export const hingeProblems = (byClip: ReturnType<typeof framesByClip>, scale: number) =>
  sampled(byClip, scale).flatMap(({ name, frame, look }) => {
    const found = hinges(drawPose(frame.pose, frame.fx, look, scale), bodyLayers(drawnPose(frame.pose, frame.fx), look, scale));
    return found.length ? [`${name} (${look.accessory}): ${found.length} at ${found.slice(0, 3).map(({ x, y, l }) => `${x},${y} step ${l}`).join(' ')}`] : [];
  });
