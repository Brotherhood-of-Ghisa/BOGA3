import type { CardMood } from './lift-clips';
import type { Effects, Keyframe, Pose } from './rig';

/**
 * The loop a card clip settles into once it has played, so a sprite never
 * freezes: its last pose held with its effects still ticking (smoke, sparkles,
 * sweat, the fly and the ghost), a blink and, standing, a one-pixel breath.
 * Your usual yawns; below your usual pants.
 */

// Five seconds at 12 fps: a whole number of every effect's own cycle (3, 4, 6, 15 frames).
export const IDLE_FRAMES = 60;
const BLINKS = [22, 23, 52, 53];
const YAWN = { from: 8, to: 15 };
// The breath: the upper body sinks a pixel for half of each 30-frame cycle.
const BREATH_CYCLE = 30;
const UPPER_BODY = ['head', 'neck', 'elb', 'hand'] as const;
// A plate above this height is carried (on the back, in the hands), so it breathes too.
const CARRIED_PLATE_Y = 24;

/** Upright: the head is up and the face is not turned up (lying on the bench). */
const isUpright = (pose: Pose) => pose.head[1] < 12 && pose.face === undefined;

const sunk = (pose: Pose): Pose => {
  const next: Pose = { ...pose };
  for (const joint of UPPER_BODY) next[joint] = [pose[joint][0], pose[joint][1] + 1];
  if (pose.plate && pose.plate[1] < CARRIED_PLATE_Y) next.plate = [pose.plate[0], pose.plate[1] + 1, pose.plate[2]];
  return next;
};

const moodFace = (mood: CardMood, index: number, fx: Effects): Effects => {
  if (mood === 'usual' && index >= YAWN.from && index < YAWN.to) return { eyes: 'closed', mouth: 'open' };
  if (mood === 'below') return { mouth: index % 6 < 3 ? 'open' : fx.mouth === 'open' ? undefined : fx.mouth };
  const open = fx.eyes !== 'x' && fx.eyes !== 'closed';
  return open && BLINKS.includes(index) ? { eyes: 'closed' } : {};
};

const ticking = (fx: Keyframe['fx'], index: number): Keyframe['fx'] => ({
  ...fx,
  tick: fx.tick + 1 + index,
  flash: false,
  ...(fx.fly === undefined ? {} : { fly: fx.fly + 1 + index }),
  ...(fx.ghost ? { ghost: { ...fx.ghost, dy: fx.ghost.dy + Math.round(Math.sin((index / IDLE_FRAMES) * 2 * Math.PI) * 1.5) } } : {}),
});

/** The idle loop after a clip whose last keyframe is `last`. */
export const idleLoop = (last: Keyframe, mood: CardMood): Keyframe[] => {
  const upright = isUpright(last.pose);
  return Array.from({ length: IDLE_FRAMES }, (_, index) => {
    const fx = ticking(last.fx, index);
    const breathing = upright && index % BREATH_CYCLE >= BREATH_CYCLE / 2;
    return { pose: breathing ? sunk(last.pose) : last.pose, fx: { ...fx, ...moodFace(mood, index, last.fx) } };
  });
};
