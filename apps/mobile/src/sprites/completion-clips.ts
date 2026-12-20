import { flattenedFx } from './lift-clips';
import { QUARTER, REST_ASLEEP, REST_STAND, SELFIE, Timeline, withoutPlate, type Pose } from './rig';

const standing = () => new Timeline().hold(REST_STAND, 1);
const selfie = withoutPlate(SELFIE);
const stumble = withoutPlate(QUARTER);
// Flat on the back, arms at the sides.
const down = REST_ASLEEP;
// Shoulders rounded forward, arms hanging straight down, the head hung towards the floor.
const slumped: Pose = { ...REST_STAND, neck: [15, 10.5], head: [19, 11.5], elb: [17.5, 14.5], hand: [18.5, 19], face: 'down' };

const cheer: Pose = { ...REST_STAND, elb: [18, 8], hand: [21, 4], far: { elb: [10, 8], hand: [7, 4] } };
const bowed: Pose = { ...slumped, elb: [16, 14], hand: [19, 11], far: { elb: [13, 14], hand: [17, 11] } };

export const COMPLETION_CLIPS = {
  medal: () => standing().to(cheer, 8, { medal: true }).hold(cheer, 12, { medal: true, sparkle: true })
    .to(REST_STAND, 6, { medal: true }).hold(REST_STAND, 8, { medal: true, mouth: 'smirk' }).frames,
  celebration: () => standing().to(stumble, 4).to(cheer, 6, { sparkle: true })
    .hold(cheer, 10, { mouth: 'open', sparkle: true }).to(REST_STAND, 6).frames,
  defeat: () => standing().to(slumped, 10).to(bowed, 7, { eyes: 'closed' })
    .hold(bowed, 17, { eyes: 'closed', sweat: true }).frames,
  'fist-pump': () => standing()
    .to(REST_STAND, 4, { mouth: 'grit' })
    .to({ ...REST_STAND, elb: [19, 12], hand: [21, 7.5] }, 4, { mouth: 'smirk' })
    .hold({ ...REST_STAND, elb: [19, 12], hand: [21, 7.5] }, 10, { mouth: 'smirk' }).frames,
  slump: () => standing()
    .to(slumped, 6, { eyes: 'closed' })
    .hold(slumped, 10, { eyes: 'closed' }).frames,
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
    .hold(down, 12, flattenedFx({ x: 6, y: 19 })).frames,
};

export type CompletionClipId = keyof typeof COMPLETION_CLIPS;
