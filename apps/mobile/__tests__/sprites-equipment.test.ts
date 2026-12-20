import { CARD_CLIP_IDS, type ClipId } from '@/src/sprites/clips';
import { COMPLETION_CLIPS } from '@/src/sprites/completion-clips';
import { STANDING_CLIPS } from '@/src/sprites/idle-clips';
import { drawPose } from './helpers/sprite-primitive-pose';
import { type SpriteFrame } from '@/src/sprites/raster';
import { drawnPose } from '@/src/sprites/raster-body';
import { Canvas } from '@/src/sprites/raster-canvas';
import { part, STEEL, type Part, type PartName } from '@/src/sprites/raster-equipment';
import { equipmentOf } from '@/src/sprites/raster-held';
import { capsule, type Shape } from '@/src/sprites/raster-shapes';
import type { Keyframe, Point } from '@/src/sprites/rig';
import { paintedFrames } from './helpers/sprite-frames';

// Equipment is shapes with thickness: above 1× every part of every bench, rack,
// machine, bar, plate, cable and ball is at least its own width across, never a
// hairline.

const SCALE = 4;
/**
 * The least each part measures across at 4×, in pixels; a unit is 4. A slope is
 * measured in whole pixels, so a slanting part's floor sits a little under its
 * nominal width; every floor is above the 1.4 of a slanting 1 px line.
 */
const MIN_WIDTH: Readonly<Record<PartName, number>> = {
  'bench-pad': 8, 'bench-leg': 5, 'bench-foot': 4, 'rack-upright': 5, 'rack-hook': 4,
  'pullup-bar': 5, 'dip-bar': 5, upright: 5, rail: 4, tube: 5, pad: 10, 'guide-rod': 4, 'machine-arm': 3.5,
  'stack-plate': 4, pulley: 9, plate: 20, 'dumbbell-grip': 4, 'dumbbell-head': 8,
  cable: 2, handle: 2.5, roller: 11, ball: 11,
};
const ALL_CLIPS: readonly ClipId[] = [
  ...CARD_CLIP_IDS,
  'resting', 'ready', 'over', 'asleep', 'round',
  ...(Object.keys(COMPLETION_CLIPS) as ClipId[]),
  ...(Object.keys(STANDING_CLIPS) as ClipId[]),
];
const LOOK = { hairStyle: 'short', accessory: 'none', floor: true } as const;

const partsOf = ({ pose, fx }: Keyframe): Part[] => {
  const { scene, betweenLegs, between, farHand, held, balls } = equipmentOf(drawnPose(pose, fx), fx);
  return [scene, ...(betweenLegs ? [betweenLegs] : []), ...(between ? [between] : []), ...(farHand ? [farHand] : []), ...held, ...balls]
    .flatMap((equipment) => equipment.parts);
};
const frames = paintedFrames(ALL_CLIPS).map(({ id, index, frame }) => ({ name: `${id} frame ${index}`, frame }));

/** Where a shape is measured, and which way is across it, in units. */
const probe = (shape: Shape): { at: Point; across: Point } => {
  if (shape.kind === 'disc') return { at: shape.at, across: [1, 0] };
  if (shape.kind === 'polygon') {
    const mean = (axis: 0 | 1) => shape.points.reduce((sum, point) => sum + point[axis], 0) / shape.points.length;
    return { at: [mean(0), mean(1)], across: [0, 1] };
  }
  const [dx, dy] = [shape.to[0] - shape.from[0], shape.to[1] - shape.from[1]];
  const at: Point = [shape.from[0] + dx / 2, shape.from[1] + dy / 2];
  if (shape.kind === 'rect') return { at, across: Math.abs(dx) < Math.abs(dy) ? [1, 0] : [0, 1] };
  const length = Math.hypot(dx, dy);
  return { at, across: length ? [-dy / length, dx / length] : [1, 0] };
};

/** The pixels one part paints on its own, keyed `x,y`. */
const painted = (piece: Part): Map<string, { m?: string; l?: number }> => {
  const canvas = new Canvas(SCALE);
  piece.paint(canvas);
  const cells = canvas.grid.flatMap((row, y) => row.flatMap((cell, x): [string, { m?: string; l?: number }][] =>
    (cell ? [[`${x},${y}`, cell]] : [])));
  return new Map([...cells, ...canvas.fine.map(({ x, y }): [string, object] => [`${x},${y}`, {}])]);
};

/**
 * How far the paint runs unbroken across a shape through where it is measured,
 * in pixels: one sample a pixel along the steeper axis, so a slope counts true.
 */
const widthAcross = (pixels: ReturnType<typeof painted>, shape: Shape) => {
  const { at: [x, y], across: [ax, ay] } = probe(shape);
  const [cx, cy] = [x * SCALE + (SCALE - 1) / 2, y * SCALE + (SCALE - 1) / 2];
  const step = 1 / Math.max(Math.abs(ax), Math.abs(ay));
  const covered = (k: number) => pixels.has(`${Math.round(cx + ax * k * step)},${Math.round(cy + ay * k * step)}`);
  if (!covered(0)) return 0;
  let [first, last] = [0, 0];
  while (covered(first - 1)) first -= 1;
  while (covered(last + 1)) last += 1;
  return (last - first + 1) * step;
};

const thinShapes = (piece: Part) => {
  const pixels = painted(piece);
  return piece.shapes.map((shape) => widthAcross(pixels, shape)).filter((width) => width < MIN_WIDTH[piece.name]);
};

/** Every distinct piece of equipment the clips draw, and the first frame that draws it. */
const drawn = () => {
  const distinct = new Map<string, { piece: Part; name: string }>();
  for (const { name, frame } of frames) {
    for (const piece of partsOf(frame)) {
      const key = JSON.stringify([piece.name, piece.shapes]);
      if (!distinct.has(key)) distinct.set(key, { piece, name });
    }
  }
  return [...distinct.values()];
};

/**
 * Whether a fair share of a part's pixels are what the frame shows there; the
 * character covers the rest (a hand over a grip, a leg over the machine's arm).
 */
const shows = (piece: Part, frame: SpriteFrame) => {
  const shown = new Map(frame.pixels.flatMap((run) => Array.from({ length: run.w }, (_, dx): [string, string] =>
    [`${run.x + dx},${run.y}`, `${run.m} ${run.l}`])));
  for (const { x, y } of frame.overlay) shown.set(`${x},${y}`, 'undefined undefined');
  const pixels = [...painted(piece)];
  return pixels.filter(([at, { m, l }]) => shown.get(at) === `${m} ${l}`).length * 4 > pixels.length;
};

describe('the equipment at 4×', () => {
  const pieces = drawn();

  it('draws every kind of part in some clip', () => {
    expect([...new Set(pieces.map(({ piece }) => piece.name))].sort()).toEqual(Object.keys(MIN_WIDTH).sort());
  });

  it('is at least its stated width across, in every clip that draws it', () => {
    const thin = pieces.flatMap(({ piece, name }) => {
      const widths = thinShapes(piece);
      return widths.length ? [`${piece.name} in ${name}: ${widths.join(', ')} of ${MIN_WIDTH[piece.name]} px`] : [];
    });
    expect(thin).toEqual([]);
  });

  it('is what the frames show, not the 1× lines', () => {
    const hidden = new Set(Object.keys(MIN_WIDTH));
    for (const { frame } of frames) {
      const wanted = partsOf(frame).filter((piece) => hidden.has(piece.name));
      if (!wanted.length) continue;
      const shown = drawPose(frame.pose, frame.fx, LOOK, SCALE);
      for (const piece of wanted) if (shows(piece, shown)) hidden.delete(piece.name);
      if (!hidden.size) break;
    }
    expect([...hidden]).toEqual([]);
  });
});

describe('the width check', () => {
  /** A part painted as a 1 px line from pixel (12, 12) down and `lean` pixels across for each down. */
  const hairline = (lean: 0 | 1): Part => ({
    name: 'tube',
    shapes: [capsule([3, 3], [3 + 9 * lean, 12], 1.5)],
    paint: (canvas) => {
      for (let k = 0; k <= 36; k += 1) canvas.dot(13 + k * lean, 13 + k, { m: 'bar', l: 1, fixed: true });
    },
  });

  it.each([0, 1] as const)('catches a part drawn as a 1 px line, leaning %i', (lean) => {
    const [width] = thinShapes(hairline(lean));
    expect(width).toBeLessThan(2);
  });

  it('passes a tube of its width, upright or leaning', () => {
    expect(thinShapes(part('tube', STEEL, [capsule([3, 3], [3, 12], 1.5), capsule([3, 3], [12, 9], 1.5)]))).toEqual([]);
  });
});
