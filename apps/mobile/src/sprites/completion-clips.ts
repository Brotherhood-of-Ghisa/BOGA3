import { flattenedFx } from './lift-clips';
import { PINNED, QUARTER, REST_STAND, SELFIE, Timeline, withoutPlate } from './rig';

const standing = () => new Timeline().hold(REST_STAND, 1);
const selfie = withoutPlate(SELFIE);
const stumble = withoutPlate(QUARTER);
const down = withoutPlate(PINNED);

export const COMPLETION_CLIPS = {
  'fist-pump': () => standing()
    .to(REST_STAND, 4, { mouth: 'grit' })
    .to({ ...REST_STAND, elb: [23, 11], hand: [25, 6] }, 4, { mouth: 'smirk' })
    .hold({ ...REST_STAND, elb: [23, 11], hand: [25, 6] }, 10, { mouth: 'smirk' }).frames,
  slump: () => standing()
    .to({ ...REST_STAND, head: [18, 10], neck: [17, 14] }, 6, { eyes: 'closed' })
    .hold({ ...REST_STAND, head: [18, 10], neck: [17, 14] }, 10, { eyes: 'closed' }).frames,
  sunglasses: () => standing()
    .hold(REST_STAND, 5, index => ({ shades: 4 - index, sparkle: true }))
    .hold(REST_STAND, 9, { shades: 0, mouth: 'smirk', sparkle: true }).frames,
  'victory-selfie': () => standing()
    .to(selfie, 4, { phone: true }).hold(selfie, 3, { phone: true, mouth: 'smirk' })
    .hold(selfie, 1, { phone: true, flash: true })
    .hold(selfie, 8, { phone: true, mouth: 'smirk' }).frames,
  'seeing-ghosts': () => standing()
    .hold(REST_STAND, 6, index => ({ eyes: 'wide', ghost: { dy: -index, alpha: 0.6 } }))
    .hold(REST_STAND, 8, { eyes: 'wide', ghost: { dy: -6, alpha: 0.5 } }).frames,
  wipeout: () => standing()
    .to(stumble, 3, { eyes: 'wide' }).to(down, 4, { eyes: 'wide' })
    .hold(down, 12, flattenedFx({ x: 15, y: 20 })).frames,
};

export type CompletionClipId = keyof typeof COMPLETION_CLIPS;
