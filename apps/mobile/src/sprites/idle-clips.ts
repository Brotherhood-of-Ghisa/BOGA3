import { idleLoop } from './idle';
import { keepyUppies, threeBallJuggling } from './idle-balls';
import { dancing, scratching } from './idle-moves';
import { LONG_IDLE_CLIPS, SITTING_CLIP_ID } from './long-idle';
import {
  REST_CHALK, REST_CHALK_LOW, REST_PHONE, REST_STAND, REST_TAP, REST_WATCH, Timeline,
  type Keyframe, type Pose, type Thought,
} from './rig';

/**
 * The standing clips BoGa plays while it waits ([[sprites.workout-reactions]])
 * and the order it plays them in. Waiting alternates a standing breath with a
 * clip from `IDLE_CLIPS`, drawn by a generator seeded with the exercise id:
 * the same seed gives the same order, no clip twice in a row.
 *
 * To add a clip, author it (here or in an `idle-*.ts` module) and list it in
 * `IDLE_CLIPS`. It starts and ends
 * on the standing base pose (`REST_STAND`), lasts 3 to 8 s at 12 fps and moves
 * no joint more than 3 px a frame, so any clip can follow any other.
 */

// The arm hanging, the hand by the pocket the phone comes out of.
const POCKET: Pose = { ...REST_STAND, elb: [12, 14], hand: [14, 18] };
const LOOK_AHEAD: Pose = { ...REST_STAND, head: [17, 5.5] };
const LOOK_BACK: Pose = { ...REST_STAND, head: [13.5, 4.5] };
const WATCH_READ: Pose = { ...REST_WATCH, head: [16, 6] };
// Hand on the chin, elbow forward.
const CHIN: Pose = { ...REST_STAND, elb: [17, 13.5], hand: [18, 8] };

const phoneScroll = () => new Timeline()
  .hold(REST_STAND, 3).to(POCKET, 6).hold(POCKET, 2, { phone: true }).to(REST_PHONE, 5, { phone: true })
  // The timer's resting clip: scroll, yawn, scroll.
  .hold(REST_PHONE, 14, { phone: true, eyes: 'flat' }).hold(REST_PHONE, 6, { phone: true, eyes: 'closed', mouth: 'open' })
  .hold(REST_PHONE, 12, { phone: true, eyes: 'flat' })
  .to(POCKET, 5, { phone: true }).hold(POCKET, 1).to(REST_STAND, 6).hold(REST_STAND, 2).frames;

const fidget = () => {
  const clip = new Timeline()
    // Look around.
    .hold(REST_STAND, 3).to(LOOK_AHEAD, 3).hold(LOOK_AHEAD, 6).to(LOOK_BACK, 4).hold(LOOK_BACK, 6, { eyes: 'wide' }).to(REST_STAND, 3)
    // Chalk the hands.
    .to(REST_CHALK, 4).to(REST_CHALK_LOW, 2, { chalk: true }).to(REST_CHALK, 2, { chalk: true })
    .to(REST_CHALK_LOW, 2, { chalk: true }).to(REST_CHALK, 2, { chalk: true })
    // Check the watch.
    .to(WATCH_READ, 4).hold(WATCH_READ, 10, { eyes: 'flat' }).to(REST_STAND, 5);
  // Tap a foot, three times.
  for (let tap = 0; tap < 3; tap += 1) clip.hold(REST_TAP, 3, { eyes: 'flat' }).hold(REST_STAND, 3, { eyes: 'flat' });
  return clip.hold(REST_STAND, 2).frames;
};

const bubble = (thought: Thought) => ({ thought });

const thinking = () => new Timeline()
  .hold(REST_STAND, 3).to(CHIN, 6).hold(CHIN, 4, { eyes: 'flat' })
  .hold(CHIN, 3, bubble({ size: 1 })).hold(CHIN, 3, bubble({ size: 2 }))
  .hold(CHIN, 5, bubble({ size: 3, mark: 1 })).hold(CHIN, 5, bubble({ size: 3, mark: 2 }))
  .hold(CHIN, 8, bubble({ size: 3, mark: 3 }))
  .hold(CHIN, 14, { ...bubble({ size: 3, mark: 'barbell' }), eyes: 'wide', mouth: 'smirk' })
  .hold(CHIN, 2, bubble({ size: 2 })).hold(CHIN, 2, bubble({ size: 1 }))
  .hold(CHIN, 3).to(REST_STAND, 6).hold(REST_STAND, 2).frames;

const flex: Pose = { ...REST_STAND, elb: [19, 11], hand: [20, 6], far: { elb: [9, 11], hand: [8, 6] } };
const mirrorCheck = () => new Timeline()
  .hold(REST_STAND, 4).to(flex, 9, { mirror: true }).hold(flex, 12, { mirror: true, mouth: 'smirk' })
  .to({ ...flex, head: [16, 6] }, 4, { mirror: true }).to(flex, 4, { mirror: true, sparkle: true })
  .to(REST_STAND, 9, { mirror: true }).hold(REST_STAND, 4).frames;

/** The clips the rotation draws from. */
export const IDLE_CLIPS = {
  'idle/phone-scroll': phoneScroll,
  'idle/fidget': fidget,
  'idle/thinking': thinking,
  'idle/keepy-uppies': keepyUppies,
  'idle/juggling': threeBallJuggling,
  'idle/dancing': dancing,
  'idle/scratching': scratching,
  'idle/mirror-check': mirrorCheck,
} as const satisfies Record<string, () => Keyframe[]>;

export type IdleClipId = keyof typeof IDLE_CLIPS;

export const IDLE_CLIP_IDS = Object.keys(IDLE_CLIPS) as IdleClipId[];

/** BoGa standing and breathing with nothing in hand. */
export const STANDING_CLIP_ID = 'standing';

// As long as the longest pause; a pause plays its start.
const breath = () => {
  const loop = idleLoop({ pose: REST_STAND, fx: { tick: 0 } }, 'above');
  return [...loop, ...loop].slice(0, MAX_PAUSE_FRAMES);
};

/**
 * Every standing clip the rig draws: the rotation's, the breath between them
 * and the long-idle stages' (`long-idle.ts`), which play beside equipment too.
 */
export const STANDING_CLIPS = { ...IDLE_CLIPS, ...LONG_IDLE_CLIPS, [STANDING_CLIP_ID]: breath } as const;

export type StandingClipId = keyof typeof STANDING_CLIPS;

/** The standing clips that loop: the breath, and sitting until the next stage. */
export const LOOPING_STANDING_CLIPS: readonly StandingClipId[] = [STANDING_CLIP_ID, SITTING_CLIP_ID];

// ---- the rotation ----

// The pause between clips: 4 s. The first one is 3 to 8 s by the seed, so two
// characters side by side fall out of step without a timer of their own.
export const PAUSE_FRAMES = 48;
export const MIN_PAUSE_FRAMES = 36;
export const MAX_PAUSE_FRAMES = 96;

/** Where a character is in its rotation: the generator's state and the last clip drawn (-1: none yet). */
export type IdleRotation = { seed: string; state: number; last: number };

// FNV-1a, 32 bits.
export const hash = (text: string): number => {
  let value = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) value = Math.imul(value ^ text.charCodeAt(index), 0x01000193);
  return value >>> 0;
};

// Mulberry32: a number in [0, 1) and the next state.
export const random = (state: number): [number, number] => {
  const next = (state + 0x6d2b79f5) >>> 0;
  let value = Math.imul(next ^ (next >>> 15), next | 1);
  value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
  return [((value ^ (value >>> 14)) >>> 0) / 2 ** 32, next];
};

export const idleRotation = (seed: string): IdleRotation => ({ seed, state: hash(seed), last: -1 });

/** The rotation for `seed`: another exercise starts its own order, never repeating the clip just played. */
export const reseeded = (rotation: IdleRotation, seed: string): IdleRotation =>
  (rotation.seed === seed ? rotation : { ...idleRotation(seed), last: rotation.last });

/** The next clip and the rotation after it: any clip first, then any but the last one. */
export const nextIdleClip = ({ seed, state, last }: IdleRotation): { clip: IdleClipId; rotation: IdleRotation } => {
  const [value, next] = random(state);
  const count = IDLE_CLIP_IDS.length;
  const index = last < 0 ? Math.floor(value * count) : (last + 1 + Math.floor(value * (count - 1))) % count;
  return { clip: IDLE_CLIP_IDS[index], rotation: { seed, state: next, last: index } };
};

/** How long the pause before the next clip lasts, in frames. */
export const pauseFrames = ({ seed, last }: IdleRotation): number =>
  (last < 0 ? MIN_PAUSE_FRAMES + (hash(`${seed}/pause`) % (MAX_PAUSE_FRAMES - MIN_PAUSE_FRAMES + 1)) : PAUSE_FRAMES);
