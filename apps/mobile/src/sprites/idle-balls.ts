import { farPoint, REST_STAND, Timeline, type Ball, type Keyframe, type Point, type Pose } from './rig';

/**
 * The idle clips with balls. The pose timeline is authored first; the balls are
 * then laid over it frame by frame, each flight a parabola between two touches.
 */

/** A point `t` of the way along a throw from `from` to `to` that peaks `lift` px above their line. */
const arc = (from: Point, to: Point, t: number, lift: number): Point =>
  [from[0] + (to[0] - from[0]) * t, from[1] + (to[1] - from[1]) * t - lift * 4 * t * (1 - t)];

// Balls are placed from the hip, so they go wherever the character stands.
const ball = (frame: Keyframe, [x, y]: Point, kind: Ball[2]): Ball => [x - frame.pose.hip[0], y, kind];

const withBalls = (frames: readonly Keyframe[], at: (index: number, frame: Keyframe) => Ball[]): Keyframe[] =>
  frames.map((frame, index) => {
    const balls = at(index, frame);
    return balls.length ? { ...frame, fx: { ...frame.fx, balls } } : frame;
  });

// ---- keepy-uppies: two on the foot, two on the knee, two headers, a volley away ----

// The arm swung back for balance, clear of the ball.
const READY: Pose = { ...REST_STAND, elb: [11, 14], hand: [9, 17] };
// The back leg stays planted while the front one kicks.
const PLANTED = { knee: [13, 23], ankle: [12, 29], toe: [15, 29] } as const;
const FOOT: Pose = { ...READY, knee: [17, 22], ankle: [18.5, 26.5], toe: [21.5, 26], far: PLANTED };
const KNEE: Pose = { ...READY, knee: [19.5, 19.5], ankle: [17.5, 25], toe: [20, 26.5], elb: [10, 13], hand: [7.5, 15], far: PLANTED };
const HEADER: Pose = {
  head: [17, 9], neck: [15, 13], hip: [13, 20], knee: [16, 24], ankle: [14, 29], toe: [17, 29],
  elb: [10, 16], hand: [8, 19],
};
const DIP: Pose = { ...HEADER, head: [17, 10], neck: [15, 14], hip: [13, 21] };

// Where the ball is when it changes direction, and how high it goes on the way there.
type Touch = { frame: number; at: Point; lift?: number };

const FOOT_TOUCH: Point = [22, 24];
const KNEE_TOUCH: Point = [21, 16.5];
const HEAD_TOUCH: Point = [19, 5.5];

const flight = (touches: readonly Touch[], index: number): Point | null => {
  const next = touches.findIndex((touch) => touch.frame >= index);
  if (next === 0) return index === touches[0].frame ? touches[0].at : null;
  if (next < 0) return null;
  const from = touches[next - 1];
  const to = touches[next];
  return arc(from.at, to.at, (index - from.frame) / (to.frame - from.frame), to.lift ?? 0);
};

export const keepyUppies = (): Keyframe[] => {
  const watching = { eyes: 'wide' } as const;
  const clip = new Timeline().hold(REST_STAND, 3);
  const touches: Touch[] = [];
  const touch = (at: Point, lift?: number) => touches.push({ frame: clip.frames.length - 1, at, lift });
  // The ball rolls in.
  touch([25, 28]);
  clip.to(READY, 7);
  touch([22, 28]);
  clip.to(FOOT, 4, watching);
  touch([22, 28]);
  clip.to(READY, 4, watching).to(FOOT, 4, watching);
  touch(FOOT_TOUCH, 8);
  clip.to(READY, 4, watching).to(FOOT, 4, watching);
  touch(FOOT_TOUCH, 8);
  for (let knee = 0; knee < 2; knee += 1) {
    clip.to(READY, 4, watching).to(KNEE, 5, watching);
    touch(KNEE_TOUCH, 9);
  }
  clip.to(READY, 4, watching).to(HEADER, 5, watching);
  touch(HEAD_TOUCH, 8);
  clip.to(DIP, 4, watching).to(HEADER, 4, watching);
  touch(HEAD_TOUCH, 3.5);
  clip.to(READY, 5).to(FOOT, 4);
  touch(FOOT_TOUCH, 8);
  // Away it goes.
  clip.to(READY, 4);
  touch([25, 14], 3);
  clip.to(REST_STAND, 9, { mouth: 'smirk' }).hold(REST_STAND, 3, { mouth: 'smirk' }).hold(REST_STAND, 2);
  return withBalls(clip.frames, (index, frame) => {
    const at = flight(touches, index);
    return at ? [ball(frame, at, 'football')] : [];
  });
};

// ---- three-ball juggling ----

const POCKET: Pose = { ...REST_STAND, elb: [12, 14], hand: [14, 18] };
const SET: Pose = { ...REST_STAND, elb: [14, 16], hand: [18, 16], far: { elb: [17, 12], hand: [21, 12] } };
// The hands pump in turn while the head follows the balls.
const THROW: Pose = { ...SET, head: [15.5, 4.5], elb: [14, 15], hand: [18, 14], far: { elb: [17, 13], hand: [21, 13] } };
const CATCH: Pose = { ...SET, head: [15.5, 4.5], elb: [14, 16.5], hand: [18, 17], far: { elb: [17, 11], hand: [21, 11] } };

// Where a ball leaves or lands, from the hand holding it.
const NEAR_GRIP: Point = [2, -2];
const FAR_GRIP: Point = [3, -2];
const NEAR_HAND: Point = [20, 14];
const FAR_HAND: Point = [24, 10];
const KINDS = ['accent', 'gold', 'white'] as const;
// Each ball: 12 frames in the air, 6 passed back low. They leave 6 frames apart.
const FLIGHT = 12;
const CYCLE = 18;
// The balls come out of the pocket, start going round, and stop being thrown.
const OUT = 9;
const START = 15;
const STOP = 66;
// How long the far hand takes to gather them into the near one, and where the near hand pockets them.
const GATHER = 4;
const AWAY = 73;

/** A ball held in a hand, the three side by side. */
const held = ([x, y]: Point, [dx, dy]: Point, number: number): Point => [x + dx + number - 1, y + dy - (number === 1 ? 1 : 0)];

/** Ball `number` at `index`: in the near hand before its first throw, then round, then caught in the far hand. */
const juggled = (index: number, number: number, pose: Pose): Point => {
  const first = START + number * (CYCLE / KINDS.length);
  if (index < first) return held(pose.hand, NEAR_GRIP, number);
  const cycle = Math.floor((index - first) / CYCLE);
  const phase = (index - first) % CYCLE;
  // The last throw that lands before the hands stop.
  const last = Math.floor((STOP - FLIGHT - first) / CYCLE);
  if (cycle > last || (cycle === last && phase > FLIGHT)) return held(farPoint(pose, 'hand'), FAR_GRIP, number);
  return phase <= FLIGHT ? arc(NEAR_HAND, FAR_HAND, phase / FLIGHT, 10) : arc(FAR_HAND, NEAR_HAND, (phase - FLIGHT) / (CYCLE - FLIGHT), -3);
};

/** Juggled until the hands stop, then gathered into the near hand and pocketed. */
const jugglingAt = (index: number, number: number, pose: Pose): Point | null => {
  if (index < OUT || index >= AWAY) return null;
  if (index < STOP) return juggled(index, number, pose);
  const near = held(pose.hand, NEAR_GRIP, number);
  return index < STOP + GATHER ? arc(juggled(STOP, number, pose), near, (index - STOP + 1) / GATHER, 0) : near;
};

export const threeBallJuggling = (): Keyframe[] => {
  const clip = new Timeline().hold(REST_STAND, 3).to(POCKET, 5).hold(POCKET, 2).to(SET, 7);
  for (let beat = 0; beat < 8; beat += 1) {
    const fx = { eyes: 'wide', mouth: beat > 5 ? 'smirk' : undefined } as const;
    clip.to(THROW, 3, fx).to(CATCH, 3, fx);
  }
  clip.to(SET, 3).to(POCKET, 6, { mouth: 'smirk' }).to(REST_STAND, 6).hold(REST_STAND, 2);
  return withBalls(clip.frames, (index, frame) => KINDS.flatMap((kind, number) => {
    const at = jugglingAt(index, number, frame.pose);
    return at ? [ball(frame, at, kind)] : [];
  }));
};
