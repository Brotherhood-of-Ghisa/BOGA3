import { CARD_CLIP_IDS, clipById, type ClipId } from '@/src/sprites/clips';
import { COMPLETION_CLIPS } from '@/src/sprites/completion-clips';
import { STANDING_CLIPS } from '@/src/sprites/idle-clips';
import { drawPose } from './helpers/sprite-primitive-pose';
import { type PixelRun, type SpriteFrame, type SpriteLook } from '@/src/sprites/raster';
import { REST_STAND } from '@/src/sprites/rig';
import { OVERLAY_ONLY, paintedFrames } from './helpers/sprite-frames';

// Feet stand on the ground, not in it: row 30 is the floor line, and no body
// part, equipment or prop spills into it or below. Row 30 holds the floor line
// where it is shown, and elsewhere the outline under whatever rests on the
// ground. The far foot wears its shoe even when the pose leaves the far leg to
// follow the near one. All of it holds at every scale: a unit is `scale` pixels,
// the floor line one unit thick and the outline one pixel.

const SCALES = [1, 2, 4];
const FLOOR_ROW = 30;
const FLOOR_LINE = { from: 3, to: 28 };
const ALL_CLIPS: readonly ClipId[] = [
  ...CARD_CLIP_IDS,
  'resting', 'ready', 'over', 'asleep', 'round',
  ...(Object.keys(COMPLETION_CLIPS) as ClipId[]),
  ...(Object.keys(STANDING_CLIPS) as ClipId[]),
];
const LOOKS = [
  { hairStyle: 'short', accessory: 'none', floor: true },
  { hairStyle: 'ponytail', accessory: 'belt', floor: false },
] as const;
const cellsIn = (runs: readonly PixelRun[], keep: (run: PixelRun) => boolean) => runs.filter(keep).length;
const cellsOf = (runs: readonly PixelRun[]) => runs.flatMap(run => Array.from({ length: run.w }, (_, dx) => ({ ...run, x: run.x + dx, w: 1 })));

const painted = paintedFrames(ALL_CLIPS);
/** The scales above 1× that take turns at the distinct frames. */
const ABOVE_1X = [2, 4];
/**
 * The frames a scale's ground rules check, each in its look: at 1× every
 * distinct frame in both looks; above it, each distinct frame once, at 2× or 4×
 * by turns and in one look or the other, so every frame is checked above 1× too.
 */
const checkedAt = (scale: number) => (scale === 1
  ? LOOKS.flatMap(look => painted.map(({ id, index, frame }) => ({ id, index, frame, look })))
  : painted.flatMap(({ id, index, frame }, at) => (ABOVE_1X[at % ABOVE_1X.length] === scale
    ? [{ id, index, frame, look: LOOKS[Math.floor(at / ABOVE_1X.length) % LOOKS.length] }]
    : [])));

it('checks every distinct frame above 1× once, with both looks used at each scale', () => {
  const above = ABOVE_1X.map(checkedAt);
  expect(above.flat().map(({ id, index }) => `${id} ${index}`).sort()).toEqual(painted.map(({ id, index }) => `${id} ${index}`).sort());
  for (const frames of above) expect(new Set(frames.map(({ look }) => look))).toEqual(new Set(LOOKS));
});

// The distinct frames stand for the rest only while the overlay-only effects paint no pixels.
it('paints the same pixels with the overlay-only effects as without them, in every clip that uses them', () => {
  const seen = new Set<string>();
  const differ: string[] = [];
  for (const id of ALL_CLIPS) {
    const { keyframes, tail } = clipById(id);
    [...keyframes, ...tail].forEach(({ pose, fx }, index) => {
      const overlay = Object.keys(fx).filter(name => OVERLAY_ONLY.has(name) || (name === 'tick' && !fx.balls)).sort();
      const key = `${id} ${overlay.join()}`;
      if (overlay.length === 0 || seen.has(key)) return;
      seen.add(key);
      const bare = { ...Object.fromEntries(Object.entries(fx).filter(([name]) => !overlay.includes(name))), tick: overlay.includes('tick') ? 0 : fx.tick } as typeof fx;
      for (const scale of [1, 2]) {
        const pixels = (effects: typeof fx) => JSON.stringify(drawPose(pose, effects, LOOKS[0], scale).pixels);
        if (pixels(fx) !== pixels(bare)) differ.push(`${id} frame ${index} at ${scale}× (${overlay.join(', ')})`);
      }
    });
  }
  expect(seen.size).toBeGreaterThan(0);
  expect(differ).toEqual([]);
});

describe.each(SCALES)('at scale %i', (scale) => {
  /** The first pixel row of the ground; the floor line and the soles are placed from it. */
  const ground = FLOOR_ROW * scale;
  const onFloorLine = (x: number, floor: boolean) => floor && x >= FLOOR_LINE.from * scale && x < (FLOOR_LINE.to + 1) * scale;
  const draw = (look: SpriteLook) => drawPose(REST_STAND, { tick: 0 }, look, scale);
  // Drawn once, for every rule.
  let cache: { name: string; floor: boolean; frame: SpriteFrame }[] | undefined;
  const drawn = () => (cache ??= checkedAt(scale).map(({ id, index, frame, look }) => (
    { name: `${id} frame ${index}`, floor: look.floor, frame: drawPose(frame.pose, frame.fx, look, scale) })));
  const problems = (bad: (frame: SpriteFrame, floor: boolean) => boolean) =>
    drawn().flatMap(({ name, floor, frame }) => (bad(frame, floor) ? [`${name} (floor ${floor})`] : []));
  // What may sit in the ground: the floor line's one unit, or off it, an outline on the first row.
  const allowedInGround = (run: PixelRun, floor: boolean) => cellsOf([run]).every(cell => (cell.m === 'floor'
    ? onFloorLine(cell.x, floor) && cell.y < ground + scale
    : cell.y === ground && cell.l === 3 && !onFloorLine(cell.x, floor)));
  // Where the row above the ground has something drawn (not its outline) off the floor line, the ground's first row must outline it, and nowhere else.
  const edgeGaps = (frame: SpriteFrame, floor: boolean) => {
    const near = cellsOf(frame.pixels.filter(run => run.y === ground - 1 || run.y === ground));
    const resting = new Set(near.filter(c => c.y === ground - 1 && c.l !== 3 && !onFloorLine(c.x, floor)).map(c => c.x));
    const edge = new Set(near.filter(c => c.y === ground && c.m !== 'floor').map(c => c.x));
    return [...resting].filter(x => !edge.has(x)).length + [...edge].filter(x => !resting.has(x)).length;
  };

  describe('the ground', () => {
    it('keeps the frames it checks above the floor row, with or without the floor line', () => {
      expect(problems((frame, floor) => frame.pixels.some(run => run.y >= ground && !allowedInGround(run, floor)))).toEqual([]);
    });

    it('draws the floor line unbroken under the feet when it is shown, and not at all when it is off', () => {
      const floorRows = draw(LOOKS[0]).pixels.filter(run => run.y >= ground);
      expect(floorRows).toEqual(Array.from({ length: scale }, (_, row) => (
        { x: FLOOR_LINE.from * scale, y: ground + row, w: 26 * scale, m: 'floor', l: 1 })));
      expect(cellsIn(draw(LOOKS[1]).pixels, run => run.y >= ground && run.m === 'floor')).toBe(0);
    });

    it('stands the shoes on the floor: the soles sit on the row above it', () => {
      const shoes = draw(LOOKS[0]).pixels.filter(run => run.m === 'shoe');
      expect(Math.max(...shoes.map(run => run.y))).toBe(ground - 1);
    });

    it('outlines everything resting on the ground where no floor line runs under it, without gaps', () => {
      const bare = cellsOf(draw(LOOKS[1]).pixels);
      const soles = bare.filter(c => c.y === ground - 1 && c.l !== 3).map(c => c.x);
      expect(soles.length).toBeGreaterThan(0);
      expect(bare.filter(c => c.y === ground).map(c => c.x)).toEqual(expect.arrayContaining(soles));
      expect(problems((frame, floor) => edgeGaps(frame, floor) > 0)).toEqual([]);
    });
  });

  describe('the far foot', () => {
    it('wears a shoe behind the near one when the pose gives the far leg no joints of its own', () => {
      expect(REST_STAND.far).toBeUndefined();
      const shoes = draw(LOOKS[0]).pixels.filter(run => run.m === 'shoe' && run.l !== 3);
      // The near shoe's heel is at the ankle; the far shoe reaches a unit further back.
      expect(Math.min(...shoes.map(run => run.x))).toBeLessThan((REST_STAND.ankle[0] - 1) * scale);
    });
  });
});
