import type { SpriteAnimation } from './animations';
import { clipById } from './clips';
import { atSpot, LIFT_EXITS, shiftPose, type LiftExit } from './exits';
import { hash, random, type IdleClipId } from './idle-clips';
import { REST_STAND, withoutPlate, type Effects, type Keyframe } from './rig';
import { BOUNCY, JOG, PACE, SHUFFLE, SNEAK, STRUT, walkBetween, type Gait, type WalkFrame } from './walk';

/**
 * Walking in the idle rotation of a standing sprite on its button
 * ([[sprites.bottom-replay]]): where it walks next, how, and the frames
 * that take it there. A sprite's place is `along` its button, in rig units
 * from where it stands at rest (right positive), and which way it faces.
 *
 * - Walks alternate with the idle clips. Each goes to a seeded spot at least a
 *   quarter of the button (and `MIN_WALK_UNITS`) away, in one of `GAITS`,
 *   never the last one again; about half carry an idle clip's upper body on a
 *   calmer stride (`LAYERED`).
 * - A lift with equipment (an exit, `exits.ts`) sinks it through the floor
 *   before its first walk and plays its standing clips bare after; a set
 *   raises it again wherever the sprite stands.
 * - A held plate set down or picked up off equipment goes in a puff (`withPoofs`).
 */

export type Place = { along: number; left: boolean };
export type WalkRange = { min: number; max: number };
export const HOME: Place = { along: 0, left: false };

export const MIN_WALK_UNITS = 12;
export const GAITS: readonly Gait[] = [JOG, STRUT, BOUNCY, SNEAK];

/** An idle clip carried on a walk: its frames while `active` loop on the legs of `gait`. */
type Layered = { clip: IdleClipId; active: (fx: Effects) => boolean; gait: Gait };
export const LAYERED: readonly Layered[] = [
  { clip: 'idle/phone-scroll', active: (fx) => !!fx.phone, gait: SHUFFLE },
  { clip: 'idle/thinking', active: (fx) => !!fx.thought, gait: PACE },
  { clip: 'idle/juggling', active: (fx) => !!fx.balls, gait: SHUFFLE },
  { clip: 'idle/scratching', active: (fx) => !!fx.armFront, gait: PACE },
];

export type Walk = { to: number; gait: number; layered: number | null };
export type WalkRotation = { state: number; gait: number };

export const walkRotation = (seed: string): WalkRotation => ({ state: hash(`${seed}/walk`), gait: -1 });

/** The spans of the button at least the minimum walk away from `from`. */
const spans = (from: number, { min, max }: WalkRange): [number, number][] => {
  const gap = Math.max(MIN_WALK_UNITS, (max - min) / 4);
  return ([[min, from - gap], [from + gap, max]] as [number, number][]).filter(([a, b]) => b > a);
};

/** The next walk from `from`, or null when the button has no room for one. */
export const nextWalk = (rotation: WalkRotation, from: number, range: WalkRange): { walk: Walk; rotation: WalkRotation } | null => {
  const room = spans(from, range);
  if (room.length === 0) return null;
  const [where, a] = random(rotation.state);
  const [how, b] = random(a);
  const [carry, c] = random(b);
  const [which, d] = random(c);
  const total = room.reduce((sum, [lo, hi]) => sum + hi - lo, 0);
  let left = where * total;
  const [lo, hi] = room.find(([low, high]) => (left -= high - low) <= 0) ?? room[room.length - 1];
  const to = Math.round((hi + left) * 2) / 2;
  const count = GAITS.length;
  const gait = rotation.gait < 0 ? Math.floor(how * count) : (rotation.gait + 1 + Math.floor(how * (count - 1))) % count;
  const layered = carry < 0.5 ? Math.floor(which * LAYERED.length) : null;
  return { walk: { to: Math.min(hi, Math.max(lo, to)), gait, layered }, rotation: { state: d, gait } };
};

const spotOf = (lift: SpriteAnimation | null): LiftExit | undefined => (lift ? LIFT_EXITS[lift] : undefined);
const dxOf = (lift: SpriteAnimation | null) => spotOf(lift)?.spot.dx ?? 0;

/** The hip's place across the frame at rest: what a mirrored frame turns about. */
export const anchorOf = (lift: SpriteAnimation | null): number => REST_STAND.hip[0] + dxOf(lift);

const shifted = (keyframe: Keyframe, dx: number): Keyframe => {
  const fx = { ...keyframe.fx };
  delete fx.scene;
  return { pose: shiftPose(withoutPlate(keyframe.pose), dx), fx };
};

const bareCache = new WeakMap<readonly Keyframe[], Map<number, Keyframe[]>>();

/** A standing clip's keyframes beside where the equipment was: at the spot, nothing drawn. */
export const bareKeyframes = (keyframes: readonly Keyframe[], lift: SpriteAnimation | null): Keyframe[] => {
  const dx = dxOf(lift);
  const byDx = bareCache.get(keyframes) ?? new Map<number, Keyframe[]>();
  bareCache.set(keyframes, byDx);
  const bare = byDx.get(dx) ?? keyframes.map((keyframe) => shifted(keyframe, dx));
  byDx.set(dx, bare);
  return bare;
};

/** Whether a frame shows the lift's equipment gone (sunk, or sinking or rising). */
export const isBare = (lift: SpriteAnimation | null, keyframe: Keyframe | null): boolean =>
  spotOf(lift) !== undefined && keyframe !== null && (!keyframe.fx.scene || (keyframe.fx.sink ?? 0) > 0);

const SUNK = 32;
const SINK_FRAMES = 10;
const easeIn = (t: number) => t * t;
const easeOut = (t: number) => 1 - (1 - t) ** 2;

const standing = (exit: LiftExit, fx: Effects): Keyframe => {
  const at = atSpot(exit, { pose: REST_STAND, fx: { tick: 0 } });
  return { ...at, fx: { ...at.fx, ...fx } };
};

/** The equipment sinks through the floor beside the standing character: a rumble, the drop, the dust. */
const sinking = (exit: LiftExit): Keyframe[] => [
  ...[1, 0, 1, 0].map((sink) => standing(exit, { sink })),
  ...Array.from({ length: SINK_FRAMES }, (_, i) => standing(exit, { sink: SUNK * easeIn((i + 1) / SINK_FRAMES), dust: (i + 1) / 14 })),
  ...Array.from({ length: 4 }, (_, i) => standing(exit, { sink: SUNK, dust: (11 + i) / 14 })),
];

/** The equipment rises out of the floor in dust and settles with a pop. */
const rising = (exit: LiftExit): Keyframe[] => [
  ...Array.from({ length: 3 }, (_, i) => standing(exit, { sink: SUNK, dust: (i + 1) / 16 })),
  ...Array.from({ length: SINK_FRAMES }, (_, i) =>
    standing(exit, { sink: SUNK * (1 - easeOut((i + 1) / SINK_FRAMES)) - (i === SINK_FRAMES - 1 ? 1 : 0), dust: (4 + i) / 16 })),
  standing(exit, { sink: 0, dust: 14 / 16 }), standing(exit, { sink: 0, dust: 15 / 16 }), standing(exit, {}),
];

const sinkCache = new WeakMap<LiftExit, Keyframe[]>();
const riseCache = new WeakMap<LiftExit, Keyframe[]>();

/** The lift's equipment sinking away, or none for a lift without equipment. */
export const sinkFrames = (lift: SpriteAnimation | null): Keyframe[] => {
  const exit = spotOf(lift);
  if (!exit) return [];
  const frames = sinkCache.get(exit) ?? sinking(exit);
  sinkCache.set(exit, frames);
  return frames;
};

/**
 * The lift's equipment rising, from how far down it is on screen (a rise or
 * sink cut short carries on from there); none for a lift without equipment.
 */
export const riseFrames = (lift: SpriteAnimation | null, onScreen: Keyframe | null): Keyframe[] => {
  const exit = spotOf(lift);
  if (!exit) return [];
  const frames = riseCache.get(exit) ?? rising(exit);
  riseCache.set(exit, frames);
  const down = onScreen?.fx.scene ? onScreen.fx.sink : undefined;
  if (down === undefined) return frames;
  const from = frames.findIndex((frame) => (frame.fx.sink ?? 0) < down);
  return from === -1 ? frames.slice(-1) : frames.slice(from);
};

/** Whether a frame shows the equipment partway down: sinking, or rising. */
export const midway = (keyframe: Keyframe | null): boolean => Boolean(keyframe?.fx.scene) && (keyframe?.fx.sink ?? 0) > 0;

/**
 * The rest of the move a frame partway down is in, from its depth, before
 * whatever plays next: the equipment back up for the lift's own clips (`own`),
 * else on down out of sight. None from a frame not partway down, so nothing cuts.
 */
export const finishFrames = (lift: SpriteAnimation | null, onScreen: Keyframe | null, own: boolean): Keyframe[] => {
  if (!midway(onScreen)) return [];
  if (own) return riseFrames(lift, onScreen);
  const down = onScreen?.fx.sink ?? 0;
  return sinkFrames(lift).filter((frame, index) => index >= 4 && (frame.fx.sink ?? 0) >= down);
};

/** Standing at the spot, the equipment gone: where a set starts when the sprite is bare. */
export const standingBare = (lift: SpriteAnimation | null): Keyframe => bareKeyframes([{ pose: REST_STAND, fx: { tick: 0 } }], lift)[0];

const layeredFrames = (lift: SpriteAnimation | null, { clip, active }: Layered) => {
  const frames = bareKeyframes(clipById(clip).keyframes, lift);
  const start = frames.findIndex((frame) => active(frame.fx));
  const end = frames.findLastIndex((frame) => active(frame.fx)) + 1;
  return { intro: frames.slice(0, start), loop: frames.slice(start, end), outro: frames.slice(end) };
};

/** The frames of `walk` from `from`, each with its place along the button. */
export const walkFrames = (walk: Walk, from: Place, lift: SpriteAnimation | null): WalkFrame[] => {
  const hipX = anchorOf(lift);
  const rest = standingBare(lift).pose;
  const left = walk.to < from.along;
  if (walk.layered === null) return walkBetween({ from: from.along, to: walk.to, gait: GAITS[walk.gait], hipX, start: rest });
  const layered = LAYERED[walk.layered];
  const { intro, loop, outro } = layeredFrames(lift, layered);
  const upper = (index: number) => loop[index % loop.length];
  const there = walkBetween({
    from: from.along, to: walk.to, gait: layered.gait, hipX, upper, start: loop[0].pose, end: (outro[0] ?? loop[loop.length - 1]).pose,
  });
  return [
    ...intro.map((keyframe) => ({ keyframe, along: from.along, left: from.left })),
    ...there,
    ...outro.map((keyframe) => ({ keyframe, along: walk.to, left })),
  ];
};

const POOF_FRAMES = 8;
// The puff hides the plate's going (or coming) a third of the way in.
const POOF_COVER = 3;

/**
 * A plate set down or picked up with no equipment drawn (the squat's bar, the
 * curl's dumbbell) goes and comes in a puff where it was, rather than a cut.
 */
export const withPoofs = (frames: readonly Keyframe[]): Keyframe[] => {
  const out = [...frames];
  const puff = (index: number, plate: readonly number[]) => {
    for (let step = 0; step < POOF_FRAMES; step += 1) {
      const at = index - POOF_COVER + step;
      if (at < 0 || at >= out.length) continue;
      out[at] = { ...out[at], fx: { ...out[at].fx, poof: { x: plate[0], y: plate[1], t: (step + 1) / (POOF_FRAMES + 1) } } };
    }
  };
  frames.forEach((frame, index) => {
    const before = frames[index - 1];
    if (!before || frame.fx.scene || before.fx.scene) return;
    const plate = before.pose.plate ?? frame.pose.plate;
    if (plate && !before.pose.plate !== !frame.pose.plate) puff(index, plate);
  });
  return out;
};

// Room kept at either end of the button: a mirrored frame turns about the hip, not its middle.
export const WALK_EDGE_UNITS = 4;

/**
 * The span a `size`-point sprite may walk: from where its frame rests,
 * `frameLeft` points into a lane `width` points across, to either end less
 * the edge; null when that leaves no room for a walk.
 */
export const walkRange = (width: number, frameLeft: number, size: number): WalkRange | null => {
  const unit = size / 32;
  const min = -frameLeft / unit + WALK_EDGE_UNITS;
  const max = (width - size - frameLeft) / unit - WALK_EDGE_UNITS;
  return max - min >= 2 * MIN_WALK_UNITS ? { min, max } : null;
};
