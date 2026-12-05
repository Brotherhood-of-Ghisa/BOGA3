import { drawPose, type SpriteFrame, type SpriteLook } from './raster';
import {
  BOTTOM, easeOut, LOOK_AROUND, PINNED, QUARTER, READING, REST_ASLEEP, REST_CHALK, REST_CHALK_LOW, REST_PHONE,
  REST_STAND, REST_TAP, REST_WATCH, SELFIE, SIT, STAND, Timeline, withoutPlate, type Effects, type Keyframe,
} from './rig';

/**
 * Every animation the character plays, at 12 frames a second. A card clip
 * plays once and freezes on its last frame; a timer clip loops while its state
 * lasts. `still` is the frame shown when the phone asks for reduced motion.
 */

export const SPRITE_FPS = 12;

export type CardClipId = 'waiting' | 'first' | 'rep' | 'pr' | 'above' | 'usual' | 'below' | 'way-below';
export type TimerClipId = 'resting' | 'ready' | 'over' | 'asleep' | 'round';
export type ClipId = CardClipId | TimerClipId;

export type Clip = { id: ClipId; keyframes: Keyframe[]; loop: boolean; still: number };

const shake = (index: number) => (index % 2 ? 1 : -1);
const lastIndex = (keyframes: Keyframe[]) => keyframes.length - 1;

const card = (id: CardClipId, keyframes: Keyframe[]): Clip => ({ id, keyframes, loop: false, still: lastIndex(keyframes) });
const timer = (id: TimerClipId, keyframes: Keyframe[], still = 0): Clip => ({ id, keyframes, loop: id !== 'round', still });

const grinding = (index: number): Effects => ({ red: true, mouth: 'grit', shake: shake(index), sweat: true });

const prClip = () => new Timeline()
  .hold(STAND, 4).to(BOTTOM, 6).hold(BOTTOM, 2).to(STAND, 3, {}, easeOut)
  .hold(STAND, 1, { gold: true, flash: true })
  .hold(STAND, 5, (index) => ({ gold: true, shades: 4 - index, sparkle: true }))
  .hold(STAND, 3, { gold: true, shades: 0, sparkle: true, mouth: 'smirk' })
  .hold(STAND, 22, { gold: true, shades: 0, sparkle: true, cigar: true }).frames;

const aboveClip = () => new Timeline()
  .hold(STAND, 3).to(BOTTOM, 4).to(STAND, 4).to(BOTTOM, 4).to(STAND, 4)
  .to(SELFIE, 4, { phone: true }).hold(SELFIE, 4, { phone: true, mouth: 'smirk' })
  .hold(SELFIE, 1, { phone: true, flash: true }).hold(SELFIE, 7, { phone: true, mouth: 'smirk' })
  .to(STAND, 3).hold(STAND, 3, { mouth: 'smirk' }).frames;

const usualClip = () => new Timeline()
  .hold(STAND, 4, { eyes: 'flat' }).to(BOTTOM, 7, { eyes: 'flat' }).hold(BOTTOM, 1, { eyes: 'flat' })
  .to(STAND, 7, { eyes: 'flat' }).hold(STAND, 3, { eyes: 'flat' })
  .hold(STAND, 6, { eyes: 'closed', mouth: 'open' }).hold(STAND, 8, { eyes: 'flat' }).frames;

const belowClip = () => new Timeline()
  .hold(STAND, 3).to(BOTTOM, 6).hold(BOTTOM, 5, grinding)
  .hold(BOTTOM, 14, (index) => ({ red: true, eyes: 'closed', ghost: { dy: -Math.min(9, index * 0.9), alpha: 0.7 } }))
  .hold(BOTTOM, 2, { red: true, eyes: 'wide', ghost: { dy: -3, alpha: 0.3 } })
  .hold(BOTTOM, 2, { red: true, eyes: 'wide', mouth: 'grit' })
  .to(STAND, 10, { red: true, mouth: 'grit', sweat: true }).hold(STAND, 5, { red: true, eyes: 'flat', sweat: true }).frames;

const pinnedFx = (index: number): Effects => ({
  eyes: 'x',
  ...(index > 4 ? { ghost: { x: 15, y: 20, dy: -Math.min(16, (index - 4) * 0.6), alpha: Math.max(0.2, 0.75 - (index - 4) * 0.015) } } : {}),
  ...(index > 10 ? { fly: index } : {}),
});

const wayBelowClip = () => new Timeline()
  .hold(STAND, 3).to(BOTTOM, 6).hold(BOTTOM, 6, grinding)
  .to(SIT, 3, { red: true, eyes: 'wide' }, easeOut).hold(SIT, 2, { red: true, eyes: 'wide' })
  .to(PINNED, 4, { eyes: 'x' }).hold(PINNED, 34, pinnedFx).frames;

const firstClip = () => new Timeline()
  .hold(READING, 8, { paper: 1, qmark: true }).hold(READING, 6, { paper: 2, qmark: true })
  .to(STAND, 3).to(QUARTER, 4).hold(QUARTER, 2).to(STAND, 3).hold(STAND, 10, { mouth: 'smirk' }).frames;

const repClip = () => new Timeline().hold(STAND, 2).to(BOTTOM, 6).hold(BOTTOM, 1).to(STAND, 6).hold(STAND, 2).frames;

const waitingClip = () => new Timeline()
  .hold(STAND, 10, { eyes: 'flat' }).hold(STAND, 2, { eyes: 'closed' })
  .hold(LOOK_AROUND, 6, { eyes: 'flat' }).hold(STAND, 4, { eyes: 'flat' }).frames;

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

const BUILDERS: Readonly<Record<ClipId, () => Clip>> = {
  pr: () => card('pr', prClip()),
  above: () => card('above', aboveClip()),
  usual: () => card('usual', usualClip()),
  below: () => card('below', belowClip()),
  'way-below': () => card('way-below', wayBelowClip()),
  first: () => card('first', firstClip()),
  rep: () => card('rep', repClip()),
  waiting: () => card('waiting', waitingClip()),
  resting: () => timer('resting', restingClip()),
  ready: () => timer('ready', readyClip()),
  over: () => timer('over', overClip()),
  asleep: () => timer('asleep', asleepClip()),
  round: () => ({ ...timer('round', roundClip()), still: 0 }),
};

const clipCache = new Map<ClipId, Clip>();

export const clipById = (id: ClipId): Clip => {
  const cached = clipCache.get(id);
  if (cached) return cached;
  const clip = BUILDERS[id]();
  clipCache.set(id, clip);
  return clip;
};

const frameCache = new Map<string, SpriteFrame[]>();

/** A clip's rasterised frames for one look; colours are applied at paint time. */
export const clipFrames = (id: ClipId, look: SpriteLook): SpriteFrame[] => {
  const key = `${id}:${look.hairStyle}:${look.accessory}:${look.floor ? 'floor' : 'bare'}`;
  const cached = frameCache.get(key);
  if (cached) return cached;
  const frames = clipById(id).keyframes.map((keyframe) => drawPose(keyframe.pose, keyframe.fx, look));
  frameCache.set(key, frames);
  return frames;
};
