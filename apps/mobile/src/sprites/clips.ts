import { BACK_SQUAT_ANIMATION, type SpriteAnimation } from './animations';
import { BENCH_CLIPS } from './clips-bench';
import { idleLoop } from './idle';
import { CURL_CLIPS } from './clips-curl';
import { DEADLIFT_CLIPS } from './clips-deadlift';
import { PULLUP_CLIPS } from './clips-pullup';
import { PUSHDOWN_CLIPS } from './clips-pushdown';
import { SQUAT_CLIPS } from './clips-squat';
import { CARD_MOODS, type CardMood, type LiftClips } from './lift-clips';
import { drawPose, type SpriteFrame, type SpriteLook } from './raster';
import {
  BOTTOM, REST_ASLEEP, REST_CHALK, REST_CHALK_LOW, REST_PHONE, REST_STAND, REST_TAP, REST_WATCH, Timeline,
  withoutPlate, type Keyframe, type Pose,
} from './rig';

/**
 * Every animation the character plays, at 12 frames a second. A card clip is
 * a lift's take on a mood (`squat/pr`): it plays once, then loops its `tail`
 * so the sprite never freezes (`idleLoop`; a rep goes back to waiting, and
 * waiting loops itself). A timer clip is the same for every lift (the bar is
 * racked) and loops while its state lasts; a round plays once. `still` is the
 * frame shown when the phone asks for reduced motion.
 */

export const SPRITE_FPS = 12;

type NativeLift = Exclude<SpriteAnimation, typeof BACK_SQUAT_ANIMATION>;
export type CardClipId = `${NativeLift}/${CardMood}`;
export type TimerClipId = 'resting' | 'ready' | 'over' | 'asleep' | 'round';
type StandaloneClipId = TimerClipId | 'phone-scroll';
export type ClipId = CardClipId | StandaloneClipId;

// `keyframes` play first; then `loop` repeats them, else a `tail` repeats, else the clip stops.
export type Clip = { id: ClipId; keyframes: Keyframe[]; loop: boolean; tail: Keyframe[]; still: number };

const LIFTS: Readonly<Record<NativeLift, LiftClips>> = {
  squat: SQUAT_CLIPS, deadlift: DEADLIFT_CLIPS, bench: BENCH_CLIPS,
  pullup: PULLUP_CLIPS, curl: CURL_CLIPS, pushdown: PUSHDOWN_CLIPS,
};

// The imported back squat uses the native squat clips for its card reactions.
export const cardClipId = (lift: SpriteAnimation, mood: CardMood): CardClipId =>
  `${lift === BACK_SQUAT_ANIMATION ? 'squat' : lift}/${mood}`;

export const CARD_CLIP_IDS: readonly CardClipId[] = (Object.keys(LIFTS) as NativeLift[])
  .flatMap((lift) => CARD_MOODS.map((mood) => cardClipId(lift, mood)));

const lastIndex = (keyframes: Keyframe[]) => keyframes.length - 1;

const cardTail = (lift: NativeLift, mood: CardMood, keyframes: Keyframe[]): Keyframe[] => {
  if (mood === 'waiting') return [];
  if (mood === 'rep') return LIFTS[lift].waiting();
  return idleLoop(keyframes[lastIndex(keyframes)], mood);
};

const card = (id: CardClipId): Clip => {
  const [lift, mood] = id.split('/') as [NativeLift, CardMood];
  const keyframes = LIFTS[lift][mood]();
  return { id, keyframes, loop: mood === 'waiting', tail: cardTail(lift, mood, keyframes), still: lastIndex(keyframes) };
};
const timer = (id: TimerClipId, keyframes: Keyframe[], still = 0): Clip => ({ id, keyframes, loop: id !== 'round', tail: [], still });

const restingClip = () => new Timeline()
  .hold(REST_PHONE, 14, { phone: true, eyes: 'flat' }).hold(REST_PHONE, 6, { phone: true, eyes: 'closed', mouth: 'open' })
  .hold(REST_PHONE, 12, { phone: true, eyes: 'flat' }).frames;

const readyClip = () => new Timeline()
  .hold(REST_CHALK, 2).hold(REST_CHALK_LOW, 2, { chalk: true }).hold(REST_CHALK, 2, { chalk: true })
  .hold(REST_CHALK_LOW, 2, { chalk: true }).hold(REST_STAND, 6, { mouth: 'grit' }).frames;

const overClip = () => new Timeline()
  .hold(REST_STAND, 3, { eyes: 'flat' }).hold(REST_TAP, 2, { eyes: 'flat' }).hold(REST_STAND, 2, { eyes: 'flat' })
  .hold(REST_TAP, 2, { eyes: 'flat' }).hold(REST_STAND, 2, { eyes: 'flat' }).to(REST_WATCH, 3, { eyes: 'flat' })
  .hold(REST_WATCH, 8, { eyes: 'flat' }).to(REST_STAND, 3, { eyes: 'flat' }).frames;

const asleepClip = () => new Timeline().hold(REST_ASLEEP, 36, { eyes: 'closed', zzz: true }).frames;

const roundClip = () => new Timeline()
  .hold(REST_STAND, 1).to(withoutPlate(BOTTOM), 4).to(REST_STAND, 4, { mouth: 'grit' }).hold(REST_STAND, 2).frames;

const PHONE_SCROLL_POSE: Pose = { ...REST_PHONE, head: [16, 7], elb: [18, 17], hand: [23, 15] };

const phoneScrollClip = (): Clip => ({
  id: 'phone-scroll',
  keyframes: new Timeline()
    .hold(PHONE_SCROLL_POSE, 10, { phoneScroll: [-4, -2] })
    .hold(PHONE_SCROLL_POSE, 4, (index) => ({ phoneScroll: [index - 3, -2] }))
    .hold(PHONE_SCROLL_POSE, 4, (index) => ({ phoneScroll: [0, -2.5 - index * 0.5] }))
    .hold(PHONE_SCROLL_POSE, 4, (index) => ({ phoneScroll: [-1 - index, -4] }))
    .hold(PHONE_SCROLL_POSE, 4, (index) => ({ phoneScroll: [-4, -3.5 + index * 0.5] }))
    .frames,
  loop: true,
  tail: [],
  still: 0,
});

const STANDALONE_CLIPS: Readonly<Record<StandaloneClipId, () => Clip>> = {
  resting: () => timer('resting', restingClip()),
  ready: () => timer('ready', readyClip()),
  over: () => timer('over', overClip()),
  asleep: () => timer('asleep', asleepClip()),
  round: () => ({ ...timer('round', roundClip()), still: 0 }),
  'phone-scroll': phoneScrollClip,
};

const isStandaloneClip = (id: ClipId): id is StandaloneClipId => id in STANDALONE_CLIPS;

const clipCache = new Map<ClipId, Clip>();

export const clipById = (id: ClipId): Clip => {
  const cached = clipCache.get(id);
  if (cached) return cached;
  const clip = isStandaloneClip(id) ? STANDALONE_CLIPS[id]() : card(id);
  clipCache.set(id, clip);
  return clip;
};

const frameCache = new Map<string, SpriteFrame[]>();

/** A clip's rasterised frames, its tail after them, for one look; colours are applied at paint time. */
export const clipFrames = (id: ClipId, look: SpriteLook): SpriteFrame[] => {
  const key = `${id}:${look.hairStyle}:${look.accessory}:${look.floor ? 'floor' : 'bare'}`;
  const cached = frameCache.get(key);
  if (cached) return cached;
  const clip = clipById(id);
  const frames = [...clip.keyframes, ...clip.tail].map((keyframe) => drawPose(keyframe.pose, keyframe.fx, look));
  frameCache.set(key, frames);
  return frames;
};
