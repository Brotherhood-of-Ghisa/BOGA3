import {
  REST_CHALK, REST_CHALK_LOW, REST_PHONE, REST_STAND, REST_TAP, REST_WATCH, Timeline,
  type Keyframe, type Pose, type Thought,
} from './rig';

/**
 * The standing clips BoGa plays while it waits ([[sprites.workout-reactions]]).
 * Each starts and ends on the standing base pose, lasts 3 to 8 s at 12 fps and
 * moves no joint more than 3 px a frame, so the rotation can follow any of
 * them with any other.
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

export const IDLE_CLIPS = {
  'idle/phone-scroll': phoneScroll,
  'idle/fidget': fidget,
  'idle/thinking': thinking,
} as const satisfies Record<string, () => Keyframe[]>;

export type IdleClipId = keyof typeof IDLE_CLIPS;

export const IDLE_CLIP_IDS = Object.keys(IDLE_CLIPS) as IdleClipId[];
