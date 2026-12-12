import { REST_STAND, Timeline, type Effects, type Keyframe, type Pose } from './rig';

/** The dancing and scratching idle clips. */

// ---- dancing: a bounce, a disco point, the running man, a finish ----

const GROOVE_UP: Pose = { ...REST_STAND, elb: [17, 13], hand: [19, 10] };
const GROOVE_DOWN: Pose = {
  head: [16, 7], neck: [14, 12], hip: [13, 20], knee: [16, 24], ankle: [14, 29], toe: [17, 29],
  elb: [15, 17], hand: [19, 16],
};
const DISCO_UP: Pose = { ...REST_STAND, head: [14, 5], hip: [15.5, 18], elb: [18, 7], hand: [22, 3] };
const DISCO_DOWN: Pose = { ...REST_STAND, head: [15.5, 5.5], hip: [12.5, 19], knee: [15, 23.5], elb: [15, 15], hand: [13, 19] };
// The running man: one knee up while the other foot slides back.
const UP_LEG = { knee: [19, 21], ankle: [17.5, 26], toe: [20.5, 27] } as const;
const BACK_LEG = { knee: [12, 24], ankle: [10, 29], toe: [13, 29] } as const;
const runner = { ...REST_STAND, head: [16, 6], neck: [15, 11] } as const;
const RUN_NEAR: Pose = { ...runner, ...UP_LEG, elb: [12, 15], hand: [15, 17], far: { ...BACK_LEG, elb: [19, 14], hand: [21, 11] } };
const RUN_FAR: Pose = { ...runner, ...BACK_LEG, elb: [19, 14], hand: [21, 11], far: { ...UP_LEG, elb: [11, 15], hand: [14, 17] } };
const FINISH: Pose = { ...REST_STAND, head: [13.5, 5], hip: [15, 18], toe: [17, 27], elb: [10, 6], hand: [8, 2], far: { elb: [18, 7], hand: [21, 2.5] } };

export const dancing = (): Keyframe[] => {
  const clip = new Timeline().hold(REST_STAND, 3);
  // Dance moves snap at a steady speed rather than easing.
  const move = (pose: Pose, frames: number, fx: Effects) => clip.to(pose, frames, fx, (t) => t);
  const happy = { mouth: 'smirk' } as const;
  const feeling = { eyes: 'closed', mouth: 'smirk' } as const;
  move(GROOVE_DOWN, 4, feeling);
  for (let beat = 0; beat < 2; beat += 1) { move(GROOVE_UP, 3, happy); move(GROOVE_DOWN, 3, feeling); }
  for (let beat = 0; beat < 2; beat += 1) {
    move(DISCO_UP, 7, happy).hold(DISCO_UP, 2, happy);
    move(DISCO_DOWN, 7, happy);
  }
  move(RUN_NEAR, 5, happy);
  for (let step = 0; step < 2; step += 1) { move(RUN_FAR, 4, happy); move(RUN_NEAR, 4, happy); }
  move(FINISH, 7, happy).hold(FINISH, 5, { eyes: 'closed', mouth: 'open', sparkle: true });
  return clip.to(REST_STAND, 9).hold(REST_STAND, 2).frames;
};

// ---- scratching: the top of the head, then the back ----

const HEAD_A: Pose = { ...REST_STAND, head: [15.5, 5.5], elb: [9, 7], hand: [12.5, 3] };
const HEAD_B: Pose = { ...HEAD_A, head: [15.5, 6], hand: [15, 2.5] };
// Elbow up, reaching down behind the shoulder, chest out.
const BACK_A: Pose = { ...REST_STAND, head: [15.5, 5], neck: [15, 10], elb: [9.5, 7], hand: [10.5, 12] };
const BACK_B: Pose = { ...BACK_A, head: [15, 5], elb: [9, 8], hand: [11, 15] };

export const scratching = (): Keyframe[] => {
  const clip = new Timeline().hold(REST_STAND, 3)
    // An itch.
    .hold(REST_STAND, 4, { eyes: 'wide' }).to(HEAD_A, 5, { armFront: true });
  const head = { eyes: 'flat', armFront: true } as const;
  for (let rub = 0; rub < 4; rub += 1) clip.to(HEAD_B, 2, head).to(HEAD_A, 2, head);
  clip.to(REST_STAND, 4).hold(REST_STAND, 3, { eyes: 'wide' }).to(BACK_A, 6, { eyes: 'flat' });
  const back = { eyes: 'closed', mouth: 'open' } as const;
  for (let rub = 0; rub < 3; rub += 1) clip.to(BACK_B, 3, back).to(BACK_A, 3, back);
  return clip.hold(BACK_A, 4, { eyes: 'closed', mouth: 'smirk' }).to(REST_STAND, 6).hold(REST_STAND, 2).frames;
};
