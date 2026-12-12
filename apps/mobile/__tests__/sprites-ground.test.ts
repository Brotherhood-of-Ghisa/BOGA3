import { CARD_CLIP_IDS, clipFrames, type ClipId } from '@/src/sprites/clips';
import { COMPLETION_CLIPS } from '@/src/sprites/completion-clips';
import { STANDING_CLIPS } from '@/src/sprites/idle-clips';
import { drawPose, SPRITE_GRID, type PixelRun } from '@/src/sprites/raster';
import { REST_STAND } from '@/src/sprites/rig';

// Feet stand on the ground, not in it: row 30 is the floor line, and no body
// part, equipment or prop spills into it or below. Without the floor line, row
// 30 holds only the outline under what rests on the ground. The far foot wears
// its shoe even when the pose leaves the far leg to follow the near one.

const FLOOR_ROW = 30;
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
// What may sit on the ground row: the floor line, or with no floor, an outline.
const allowedOnGround = (run: PixelRun, floor: boolean) =>
  run.y === FLOOR_ROW && (run.m === 'floor' || (!floor && run.l === 3));

describe('the ground', () => {
  it('keeps every frame of every clip above the floor row, with or without the floor line', () => {
    const sunk = LOOKS.flatMap(look => ALL_CLIPS.flatMap(id => clipFrames(id, look).flatMap((frame, index) =>
      frame.pixels.some(run => run.y >= FLOOR_ROW && !allowedOnGround(run, look.floor)) ? [`${id} frame ${index} (floor ${look.floor})`] : [])));
    expect(sunk).toEqual([]);
  });

  it('draws the floor line unbroken under the feet when it is shown, and not at all when it is off', () => {
    const shown = drawPose(REST_STAND, { tick: 0 }, LOOKS[0]).pixels;
    const floorRow = shown.filter(run => run.y === FLOOR_ROW);
    expect(floorRow).toEqual([{ x: 3, y: FLOOR_ROW, w: 26, m: 'floor', l: 1 }]);
    expect(cellsIn(drawPose(REST_STAND, { tick: 0 }, LOOKS[1]).pixels, run => run.y >= FLOOR_ROW && run.m === 'floor')).toBe(0);
  });

  it('stands the shoes on the floor: the soles sit on the row above it', () => {
    const shoes = drawPose(REST_STAND, { tick: 0 }, LOOKS[0]).pixels.filter(run => run.m === 'shoe');
    expect(Math.max(...shoes.map(run => run.y))).toBe(FLOOR_ROW - 1);
    expect(SPRITE_GRID).toBeGreaterThan(FLOOR_ROW);
  });

  it('keeps the outline under the soles when there is no floor line', () => {
    const bare = drawPose(REST_STAND, { tick: 0 }, LOOKS[1]).pixels;
    const soles = bare.filter(run => run.m === 'shoe' && run.y === FLOOR_ROW - 1 && run.l !== 3);
    const edge = bare.filter(run => run.y === FLOOR_ROW);
    expect(soles.length).toBeGreaterThan(0);
    expect(edge.length).toBeGreaterThan(0);
    expect(edge.every(run => run.l === 3 && run.m === 'shoe')).toBe(true);
    expect(bare.some(run => run.y > FLOOR_ROW)).toBe(false);
  });
});

describe('the far foot', () => {
  it('wears a shoe behind the near one when the pose gives the far leg no joints of its own', () => {
    expect(REST_STAND.far).toBeUndefined();
    const shoes = drawPose(REST_STAND, { tick: 0 }, LOOKS[0]).pixels.filter(run => run.m === 'shoe' && run.l !== 3);
    // The near shoe's heel is at the ankle; the far shoe reaches a pixel further back.
    expect(Math.min(...shoes.map(run => run.x))).toBeLessThanOrEqual(REST_STAND.ankle[0] - 2);
  });
});
