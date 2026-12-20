import { HAIR_STYLES, type HairStyle } from '@/src/sprites/character';
import { Canvas, MAX_SPRITE_SCALE, scaleOverlay } from '@/src/sprites/raster-canvas';
import { drawHeadEffects, drawSceneEffects, drawThought } from '@/src/sprites/raster-effects';
import { FACE_INK } from '@/src/sprites/raster-head-shapes';
import { headOf, paintFace, paintHead } from '@/src/sprites/raster-head';
import { drawPose } from './helpers/sprite-primitive-pose';
import { REST_STAND, type Effects, type Point, type Pose } from '@/src/sprites/rig';

// Above 1× the head, hair, face and the effects about it are shapes; at 1× they
// stay hand pixel maps. The two drawings must not drift apart: the eyes and the
// hair land on the same unit points at every scale, however the head is
// turned. And above 1× each is drawn as a shape, not a 1× map blown up.

const SCALES = Array.from({ length: MAX_SPRITE_SCALE - 1 }, (_, index) => index + 2);
const FACES: readonly Pose['face'][] = [undefined, 'up', 'down'];
const EYES: readonly NonNullable<Effects['eyes']>[] = ['dot', 'flat', 'closed', 'wide', 'x'];
/** How far an anchor may sit from its 1× point, in units, on either axis: under half a 1× pixel. */
const TOLERANCE = 0.45;

/** A pixel's centre in units, at scale `s`. */
const unitOf = (pixel: number, s: number) => (pixel - (s - 1) / 2) / s;
const centroid = (points: readonly Point[]): Point => [
  points.reduce((sum, [x]) => sum + x, 0) / points.length,
  points.reduce((sum, [, y]) => sum + y, 0) / points.length,
];

const POSE: Pose = { ...REST_STAND, head: [15, 14] };

const paintedHead = (scale: number, hairStyle: HairStyle, face: Pose['face'], eyes: Effects['eyes']) => {
  const canvas = new Canvas(scale);
  const head = headOf(canvas, { ...POSE, face });
  paintHead(canvas, head, {}, { hairStyle, accessory: 'none' });
  paintFace(canvas, head, { tick: 0, eyes });
  return canvas;
};

/** Where the hair and the eyes sit, in units: the middle of their pixels. */
const anchors = (canvas: Canvas) => {
  const s = canvas.scale;
  const hair = canvas.grid.flatMap((row, y) => row.flatMap((cell, x): Point[] => (cell?.m === 'hair' ? [[unitOf(x, s), unitOf(y, s)]] : [])));
  const eyes: Point[] = [...canvas.overlay.map(({ x, y }): Point => [x, y]), ...canvas.fine.map(({ x, y }): Point => [unitOf(x, s), unitOf(y, s)])];
  return { hair: hair.length ? centroid(hair) : null, eyes: centroid(eyes) };
};

const off = (point: Point | null, from: Point | null) =>
  (point && from ? Math.max(Math.abs(point[0] - from[0]), Math.abs(point[1] - from[1])) : 0);

describe.each(HAIR_STYLES)('the %s head', (hairStyle) => {
  it.each(FACES.flatMap(face => EYES.map(eyes => [face ?? 'right', eyes, face] as const)))(
    'facing %s with %s eyes keeps its eyes and hair on their 1× points at every scale',
    (_, eyes, face) => {
      const one = anchors(paintedHead(1, hairStyle, face, eyes));
      const drift = SCALES.flatMap((scale) => {
        const { hair, eyes: eye } = anchors(paintedHead(scale, hairStyle, face, eyes));
        const worst = Math.max(off(hair, one.hair), off(eye, one.eyes));
        return worst > TOLERANCE ? [`${scale}×: ${worst.toFixed(2)} units`] : [];
      });
      expect(drift).toEqual([]);
      expect(one.hair === null).toBe(hairStyle === 'bald');
    },
  );
});

// ---- not a blown-up pixel map ----

/** A part painted on its own; `face` marks a part that is the face, whose ink the others leave out. */
type Part = { name: string; paint: (canvas: Canvas) => void; face?: true };
const headIn = (canvas: Canvas) => headOf(canvas, POSE);
const effect = (name: string, fx: Effects & { tick: number }): Part =>
  ({ name, paint: (canvas) => drawHeadEffects(canvas, headIn(canvas), fx) });

const PARTS: readonly Part[] = [
  { name: 'head', paint: (canvas) => paintHead(canvas, headIn(canvas), {}, { hairStyle: 'ponytail', accessory: 'headband' }) },
  { name: 'cap', paint: (canvas) => paintHead(canvas, headIn(canvas), {}, { hairStyle: 'buzz', accessory: 'cap' }) },
  ...EYES.map((eyes): Part => ({ name: `${eyes} eyes`, face: true, paint: (canvas) => paintFace(canvas, headIn(canvas), { tick: 0, eyes }) })),
  { name: 'mouth and shades', face: true, paint: (canvas) => paintFace(canvas, headIn(canvas), { tick: 0, mouth: 'open', shades: 0 }) },
  effect('cigar', { tick: 1, cigar: true }),
  effect('sweat', { tick: 1, sweat: true }),
  effect('question mark', { tick: 0, qmark: true }),
  effect('ghost', { tick: 0, ghost: { dy: 0, alpha: 0.8 } }),
  { name: 'Zs', paint: (canvas) => drawSceneEffects(canvas, POSE, { tick: 12, zzz: true }) },
  { name: 'thought', paint: (canvas) => drawThought(canvas, headIn(canvas).at, { size: 3, mark: 'barbell' }) },
];

/**
 * The pixels a part paints at `scale`, its cells and its ink, keyed `x,y` on
 * the grid of scale `on`: a 1× pixel is blown up to its `on`×`on` block. A head
 * effect's own pixels leave out the face's dot eye, which comes with it.
 */
const pixelsOf = ({ paint, face }: Part, scale: number, on: number): Set<string> => {
  const canvas = new Canvas(scale);
  paint(canvas);
  const blow = on / scale;
  const shown = ({ colour }: { colour: string }) => face || colour !== FACE_INK.ink;
  const painted: Point[] = [
    ...canvas.grid.flatMap((row, y) => row.flatMap((cell, x): Point[] => (cell ? [[x, y]] : []))),
    ...canvas.fine.filter(shown).map(({ x, y }): Point => [x, y]),
    ...scaleOverlay(canvas.overlay.filter(shown), scale).map(({ x, y }): Point => [x, y]),
  ];
  return new Set(painted.flatMap(([x, y]) => Array.from({ length: blow * blow }, (_, index) =>
    `${x * blow + (index % blow)},${y * blow + Math.floor(index / blow)}`)));
};

/** Parts whose shapes fill whole units: at 2× they paint the same 2 × 2 blocks as the 1× map. */
const BLOCKS_AT_2X: ReadonlySet<string> = new Set(['dot eyes', 'mouth and shades']);

describe('above 1×', () => {
  it.each(PARTS.map(part => [part.name, part] as const))('draws the %s as a shape at every scale, not its 1× pixels blown up', (_, part) => {
    const blownUpAt = SCALES.filter((scale) => {
      const shaped = pixelsOf(part, scale, scale);
      const blownUp = pixelsOf(part, 1, scale);
      expect(shaped.size).toBeGreaterThan(0);
      const union = new Set([...shaped, ...blownUp]);
      const differing = [...union].filter(pixel => shaped.has(pixel) !== blownUp.has(pixel)).length;
      // A blown-up map would differ in none; a shape reshapes at least a twentieth of the part.
      return differing / union.size <= 0.05;
    });
    expect(blownUpAt).toEqual(BLOCKS_AT_2X.has(part.name) ? [2] : []);
  });
});

/** Where the cloud and the wraps are checked. */
const SCALE = 4;

describe('the thought cloud above 1×', () => {
  it('hides the ink behind it and its outline, and keeps the ink clear of it', () => {
    const canvas = new Canvas(SCALE);
    const at = headIn(canvas).at;
    // The cloud's middle, in units; and a corner of the frame, far from it.
    const middle: Point = [at[0] + 10, at[1] - 2];
    canvas.fine.push({ x: middle[0] * SCALE, y: middle[1] * SCALE, colour: '#000000', alpha: 1 }, { x: 0, y: 0, colour: '#000000', alpha: 1 });
    // A unit block over the cloud's top edge: its top row is clear of the cloud, its bottom row inside.
    canvas.overlay.push({ x: middle[0], y: at[1] - 5.5, colour: '#000000', alpha: 1 }, { x: 0, y: 0, colour: '#000000', alpha: 1 });
    drawThought(canvas, at, { size: 3 });
    expect(canvas.fine.map(({ x, y }) => [x, y])).toEqual([[0, 0]]);
    expect(canvas.overlay.map(({ x, y }) => [x, y])).toEqual([[0, 0]]);
  });
});

describe('wrist wraps above 1×', () => {
  it('are a band round the wrist, wider across the forearm than along it', () => {
    const { elb, hand } = REST_STAND;
    const frame = drawPose(REST_STAND, { tick: 0 }, { hairStyle: 'short', accessory: 'wraps', floor: false }, SCALE);
    // The band's own pixels, its outline left out, in units from where the 1× wrap sits.
    const centre: Point = [hand[0] - 0.6, hand[1] + 0.3];
    const band = frame.pixels.filter(run => run.m === 'acc' && run.l !== 3).flatMap(run => Array.from({ length: run.w }, (_, dx): Point =>
      [unitOf(run.x + dx, SCALE) - centre[0], unitOf(run.y, SCALE) - centre[1]]));
    const length = Math.hypot(hand[0] - elb[0], hand[1] - elb[1]);
    const along: Point = [(hand[0] - elb[0]) / length, (hand[1] - elb[1]) / length];
    const reach = (axis: Point) => Math.max(...band.map(([x, y]) => Math.abs(x * axis[0] + y * axis[1])));
    expect(band.length).toBeGreaterThan(0);
    // Half a unit each way along the arm; across it, past the arm's own half-width of one unit.
    expect(reach(along)).toBeLessThanOrEqual(0.75);
    expect(reach([-along[1], along[0]])).toBeGreaterThanOrEqual(1);
  });
});
