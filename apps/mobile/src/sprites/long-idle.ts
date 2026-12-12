import {
  CROUCH, FLOOR_SIT, REST_ASLEEP, REST_STAND, REST_TAP, REST_WATCH, Timeline, tweenFrames, type Effects, type Pose,
} from './rig';

/**
 * BoGa's long idle ([[sprites.sleep]]): after stepping off, the idle clips
 * give way to bored, then sitting, then asleep (the timer's `asleep` clip);
 * after the Sleep setting's time it gets up and the idle clips start again.
 * `mood.ts` says which stage a moment falls in; the routine player plays it.
 *
 * - Bored is a one-shot that starts and ends on the standing base pose
 *   (`REST_STAND`), alternating with a standing breath like an idle clip.
 * - Sitting loops on the floor (`FLOOR_SIT`, the pose a bridge passes through
 *   between standing and lying), nodding off.
 * - Getting up is a one-shot from asleep (`REST_ASLEEP`) to standing.
 *
 * Every move takes the frames the 3-pixel rule needs (`tweenFrames`), or
 * more where it should look slow, so any stage can follow any other through
 * a bridge.
 */

const flat: Effects = { eyes: 'flat' };
const yawn: Effects = { eyes: 'closed', mouth: 'open' };

/** At least the frames the 3-pixel rule needs, or `frames` for a slower move. */
const move = (from: Pose, to: Pose, frames = 0) => Math.max(tweenFrames(from, to), frames);

// A sigh, the arms hanging in front: shoulders up on the breath in, slumped on the way out.
const INHALE: Pose = { ...REST_STAND, head: [15, 4], neck: [14, 9], elb: [15, 13.5], hand: [16.5, 17.5] };
const EXHALE: Pose = { ...REST_STAND, head: [16, 6.5], neck: [14.5, 11], elb: [15.5, 15.5], hand: [16.5, 20] };
const WATCH_READ: Pose = { ...REST_WATCH, head: [16, 6] };
// Nodding off where it sits: the head drops towards the knees.
const NOD: Pose = { ...FLOOR_SIT, head: [15.5, 19.5], neck: [13.8, 22.6] };
// Arms up, the yawn after getting up.
const STRETCH: Pose = { ...REST_STAND, elb: [15.5, 5], hand: [16.5, 1] };

const bored = () => {
  const clip = new Timeline()
    .hold(REST_STAND, 3, flat)
    // Sigh.
    .to(INHALE, move(REST_STAND, INHALE, 4), flat).hold(INHALE, 3, { eyes: 'closed' })
    .to(EXHALE, move(INHALE, EXHALE, 6), yawn).hold(EXHALE, 8, flat).to(REST_STAND, move(EXHALE, REST_STAND, 4), flat)
    // Check the watch.
    .to(WATCH_READ, move(REST_STAND, WATCH_READ, 4), flat).hold(WATCH_READ, 12, flat)
    .to(REST_STAND, move(WATCH_READ, REST_STAND, 4), flat);
  // Tap a foot, four times.
  for (let tap = 0; tap < 4; tap += 1) clip.hold(REST_TAP, 3, flat).hold(REST_STAND, 3, flat);
  return clip.hold(REST_STAND, 2).frames;
};

const sitting = () => new Timeline()
  .hold(FLOOR_SIT, 18, flat)
  .to(NOD, 6, { eyes: 'closed' }).hold(NOD, 14, { eyes: 'closed' })
  // Jerks awake, then settles again.
  .to(FLOOR_SIT, 2, { eyes: 'wide' }).hold(FLOOR_SIT, 8, flat).frames;

const gettingUp = () => new Timeline()
  .hold(REST_ASLEEP, 6, { eyes: 'closed' }).hold(REST_ASLEEP, 6, flat)
  .to(FLOOR_SIT, move(REST_ASLEEP, FLOOR_SIT, 8), flat).hold(FLOOR_SIT, 4, flat)
  .to(CROUCH, move(FLOOR_SIT, CROUCH, 6), flat).to(REST_STAND, move(CROUCH, REST_STAND, 6), flat)
  .to(STRETCH, move(REST_STAND, STRETCH, 5), yawn).hold(STRETCH, 10, yawn)
  .to(REST_STAND, move(STRETCH, REST_STAND, 5)).hold(REST_STAND, 3).frames;

export const BORED_CLIP_ID = 'long-idle/bored';
export const SITTING_CLIP_ID = 'long-idle/sitting';
export const GETTING_UP_CLIP_ID = 'long-idle/getting-up';

/** The long-idle stages' clips; sitting loops, the others play once. */
export const LONG_IDLE_CLIPS = {
  [BORED_CLIP_ID]: bored,
  [SITTING_CLIP_ID]: sitting,
  [GETTING_UP_CLIP_ID]: gettingUp,
} as const;

/** How long getting up takes, in frames: the stage lasts as long. */
export const GETTING_UP_FRAMES = gettingUp().length;
