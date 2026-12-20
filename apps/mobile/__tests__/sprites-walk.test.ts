import { DEFAULT_SPRITE_CHARACTER } from '@/src/sprites/character';
import { clipById } from '@/src/sprites/clips';
import { LIFT_EXITS } from '@/src/sprites/exits';
import { drawPose } from './helpers/sprite-primitive-pose';
import { MAX_STEP_PX, poseStep, REST_STAND, type Keyframe, type Point } from '@/src/sprites/rig';
import { BOUNCY, JOG, kneeFor, PACE, SHUFFLE, SNEAK, STRUT, travelPerFrame, walkBetween, walkPose } from '@/src/sprites/walk';
import {
  anchorOf, bareKeyframes, finishFrames, GAITS, isBare, LAYERED, MIN_WALK_UNITS, nextWalk, riseFrames, sinkFrames, standingBare,
  walkFrames, walkRange, walkRotation, withPoofs, WALK_EDGE_UNITS,
} from '@/src/sprites/walk-plan';

// Walking along a button ([[sprites.bottom-replay]], [[sprites.placement]]):
// the gait, where it walks next, and the equipment going and coming.

const LOOK = { hairStyle: DEFAULT_SPRITE_CHARACTER.hairStyle, accessory: DEFAULT_SPRITE_CHARACTER.accessory, floor: false };
const length = (a: Point, b: Point) => Math.hypot(b[0] - a[0], b[1] - a[1]);
const THIGH = length(REST_STAND.hip, REST_STAND.knee);
const SHIN = length(REST_STAND.knee, REST_STAND.ankle);
const ALL_GAITS = { JOG, STRUT, BOUNCY, SNEAK, SHUFFLE, PACE };

describe('the gait', () => {
  it.each(Object.entries(ALL_GAITS))('%s keeps both legs their length and both feet off the floor below', (_, gait) => {
    for (let index = 0; index < gait.frames; index += 1) {
      const pose = walkPose(index, gait);
      for (const [knee, ankle] of [[pose.knee, pose.ankle], [pose.far!.knee!, pose.far!.ankle!]]) {
        expect(length(pose.hip, knee)).toBeCloseTo(THIGH, 1);
        expect(length(knee, ankle)).toBeLessThanOrEqual(SHIN + 0.05);
        expect(ankle[1]).toBeLessThanOrEqual(29);
      }
      expect(pose.toe[1]).toBeLessThanOrEqual(29);
    }
  });

  it.each(Object.entries(ALL_GAITS))('%s slides a planted foot back exactly as far as the sprite travels: it never skates', (_, gait) => {
    const planted = (index: number) => {
      const phase = (index % gait.frames) / gait.frames;
      return phase < gait.duty && (index + 1) % gait.frames / gait.frames < gait.duty && (index + 1) % gait.frames !== 0;
    };
    let checked = 0;
    for (let index = 0; index < gait.frames - 1; index += 1) {
      if (!planted(index)) continue;
      const slide = walkPose(index + 1, gait).ankle[0] - walkPose(index, gait).ankle[0];
      expect(slide).toBeCloseTo(-travelPerFrame(gait), 5);
      checked += 1;
    }
    expect(checked).toBeGreaterThan(0);
  });

  it('bends the knee forward', () => {
    expect(kneeFor([14, 18], [14, 28])[0]).toBeGreaterThan(14);
  });

  it('walks from one place to another facing its way, into its stride and out within the 3-pixel rule', () => {
    const frames = walkBetween({ from: 40, to: 10, gait: JOG, hipX: 14 });
    expect(frames.every((frame) => frame.left)).toBe(true);
    expect(frames[0].along).toBe(40);
    expect(frames[frames.length - 1].along).toBe(10);
    frames.slice(1).forEach((frame, index) => expect(frame.along).toBeLessThanOrEqual(frames[index].along));
    const poses = [REST_STAND, ...frames.map((frame) => frame.keyframe.pose)];
    expect(poseStep(poses[0], poses[1])).toBeLessThanOrEqual(MAX_STEP_PX);
    expect(poses[poses.length - 1]).toEqual(REST_STAND);
    expect(walkBetween({ from: 10, to: 40, gait: JOG, hipX: 14 }).every((frame) => !frame.left)).toBe(true);
  });
});

describe('where it walks next', () => {
  const range = { min: -40, max: 40 };

  it('goes a quarter of the button away or more, inside it, never in the same gait twice running', () => {
    let rotation = walkRotation('def-squat');
    let from = 0;
    let gait = -1;
    const layered = new Set<number | null>();
    for (let draw = 0; draw < 60; draw += 1) {
      const next = nextWalk(rotation, from, range)!;
      expect(Math.abs(next.walk.to - from)).toBeGreaterThanOrEqual(Math.max(MIN_WALK_UNITS, 20));
      expect(next.walk.to).toBeGreaterThanOrEqual(range.min);
      expect(next.walk.to).toBeLessThanOrEqual(range.max);
      expect(next.walk.gait).not.toBe(gait);
      layered.add(next.walk.layered);
      gait = next.walk.gait;
      from = next.walk.to;
      rotation = next.rotation;
    }
    // Plain walks and every layered idle turn up.
    expect(layered).toEqual(new Set([null, ...LAYERED.map((_, index) => index)]));
  });

  it('draws the same walks for the same exercise', () => {
    expect(nextWalk(walkRotation('a'), 0, range)).toEqual(nextWalk(walkRotation('a'), 0, range));
  });

  it('has no walk when the button leaves no room', () => {
    expect(nextWalk(walkRotation('a'), 0, { min: -5, max: 5 })).toBeNull();
  });

  it('rotates jog, strut, bouncy and sneak', () => {
    expect(GAITS).toEqual([JOG, STRUT, BOUNCY, SNEAK]);
  });

  it('spans the lane from where the frame rests, less the edge, or none when too narrow', () => {
    // A 358 pt button, the 64 pt sprite centred: 147 pt either side.
    expect(walkRange(358, 147, 64)).toEqual({ min: -73.5 + WALK_EDGE_UNITS, max: 73.5 - WALK_EDGE_UNITS });
    expect(walkRange(100, 18, 64)).toBeNull();
  });
});

describe('the frames of a walk', () => {
  it('plays a layered idle where it stands, walks on with its upper body, and finishes it where it stopped', () => {
    const phone = LAYERED.findIndex((layer) => layer.clip === 'idle/phone-scroll');
    const frames = walkFrames({ to: -30, gait: 0, layered: phone }, { along: 0, left: false }, 'squat');
    const clip = clipById('idle/phone-scroll').keyframes;
    const firstPhone = clip.findIndex((frame) => frame.fx.phone);
    expect(frames.slice(0, firstPhone).every((frame) => frame.along === 0 && !frame.left)).toBe(true);
    const moving = frames.filter((frame) => frame.along !== 0 && frame.along !== -30);
    expect(moving.length).toBeGreaterThan(0);
    expect(moving.every((frame) => frame.keyframe.fx.phone && frame.left)).toBe(true);
    expect(frames[frames.length - 1]).toMatchObject({ along: -30, left: true });
    expect(frames[frames.length - 1].keyframe.pose).toEqual(clip[clip.length - 1].pose);
  });

  it('walks beside where the equipment was, its hip where it stood', () => {
    const frames = walkFrames({ to: 30, gait: 1, layered: null }, { along: 0, left: false }, 'bench');
    expect(anchorOf('bench')).toBe(REST_STAND.hip[0] + LIFT_EXITS.bench!.spot.dx);
    expect(frames.every((frame) => frame.keyframe.fx.scene === undefined)).toBe(true);
    const strides = frames.filter((frame) => frame.along !== 0 && frame.along !== 30);
    expect(strides.every((frame) => frame.keyframe.pose.hip[0] === anchorOf('bench'))).toBe(true);
    expect(frames[frames.length - 1].keyframe.pose).toEqual(standingBare('bench').pose);
  });
});

describe('the equipment going and coming', () => {
  it('sinks through the floor, rumbling first, and rises back with a pop, standing at the spot throughout', () => {
    const sink = sinkFrames('bench');
    expect(sink.map((frame) => frame.fx.sink).slice(0, 4)).toEqual([1, 0, 1, 0]);
    expect(sink[sink.length - 1].fx.sink).toBe(32);
    const rise = riseFrames('bench', null);
    expect(rise[0].fx.sink).toBe(32);
    expect(rise.some((frame) => (frame.fx.sink ?? 0) < 0)).toBe(true);
    expect(rise[rise.length - 1].fx).toMatchObject({ scene: 'bench' });
    expect(rise[rise.length - 1].fx.sink).toBeUndefined();
    expect([...sink, ...rise].every((frame) => frame.off === 1 && frame.fx.scene === 'bench')).toBe(true);
  });

  it('rises from as far down as it is on screen', () => {
    const halfway = sinkFrames('bench')[9];
    const rise = riseFrames('bench', halfway);
    expect(rise[0].fx.sink!).toBeLessThan(halfway.fx.sink!);
  });

  it('finishes a move cut short from where it is: back up for the lift, on down otherwise', () => {
    const halfway = sinkFrames('bench')[9];
    expect(finishFrames('bench', halfway, true)).toEqual(riseFrames('bench', halfway));
    const down = finishFrames('bench', halfway, false);
    expect(down[0].fx.sink).toBe(halfway.fx.sink);
    expect(down.at(-1)!.fx.sink).toBe(32);
    expect(finishFrames('bench', standingBare('bench'), false)).toEqual([]);
    expect(finishFrames('bench', riseFrames('bench', null).at(-1)!, false)).toEqual([]);
  });

  it('has nothing to sink for a lift off equipment', () => {
    expect(sinkFrames('squat')).toEqual([]);
    expect(riseFrames(null, null)).toEqual([]);
  });

  it('knows a frame is bare when the equipment is gone, sinking or rising', () => {
    expect(isBare('bench', standingBare('bench'))).toBe(true);
    expect(isBare('bench', sinkFrames('bench')[6])).toBe(true);
    expect(isBare('bench', riseFrames('bench', null).at(-1)!)).toBe(false);
    expect(isBare('squat', standingBare('squat'))).toBe(false);
    expect(isBare('bench', null)).toBe(false);
  });

  it('plays standing clips bare at the spot, the same frames each time', () => {
    const clip = clipById('idle/fidget').keyframes;
    const bare = bareKeyframes(clip, 'pullup');
    expect(bareKeyframes(clip, 'pullup')).toBe(bare);
    expect(bare[0].fx.scene).toBeUndefined();
    expect(bare[0].pose.hip[0]).toBe(clip[0].pose.hip[0] + LIFT_EXITS.pullup!.spot.dx);
  });

  it('puffs a plate set down or picked up off equipment, never one on it', () => {
    const held: Keyframe = { pose: { ...REST_STAND, plate: [11, 10, 3.5] }, fx: { tick: 0 } };
    const empty: Keyframe = { pose: REST_STAND, fx: { tick: 0 } };
    const down = withPoofs([held, held, held, empty, empty, empty, empty, empty, empty]);
    expect(down.filter((frame) => frame.fx.poof).length).toBe(8);
    expect(down[3].fx.poof).toMatchObject({ x: 11, y: 10 });
    const up = withPoofs([empty, empty, empty, held, held]);
    expect(up.some((frame) => frame.fx.poof)).toBe(true);
    const racked = { ...held, fx: { ...held.fx, scene: 'bench' as const } };
    expect(withPoofs([racked, { ...empty, fx: { ...empty.fx, scene: 'bench' } }]).some((frame) => frame.fx.poof)).toBe(false);
  });
});

describe('drawing it', () => {
  const at = LIFT_EXITS.bench!;
  const standing = riseFrames('bench', null).at(-1)!;

  it('draws sunk equipment out of sight: the character alone', () => {
    const sunk = drawPose(standing.pose, { ...standing.fx, sink: 32, tick: 0 }, LOOK);
    const bare = standingBare('bench');
    expect(sunk).toEqual(drawPose(bare.pose, { tick: 0 }, LOOK));
    expect(at.scene).toBe('bench');
  });

  it('draws equipment partly sunk lower, dust where it crosses the floor, and a puff', () => {
    const whole = drawPose(standing.pose, { ...standing.fx, tick: 0 }, LOOK);
    const half = drawPose(standing.pose, { ...standing.fx, sink: 12, dust: 0.5, tick: 0 }, LOOK);
    expect(half.pixels.length).not.toEqual(whole.pixels.length);
    expect(half.overlay.length).toBeGreaterThan(whole.overlay.length);
    const plain = drawPose(REST_STAND, { tick: 0 }, LOOK);
    expect(drawPose(REST_STAND, { tick: 0, poof: { x: 11, y: 10, t: 0.4 } }, LOOK).overlay.length).toBeGreaterThan(plain.overlay.length);
  });

  it('draws the risen equipment exactly as the lift draws it at its spot', () => {
    expect(drawPose(standing.pose, { ...standing.fx, tick: 0 }, LOOK)).toEqual(drawPose(standing.pose, { scene: 'bench', tick: 0 }, LOOK));
  });
});
