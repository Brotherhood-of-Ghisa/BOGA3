import { clipById, type ClipId } from './clips';
import { CROUCH, FLOOR_SIT, poseStep, Timeline, withoutPlate, type Effects, type Keyframe, type Pose } from './rig';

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
 * - Between standing and lying on the floor (asleep, wiped out) it passes
 *   through two waypoints, `CROUCH` and `FLOOR_SIT`, so the character sits
 *   down and lies back instead of sliding there; each leg is sized the same way.
 * - A change of scene (a seated rep to a standing reaction) keeps its cut:
 *   leaving and returning to equipment are authored, not tweened.
 * - A plate only one side has is set down on the bridge's first frame or
 *   picked up on the segment's first frame; it does not float along.
 */

export const MAX_STEP_PX = 3;
export const MIN_BRIDGE_FRAMES = 2;
// A head this low is lying on the floor.
const LYING_HEAD_Y = 20;
// Effects a bridge never carries: the flash is one frame, the Zzz belongs to sleep.
const STATE_ONLY: readonly (keyof Effects)[] = ['flash', 'zzz'];

/** What a routine plays: a clip's keyframes, once or (the last segment only) looping. */
export type Segment = { clip: ClipId; keyframes: readonly Keyframe[]; loop: boolean; still: number };

/**
 * The keyframes to play: each segment after its bridge. `starts` is where each
 * segment's own frames begin; the last segment loops from its start, or
 * `loopFrom` is null and the routine stops on its last frame. `still` is the
 * last segment's still frame, shown when the phone reduces motion.
 */
export type Routine = { frames: Keyframe[]; starts: number[]; loopFrom: number | null; still: number };

/** A clip as a segment; a one-shot may repeat its action (`repeat` reps). */
export const clipSegment = (id: ClipId, repeat = 1): Segment => {
  const clip = clipById(id);
  // A segment always plays its clip at least once.
  const keyframes = Array.from({ length: Math.max(1, repeat) }, () => clip.keyframes).flat();
  return { clip: id, keyframes, loop: clip.loop, still: clip.still };
};

/** The farthest any joint moves between consecutive frames of a `count`-frame tween. */
const tweenStep = (from: Pose, to: Pose, count: number): number => {
  const frames = new Timeline().hold(from, 1).to(to, count).frames;
  return frames.slice(1).reduce((step, frame, index) => Math.max(step, poseStep(frames[index].pose, frame.pose)), 0);
};

/** How many frames a tween from `from` to `to` needs so nothing moves more than `MAX_STEP_PX` a frame. */
export const tweenFrames = (from: Pose, to: Pose): number => {
  if (poseStep(from, to) === 0) return 0;
  let count = MIN_BRIDGE_FRAMES;
  while (tweenStep(from, to, count) > MAX_STEP_PX) count += 1;
  return count;
};

const lying = (pose: Pose) => pose.head[1] >= LYING_HEAD_Y;

/** The poses a bridge passes through between standing and lying on the floor. */
const waypoints = (from: Pose, to: Pose): Pose[] => {
  if (lying(from) === lying(to)) return [];
  return lying(to) ? [CROUCH, FLOOR_SIT] : [FLOOR_SIT, CROUCH];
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
  const path = [...(scene ? [] : waypoints(start, end)), end];
  const legs = path.map((pose, index) => tweenFrames(index === 0 ? start : path[index - 1], pose));
  const total = legs.reduce((sum, count) => sum + count, 0);
  const timeline = new Timeline(scene ? { scene } : {}).hold(start, 0);
  let frame = 0;
  const effects = () => (frame++ < total / 2 ? carried(from.fx) : carried(to.fx));
  path.forEach((pose, index) => timeline.to(pose, legs[index], effects));
  return timeline.frames.map((keyframe, index) => ({ ...keyframe, fx: { ...keyframe.fx, tick: from.fx.tick + 1 + index } }));
};

/** The keyframes that play `segments` in order from `onScreen` (null: nothing shown yet, so no bridge). */
export const routine = (onScreen: Keyframe | null, segments: readonly Segment[]): Routine => {
  const frames: Keyframe[] = [];
  const starts: number[] = [];
  let last = onScreen;
  for (const segment of segments) {
    if (last) frames.push(...bridge(last, segment.keyframes[0]));
    starts.push(frames.length);
    frames.push(...segment.keyframes);
    last = segment.keyframes[segment.keyframes.length - 1];
  }
  const final = segments[segments.length - 1];
  const finalStart = starts[starts.length - 1] ?? 0;
  return { frames, starts, loopFrom: final?.loop ? finalStart : null, still: finalStart + (final?.still ?? 0) };
};
