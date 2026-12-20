import type { SpriteAnimation } from './animations';
import { clipById, type ClipId } from './clips';
import { atSpot, entryFrames, exitForScene, exitFrames, LIFT_EXITS, placedAtSpot, standingAt, type LiftExit } from './exits';
import { CROUCH, FLOOR_SIT, MAX_STEP_PX, poseStep, REST_STAND, Timeline, tweenFrames, withoutPlate, type Effects, type Keyframe, type Pose } from './rig';

/**
 * The BoGa routine: a queue of segments (waiting, rep × n, a reaction,
 * asleep, …) turned into the keyframes to play, starting from the keyframe on
 * screen. Between two segments it inserts a bridge, a `Timeline.to()` tween
 * from the pose on screen to the next segment's first pose, so a state change
 * never cuts: no joint, plate or cable handle moves more than `MAX_STEP_PX`
 * between consecutive frames.
 *
 * - A bridge is as short as that allows: none when the poses already match,
 *   else 2 frames and up, sized by the farthest joint move.
 * - Between standing, sitting on the floor and lying there (asleep, wiped
 *   out) it passes through the waypoints between them, `CROUCH` and
 *   `FLOOR_SIT`, so the character sits down and lies back instead of sliding
 *   there; each leg is sized the same way.
 * - A lift whose rep is not standing (`exits.ts`) plays its standing clips at
 *   its spot beside the equipment, and gets there through its authored exit
 *   and back through its entry, never a tween between unrelated poses. Either
 *   starts from the frame on screen, mid-way if it was interrupted.
 * - Any other change of scene keeps its cut.
 * - A plate only one side has is set down on the bridge's first frame or
 *   picked up on the segment's first frame; it does not float along.
 */

export { MAX_STEP_PX, MIN_BRIDGE_FRAMES, tweenFrames } from './rig';
// A head this low is lying on the floor; hips this low, not lying, sit on it.
export const LYING_HEAD_Y = 20;
export const FLOOR_HIP_Y = 27;
// Effects a bridge never carries: the flash is one frame, the Zzz belongs to sleep,
// the thought bubble to thinking, the balls and the arm over the head to their clips,
// the equipment going through the floor and the puffs to their moments.
const STATE_ONLY: readonly (keyof Effects)[] = ['medal', 'mirror', 'flash', 'zzz', 'thought', 'balls', 'armFront', 'sink', 'dust', 'poof'];

/** What a routine plays: a clip's keyframes, once or (the last segment only) looping. */
export type Segment = { clip: ClipId; keyframes: readonly Keyframe[]; loop: boolean; still: number };

/**
 * The keyframes to play: each segment after its bridge. `starts` is where each
 * segment's own frames begin; the last segment loops from its start, or
 * `loopFrom` is null and the routine stops on its last frame. `still` is the
 * last segment's still frame, shown when the phone reduces motion.
 */
export type Routine = { frames: Keyframe[]; starts: number[]; loopFrom: number | null; still: number };

/**
 * A clip as a segment; a one-shot may repeat its action (`repeat` reps). For
 * a `lift` that leaves its equipment, a clip that is not the lift's own (an
 * idle clip, a reaction, asleep) plays at the lift's spot.
 */
export const clipSegment = (id: ClipId, repeat = 1, lift?: SpriteAnimation): Segment => {
  const clip = clipById(id);
  const exit = lift === undefined ? undefined : LIFT_EXITS[lift];
  const own = exit === undefined || id.startsWith(`${lift}/`);
  const action = own ? clip.keyframes : placedAtSpot(exit, clip.keyframes);
  // A segment always plays its clip at least once.
  const keyframes = Array.from({ length: Math.max(1, repeat) }, () => action).flat();
  return { clip: id, keyframes, loop: clip.loop, still: clip.still };
};

/** A one-shot segment that holds its last frame `frames` frames more (Floating's pause after the reps). */
export const withHold = (segment: Segment, frames: number): Segment => {
  const last = segment.keyframes[segment.keyframes.length - 1];
  return frames > 0 ? { ...segment, keyframes: [...segment.keyframes, ...Array.from({ length: frames }, () => last)] } : segment;
};

const standing = (keyframe: Keyframe) => !keyframe.fx.scene || keyframe.off === 1;

// The rungs between up (0), sitting on the floor (1) and lying (2): a crouch
// between up and sitting, sitting itself between sitting and lying.
const LADDER: readonly Pose[] = [CROUCH, FLOOR_SIT];
const level = (pose: Pose) => (pose.head[1] >= LYING_HEAD_Y ? 2 : pose.hip[1] >= FLOOR_HIP_Y ? 1 : 0);

/**
 * The poses a bridge passes through between up, sitting on the floor and
 * lying, at the lift's spot if it has one: the rungs between the two levels,
 * in the order it climbs or descends them.
 */
const waypoints = (from: Keyframe, to: Keyframe, start: Pose, end: Pose): Pose[] => {
  const [down, up] = [level(start), level(end)];
  if (!standing(from) || !standing(to) || down === up) return [];
  const exit = exitForScene(to.fx.scene);
  const path = down < up ? LADDER.slice(down, up) : LADDER.slice(up, down).reverse();
  // At a lift's spot, with what it left on the equipment (the racked bar, the handle) still drawn.
  return exit ? path.map((pose) => standingAt(exit.spot, pose)) : path;
};

const carried = (fx: Keyframe['fx']): Effects => {
  const effects: Effects & { tick?: number } = { ...fx };
  delete effects.tick;
  for (const key of STATE_ONLY) delete effects[key];
  return effects;
};

/**
 * The bridge from the keyframe on screen to `to`, the next segment's first
 * keyframe: empty when the two share a pose or not a scene. The face and
 * effects are the old segment's for the first half and the new one's after.
 */
export const bridge = (from: Keyframe, to: Keyframe): Keyframe[] => {
  const scene = from.fx.scene;
  if (scene !== to.fx.scene) return [];
  const holdsPlate = from.pose.plate !== undefined && to.pose.plate !== undefined;
  const start = holdsPlate ? from.pose : withoutPlate(from.pose);
  const end = holdsPlate ? to.pose : withoutPlate(to.pose);
  const path = [...waypoints(from, to, start, end), end];
  const legs = path.map((pose, index) => tweenFrames(index === 0 ? start : path[index - 1], pose));
  const total = legs.reduce((sum, count) => sum + count, 0);
  const timeline = new Timeline(scene ? { scene } : {}).hold(start, 0);
  let frame = 0;
  const effects = () => (frame++ < total / 2 ? carried(from.fx) : carried(to.fx));
  path.forEach((pose, index) => timeline.to(pose, legs[index], effects));
  const off = to.off === undefined ? {} : { off: to.off };
  return timeline.frames.map((keyframe, index) => ({ ...keyframe, fx: { ...keyframe.fx, tick: from.fx.tick + 1 + index }, ...off }));
};

// A pose this close to an exit's or entry's frame is on its path already.
const ON_PATH_PX = 1.5;

/**
 * Where `pose` is on the path `frames` walk: the last such frame on the way
 * out (past its holds), the first on the way back; -1 when it is not on it.
 */
const onPath = (frames: readonly Keyframe[], pose: Pose, last: boolean): number => {
  const near = (frame: Keyframe) => poseStep(frame.pose, pose) <= ON_PATH_PX;
  if (last) return frames.findLastIndex(near);
  let index = frames.findIndex(near);
  // On to the closest frame, so the path ends on the pose where it can.
  while (index !== -1 && index + 1 < frames.length && poseStep(frames[index + 1].pose, pose) < poseStep(frames[index].pose, pose)) index += 1;
  return index;
};

/**
 * Where an exit (`leaving`) or entry picks up from the frame on screen: past
 * it on the way, if it was one of theirs; else where its pose is on the path
 * (waiting on the rack, under the bar); else from the start, so a rep's frame
 * is never tweened straight to standing.
 */
const pickUp = (frames: readonly Keyframe[], from: Keyframe, leaving: boolean): number => {
  const off = from.off;
  if (off === undefined || off === 0) return Math.max(0, onPath(frames, from.pose, true));
  const index = frames.findIndex((frame) => (leaving ? frame.off! > off : frame.off! < off));
  return index === -1 ? frames.length : index;
};

/** An entry of its own cut short: back down the way it came, to standing. */
const entryWalkedBack = (exit: LiftExit, from: Keyframe): Keyframe[] => {
  const entry = entryFrames(exit);
  const at = entry.findIndex((frame) => frame.off! <= from.off!);
  return entry.slice(0, at === -1 ? entry.length : at).reverse().map((frame) => ({ ...frame, transit: 'exit' }));
};

/** The exit's or entry's frames from the frame on screen; an entry stops where it meets the next segment's pose. */
const transitFrames = (exit: LiftExit, from: Keyframe, to: Keyframe, leaving: boolean): Keyframe[] => {
  // An entry of its own (reaching up for the cable handle) does not mirror the
  // exit: an entry cut short puts the handle back the way it came.
  if (leaving && exit.entry && from.transit === 'entry') return entryWalkedBack(exit, from);
  const frames = leaving ? exitFrames(exit) : entryFrames(exit);
  // An exit turned back there finishes letting go, then reaches from the start.
  const begin = !leaving && exit.entry && from.transit === 'exit' ? 0 : pickUp(frames, from, leaving);
  const meets = leaving ? -1 : onPath(frames.slice(begin), to.pose, false);
  const end = meets === -1 ? frames.length : begin + meets + 1;
  return frames.slice(begin, end);
};

/**
 * From the keyframe on screen to the next segment's first: the exit when it
 * goes from the lift's equipment to standing at its spot, the entry the other
 * way, each with bridges from and onto the frames either side; else a bridge.
 */
export const transit = (from: Keyframe, to: Keyframe): Keyframe[] => {
  const exit = from.fx.scene === to.fx.scene ? exitForScene(to.fx.scene) : undefined;
  const leaving = to.off === 1 && (from.off ?? 0) < 1;
  const returning = (to.off ?? 0) < 1 && (from.off ?? 0) > 0;
  if (!exit || (!leaving && !returning)) return bridge(from, to);
  const frames = transitFrames(exit, from, to, leaving);
  if (frames.length === 0) return bridge(from, to);
  // Standing at the spot (asleep, a reaction), the entry starts once the
  // character is up there: lying down, the bridge gets up through the waypoints.
  const start = !leaving && from.off === 1 ? atSpot(exit, { pose: REST_STAND, fx: { tick: from.fx.tick } }) : frames[0];
  // A lead-in within one step of the path's first frame joins it directly; its frames lead into the exit or entry.
  const into = poseStep(from.pose, frames[0].pose) <= MAX_STEP_PX ? [] : bridge(from, start);
  const transit: Keyframe['transit'] = leaving ? 'exit' : 'entry';
  const out = bridge(frames[frames.length - 1], to);
  const ticked = [...into.map((keyframe) => ({ ...keyframe, transit })), ...frames, ...out];
  return ticked.map((keyframe, index) => ({ ...keyframe, fx: { ...keyframe.fx, tick: from.fx.tick + 1 + index } }));
};

/** The keyframes that play `segments` in order from `onScreen` (null: nothing shown yet, so no bridge). */
export const routine = (onScreen: Keyframe | null, segments: readonly Segment[]): Routine => {
  const frames: Keyframe[] = [];
  const starts: number[] = [];
  let last = onScreen;
  for (const segment of segments) {
    if (last) frames.push(...transit(last, segment.keyframes[0]));
    starts.push(frames.length);
    frames.push(...segment.keyframes);
    last = segment.keyframes[segment.keyframes.length - 1];
  }
  const final = segments[segments.length - 1];
  const finalStart = starts[starts.length - 1] ?? 0;
  return { frames, starts, loopFrom: final?.loop ? finalStart : null, still: finalStart + (final?.still ?? 0) };
};
