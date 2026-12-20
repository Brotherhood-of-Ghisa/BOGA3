import { SPRITE_ANIMATIONS, type SpriteAnimation } from '@/src/sprites/animations';
import { cardClipId, clipById, type ClipId } from '@/src/sprites/clips';
import { COMPLETION_CLIPS } from '@/src/sprites/completion-clips';
import { entryFrames, exitFrames, floorReach, LIFT_EXITS, shiftPose, standingAt, type LiftExit } from '@/src/sprites/exits';
import { drawPose } from './helpers/sprite-primitive-pose';
import { DIP_BARS, PULLUP_BAR } from '@/src/sprites/raster';
import {
  ARNOLD_DUMBBELL_REST, CROUCH, FLOOR_DUMBBELL_REST, FLOOR_SIT, MAX_STEP_PX, poseStep, PREACHER_LEDGE, STAND, type Keyframe, type Point, type Pose,
} from '@/src/sprites/rig';
import { clipSegment, routine } from '@/src/sprites/routine';

// Leaving and returning to equipment: every BoGa lift that is not standing
// reaches standing through its authored exit and the next rep through its
// entry, never a tween between unrelated poses and never a cut.

const STANDING_LIFTS: readonly SpriteAnimation[] = ['squat', 'deadlift', 'curl', 'kettlebell-swing', 'lying-face-pull', 'plank', 'side-plank', 'lu-raise', 'landmine-press', 'dumbbell-biceps-curl'];
const ON_EQUIPMENT = SPRITE_ANIMATIONS.filter(lift => !STANDING_LIFTS.includes(lift));
const REACTIONS = Object.keys(COMPLETION_CLIPS) as ClipId[];
// The standing segments the logger plays: each reaction, the Phone scroll idle and asleep.
const STANDING_STATES: readonly ClipId[] = [...REACTIONS, 'resting', 'asleep'];

const exitOf = (lift: SpriteAnimation): LiftExit => LIFT_EXITS[lift]!;
const repStart = (lift: SpriteAnimation) => clipById(cardClipId(lift, 'rep')).keyframes[0];
const distance = (from: Point, to: Point) => Math.hypot(to[0] - from[0], to[1] - from[1]);
const same = (from: Point, to: Point) => distance(from, to) < 0.01;
const ARM = distance(STAND.neck, STAND.elb) + distance(STAND.elb, STAND.hand);
const LEG = distance(STAND.hip, STAND.knee) + distance(STAND.knee, STAND.ankle);

/** The largest step between consecutive frames, starting from `from`. */
const largestStep = (from: Keyframe, frames: readonly Keyframe[]) =>
  Math.max(0, ...frames.map((frame, index) => poseStep((index === 0 ? from : frames[index - 1]).pose, frame.pose)));

/** What plays from `onScreen` up to and including the next segment's first frame. */
const leadIn = (onScreen: Keyframe, lift: SpriteAnimation, to: ClipId) => {
  const played = routine(onScreen, [clipSegment(to, 1, lift)]);
  return played.frames.slice(0, played.starts[0] + 1);
};

it('gives every BoGa lift that is not standing an exit and an entry, and none to standing lifts', () => {
  expect(Object.keys(LIFT_EXITS).sort()).toEqual([...ON_EQUIPMENT].sort());
  expect(ON_EQUIPMENT).toHaveLength(14);
});

describe.each(ON_EQUIPMENT)('%s', (lift) => {
  const exit = exitOf(lift);
  const out = exitFrames(exit);
  const back = entryFrames(exit);
  const spot = standingAt(exit.spot);

  it('leaves from the rep\'s start pose for standing at its spot, and comes back onto it, 3 px a frame at most', () => {
    expect(largestStep(repStart(lift), out)).toBeLessThanOrEqual(MAX_STEP_PX);
    expect(poseStep(out.at(-1)!.pose, spot)).toBe(0);
    expect(largestStep({ pose: spot, fx: { tick: 0 } }, back)).toBeLessThanOrEqual(MAX_STEP_PX);
    expect(poseStep(back.at(-1)!.pose, repStart(lift).pose)).toBe(0);
  });

  it('keeps the equipment drawn and marks how far off it each frame is', () => {
    for (const frame of [...out, ...back]) expect(frame.fx.scene).toBe(exit.scene);
    expect(out.map(frame => frame.off)).toEqual([...out.map(frame => frame.off)].sort((a, b) => a! - b!));
    expect([out.at(-1)!.off, back.at(-1)!.off]).toEqual([1, 0]);
    expect(new Set(out.map(frame => frame.transit))).toEqual(new Set(['exit']));
    expect(new Set(back.map(frame => frame.transit))).toEqual(new Set(['entry']));
  });

  it('plays every standing segment beside the equipment, after the exit', () => {
    for (const to of STANDING_STATES) {
      const segment = clipSegment(to, 1, lift);
      expect(segment.keyframes.every(frame => frame.fx.scene === exit.scene && frame.off === 1)).toBe(true);
      for (const from of ['waiting', 'rep'] as const) {
        for (const onScreen of clipById(cardClipId(lift, from)).keyframes) {
          const played = leadIn(onScreen, lift, to);
          const exitAt = played.findIndex(frame => frame.transit === 'exit');
          const lastExit = played.findLastIndex(frame => frame.transit === 'exit');
          // No frame stands at the spot before the exit has played to its end there.
          expect(exitAt).toBeGreaterThanOrEqual(0);
          expect(played.slice(0, lastExit).every(frame => frame.off !== 1)).toBe(true);
          expect(poseStep(played[lastExit].pose, spot)).toBe(0);
          expect(played.some(frame => frame.transit === 'entry')).toBe(false);
        }
      }
    }
  });

  it('plays the entry before a rep that follows a standing frame', () => {
    for (const from of STANDING_STATES) {
      for (const onScreen of clipSegment(from, 1, lift).keyframes) {
        const played = leadIn(onScreen, lift, cardClipId(lift, 'rep'));
        const lastEntry = played.findLastIndex(frame => frame.transit === 'entry');
        expect(lastEntry).toBeGreaterThanOrEqual(0);
        expect(poseStep(played[lastEntry].pose, repStart(lift).pose)).toBe(0);
        expect(played.some(frame => frame.transit === 'exit')).toBe(false);
      }
    }
  });

  it('lies down to sleep and gets up again through a crouch and a sit, at its spot', () => {
    const [crouch, sit] = [shiftPose(CROUCH, exit.spot.dx), shiftPose(FLOOR_SIT, exit.spot.dx)];
    const stops = (played: Keyframe[]) => [crouch, sit].map(pose => played.findIndex(frame => poseStep(frame.pose, pose) === 0));
    // What the lift left on its equipment (the racked bar, the handle) stays drawn at the spot.
    const { plate, handle } = exit.spot.parked;
    const keepsEquipment = (played: Keyframe[]) => played.filter(frame => frame.off === 1).forEach(frame => {
      expect(frame.pose.plate).toEqual(plate);
      expect(frame.pose.handle).toEqual(handle);
    });
    const down = leadIn(repStart(lift), lift, 'asleep');
    const [crouchDown, sitDown] = stops(down);
    expect(crouchDown).toBeGreaterThanOrEqual(0);
    expect(sitDown).toBeGreaterThan(crouchDown);
    keepsEquipment(down);
    for (const [from, to] of [['asleep', cardClipId(lift, 'rep')], ['wipeout', cardClipId(lift, 'waiting')]] as const) {
      const up = leadIn(clipSegment(from, 1, lift).keyframes.at(-1)!, lift, to);
      const [crouchUp, sitUp] = stops(up);
      expect(sitUp).toBeGreaterThanOrEqual(0);
      expect(crouchUp).toBeGreaterThan(sitUp);
      keepsEquipment(up);
    }
  });

  it('gets back on within 3 px a frame from a standing pose up to a step away from its spot', () => {
    for (const dx of [-MAX_STEP_PX, MAX_STEP_PX]) {
      const pose = standingAt({ ...exit.spot, dx: exit.spot.dx + dx });
      const onScreen: Keyframe = { pose, fx: { tick: 0, ...exit.spot.fx, scene: exit.scene }, off: 1 };
      expect(largestStep(onScreen, leadIn(onScreen, lift, cardClipId(lift, 'rep')))).toBeLessThanOrEqual(MAX_STEP_PX);
    }
  });

  it('picks up mid-way when interrupted during its exit or its entry', () => {
    for (const onScreen of out) {
      const played = leadIn(onScreen, lift, cardClipId(lift, 'rep'));
      expect(largestStep(onScreen, played)).toBeLessThanOrEqual(MAX_STEP_PX);
      expect(played.every(frame => frame.off !== 1)).toBe(true);
    }
    for (const onScreen of back) {
      const played = leadIn(onScreen, lift, 'fist-pump');
      expect(largestStep(onScreen, played)).toBeLessThanOrEqual(MAX_STEP_PX);
      expect(played.length).toBeLessThanOrEqual(out.length + clipSegment('fist-pump', 1, lift).keyframes.length + 12);
    }
  });
});

// Contact points: hands on the bar or handle and hips on the seat hold
// through each exit and entry until the authored release. Equipment geometry
// comes from the rasteriser: the pull-up bar, and drawing the machines.
describe('contact points', () => {
  it('bench: the hands stay on the bar until it is back on the rack', () => {
    const rack = exitOf('bench').spot.parked.plate!;
    for (const frame of [...exitFrames(exitOf('bench')), ...entryFrames(exitOf('bench'))]) {
      const plate = frame.pose.plate!;
      if (!same([plate[0], plate[1]], [rack[0], rack[1]])) expect(same(frame.pose.hand, [plate[0], plate[1]])).toBe(true);
    }
  });

  it.each(['pullup', 'weighted-pullup'] as const)('%s: the hands hold the bar until the drop, and are on it again from the jump', (lift) => {
    const [from, to, barY] = PULLUP_BAR;
    const onBar = (frame: Keyframe) => frame.pose.hand[1] === barY && frame.pose.hand[0] >= from && frame.pose.hand[0] <= to;
    const out = exitFrames(exitOf(lift)).map(onBar);
    const back = entryFrames(exitOf(lift)).map(onBar);
    // On the bar, then off it for good; off it, then on it for good.
    expect(out.slice(out.indexOf(false)).every(held => !held)).toBe(true);
    expect(out[0]).toBe(true);
    expect(back.slice(back.indexOf(true)).every(Boolean)).toBe(true);
    expect(back.at(-1)).toBe(true);
  });

  it('parallel-dips: the hands hold the bar until the step-off, and are on it again from the mount', () => {
    const [from, to, barY] = DIP_BARS;
    const onBar = (frame: Keyframe) => frame.pose.hand[1] === barY && frame.pose.hand[0] >= from && frame.pose.hand[0] <= to;
    const out = exitFrames(exitOf('parallel-dips')).map(onBar);
    const back = entryFrames(exitOf('parallel-dips')).map(onBar);
    expect(out.slice(out.indexOf(false)).every(held => !held)).toBe(true);
    expect(out[0]).toBe(true);
    expect(back.slice(back.indexOf(true)).every(Boolean)).toBe(true);
    expect(back.at(-1)).toBe(true);
  });

  it.each(['pushdown', 'triceps-pushdown-v-bar'] as const)('%s: the handle goes straight back under the pulley when let go, and stays in the hands once gripped', (lift) => {
    const rest = exitOf(lift).spot.parked.handle!;
    /** Once let go the handle only rises to the pulley; gripped there, it stays in the hands. */
    const handled = (frames: readonly Keyframe[]) => {
      const gripped = frames.findIndex((frame, index) => index > 0 && same(frame.pose.handle!, rest) && same(frame.pose.hand, rest));
      const loose = frames.slice(0, gripped === -1 ? frames.length : gripped).map(frame => distance(frame.pose.handle!, rest));
      loose.slice(1).forEach((gap, index) => expect(gap).toBeLessThanOrEqual(loose[index] + 0.01));
      if (gripped !== -1) expect(frames.slice(gripped).every(frame => same(frame.pose.hand, frame.pose.handle!))).toBe(true);
    };
    const out = exitFrames(exitOf(lift));
    handled(out);
    expect(distance(out.at(-1)!.pose.handle!, rest)).toBe(0);
    handled(entryFrames(exitOf(lift)));
    // An exit turned back for a rep, from any frame of it or of its lead-in, still lets go fully, then reaches up again.
    const leaving = leadIn(clipById(cardClipId(lift, 'waiting')).keyframes[0], lift, 'fist-pump');
    for (const onScreen of [...out, ...leaving]) handled([onScreen, ...leadIn(onScreen, lift, cardClipId(lift, 'rep'))]);
    // An entry cut short for a standing clip puts the handle back the way it came: at rest or in the hands, never loose.
    const entering = leadIn(clipSegment('fist-pump', 1, lift).keyframes.at(-1)!, lift, cardClipId(lift, 'rep')).filter(frame => frame.transit === 'entry');
    expect(entering.some(frame => frame.transit === 'entry' && same(frame.pose.hand, frame.pose.handle!))).toBe(true);
    for (const onScreen of entering) {
      for (const frame of [onScreen, ...leadIn(onScreen, lift, 'fist-pump')]) {
        expect(same(frame.pose.handle!, rest) || same(frame.pose.hand, frame.pose.handle!)).toBe(true);
      }
    }
  });

  const SEATED: readonly SpriteAnimation[] = [
    'preacher-curl', 'dumbbell-preacher-curl', 'seated-leg-curl-machine', 'seated-leg-extension-machine',
    'dumbbell-arnold-press', 'smith-incline-bench-press-60',
  ];
  it.each(SEATED)('%s: the hips stay on the seat until the weight is let go and the feet are on the floor', (lift) => {
    const seat = repStart(lift).pose.hip;
    for (const frame of [...exitFrames(exitOf(lift)), ...entryFrames(exitOf(lift))]) {
      if (same(frame.pose.hip, seat)) continue;
      expect(frame.pose.ankle[1]).toBe(29);
      // Let go: the dumbbells down, the machine arm parked, or the hands off the bar or out of the rep's grip.
      const plate = frame.pose.plate;
      const offBar = plate ? !same(frame.pose.hand, [plate[0], plate[1]]) : !same(frame.pose.hand, repStart(lift).pose.hand);
      expect(Boolean(frame.fx.dumbbellsDown || frame.fx.parked) || offBar).toBe(true);
    }
  });

  it.each([
    ['dumbbell-bench-press', FLOOR_DUMBBELL_REST], ['dumbbell-arnold-press', ARNOLD_DUMBBELL_REST],
  ] as const)('%s: the dumbbells stay in the hands until they are set on the floor where they rest', (lift, rest) => {
    const out = exitFrames(exitOf(lift));
    const setDown = out.findIndex(frame => frame.fx.dumbbellsDown);
    expect(same(out[setDown].pose.hand, rest)).toBe(true);
    expect(out.slice(setDown).every(frame => frame.fx.dumbbellsDown)).toBe(true);
    const back = entryFrames(exitOf(lift));
    const pickedUp = back.findIndex(frame => !frame.fx.dumbbellsDown);
    expect(same(back[pickedUp - 1].pose.hand, rest)).toBe(true);
    expect(back.slice(pickedUp).every(frame => !frame.fx.dumbbellsDown)).toBe(true);
  });

  it('preacher curls leave the weight resting on the pad\'s ledge, where the rep starts', () => {
    for (const frame of exitFrames(exitOf('preacher-curl'))) expect(frame.pose.plate?.slice(0, 2)).toEqual([...PREACHER_LEDGE]);
    const start = repStart('dumbbell-preacher-curl');
    expect(drawPose(start.pose, { ...start.fx, parked: true }, LOOK)).toEqual(drawPose(start.pose, start.fx, LOOK));
  });

  it.each(['seated-leg-curl-machine', 'seated-leg-extension-machine'] as const)(
    '%s: the machine arm rests where the legs leave it',
    (lift) => {
      const start = repStart(lift);
      expect(drawPose(start.pose, { ...start.fx, parked: true }, LOOK)).toEqual(drawPose(start.pose, start.fx, LOOK));
    },
  );
});

const LOOK = { hairStyle: 'short', accessory: 'none', floor: false } as const;

describe('authored poses', () => {
  const reach = (pose: Pose) => ({ arm: distance(pose.neck, pose.hand), leg: distance(pose.hip, pose.ankle) });

  it.each([['the floor dumbbells', FLOOR_DUMBBELL_REST], ['the Arnold dumbbells', ARNOLD_DUMBBELL_REST]] as const)(
    'squat down to %s with the torso, the arms and legs keeping their length',
    (_, rest) => {
      const pose = floorReach(rest);
      expect(pose.hand).toEqual(rest);
      expect(reach(pose).arm).toBeLessThanOrEqual(ARM);
      expect(reach(pose).leg).toBeLessThanOrEqual(LEG);
      expect(pose.ankle[1]).toBe(29);
    },
  );

  it.each(ON_EQUIPMENT)('%s: stands upright at its spot inside the sprite', (lift) => {
    const pose = standingAt(exitOf(lift).spot);
    for (const point of [pose.head, pose.hand, pose.toe, pose.elb]) {
      expect(point[0]).toBeGreaterThanOrEqual(2);
      expect(point[0]).toBeLessThanOrEqual(29);
    }
  });
});
