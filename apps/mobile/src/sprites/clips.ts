import type { BoGaAnimation } from './animations';
import { ARNOLD_PRESS_CLIPS } from './clips-arnold-press';
import { BENCH_CLIPS } from './clips-bench';
import { DUMBBELL_BENCH_CLIPS, SMITH_INCLINE_CLIPS } from './clips-press-variants';
import { COMPLETION_CLIPS, type CompletionClipId } from './completion-clips';
import { idleLoop } from './idle';
import { LOOPING_STANDING_CLIPS, STANDING_CLIPS, type StandingClipId } from './idle-clips';
import { CURL_CLIPS } from './clips-curl';
import { DEADLIFT_CLIPS } from './clips-deadlift';
import { DIPS_CLIPS } from './clips-dips';
import { LEG_CURL_CLIPS, LEG_EXTENSION_CLIPS } from './clips-leg-machines';
import { PULLUP_CLIPS } from './clips-pullup';
import { WEIGHTED_PULLUP_CLIPS } from './clips-weighted-pullup';
import { DUMBBELL_PREACHER_CLIPS, PREACHER_CURL_CLIPS } from './clips-preacher-curl';
import { PUSHDOWN_CLIPS, V_BAR_PUSHDOWN_CLIPS } from './clips-pushdown';
import { SQUAT_CLIPS } from './clips-squat';
import { CARD_MOODS, type CardMood, type LiftClips } from './lift-clips';
import { drawPose, type SpriteFrame, type SpriteLook } from './raster';
import {
  BOTTOM, REST_ASLEEP, REST_CHALK, REST_CHALK_LOW, REST_PHONE, REST_STAND, REST_TAP, REST_WATCH, Timeline,
  withoutPlate, type Keyframe,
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

export type CardClipId = `${BoGaAnimation}/${CardMood}`;
export type TimerClipId = 'resting' | 'ready' | 'over' | 'asleep' | 'round';
export type ClipId = CardClipId | TimerClipId | CompletionClipId | StandingClipId;

// `keyframes` play first; then `loop` repeats them, else a `tail` repeats, else the clip stops.
export type Clip = { id: ClipId; keyframes: Keyframe[]; loop: boolean; tail: Keyframe[]; still: number };

const LIFTS: Readonly<Record<BoGaAnimation, LiftClips>> = {
  squat: SQUAT_CLIPS, deadlift: DEADLIFT_CLIPS, bench: BENCH_CLIPS,
  pullup: PULLUP_CLIPS, 'weighted-pullup': WEIGHTED_PULLUP_CLIPS, 'parallel-dips': DIPS_CLIPS, curl: CURL_CLIPS, pushdown: PUSHDOWN_CLIPS,
  'preacher-curl': PREACHER_CURL_CLIPS,
  'dumbbell-bench-press': DUMBBELL_BENCH_CLIPS,
  'dumbbell-preacher-curl': DUMBBELL_PREACHER_CLIPS,
  'smith-incline-bench-press-60': SMITH_INCLINE_CLIPS,
  'triceps-pushdown-v-bar': V_BAR_PUSHDOWN_CLIPS,
  'seated-leg-curl-machine': LEG_CURL_CLIPS,
  'seated-leg-extension-machine': LEG_EXTENSION_CLIPS,
  'dumbbell-arnold-press': ARNOLD_PRESS_CLIPS,
};

export const cardClipId = (lift: BoGaAnimation, mood: CardMood): CardClipId => `${lift}/${mood}`;

export const CARD_CLIP_IDS: readonly CardClipId[] = (Object.keys(LIFTS) as BoGaAnimation[])
  .flatMap((lift) => CARD_MOODS.map((mood) => cardClipId(lift, mood)));

const lastIndex = (keyframes: Keyframe[]) => keyframes.length - 1;

const cardTail = (lift: BoGaAnimation, mood: CardMood, keyframes: Keyframe[]): Keyframe[] => {
  if (mood === 'waiting') return [];
  if (mood === 'rep') return LIFTS[lift].waiting();
  return idleLoop(keyframes[lastIndex(keyframes)], mood);
};

const card = (id: CardClipId): Clip => {
  const [lift, mood] = id.split('/') as [BoGaAnimation, CardMood];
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

const TIMERS: Readonly<Record<TimerClipId, () => Clip>> = {
  resting: () => timer('resting', restingClip()),
  ready: () => timer('ready', readyClip()),
  over: () => timer('over', overClip()),
  asleep: () => timer('asleep', asleepClip()),
  round: () => ({ ...timer('round', roundClip()), still: 0 }),
};

const isTimerClip = (id: ClipId): id is TimerClipId => id in TIMERS;
const isCompletionClip = (id: ClipId): id is CompletionClipId => id in COMPLETION_CLIPS;

/** True for a clip this app draws with the BoGa rig (a reaction choice may name an imported one). */
export const isClipId = (value: string): value is ClipId =>
  Object.hasOwn(TIMERS, value) || Object.hasOwn(COMPLETION_CLIPS, value) || Object.hasOwn(STANDING_CLIPS, value) || (CARD_CLIP_IDS as readonly string[]).includes(value);

const completion = (id: CompletionClipId): Clip => {
  const keyframes = COMPLETION_CLIPS[id]();
  return { id, keyframes, loop: false, tail: [], still: lastIndex(keyframes) };
};

const isStandingClip = (id: ClipId): id is StandingClipId => id in STANDING_CLIPS;

// The breath between idle clips and sitting loop; an idle clip, bored and getting up play once.
const standingClip = (id: StandingClipId): Clip =>
  ({ id, keyframes: STANDING_CLIPS[id](), loop: LOOPING_STANDING_CLIPS.includes(id), tail: [], still: 0 });

const clipCache = new Map<ClipId, Clip>();

export const clipById = (id: ClipId): Clip => {
  const cached = clipCache.get(id);
  if (cached) return cached;
  const clip = isTimerClip(id) ? TIMERS[id]() : isCompletionClip(id) ? completion(id) : isStandingClip(id) ? standingClip(id) : card(id);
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
