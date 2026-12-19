import { createHash } from 'crypto';

import { SPRITE_LIBRARIES } from '@/src/sprites/animations';
import { cardClipId, clipById, clipFrames, type ClipId } from '@/src/sprites/clips';
import { FLOOR_JUMP_LAST_FRAME, floorJumpFrame } from '@/src/sprites/floor-jump';
import { CARTWHEEL_FRAME_COUNT, platformCartwheelFrame } from '@/src/sprites/platform-cartwheel';

// Platform, the animation picker and the BoGa routine share the rep and
// waiting clips: bridges are added between clips, never inside them. These
// digests pin the clips' keyframes, Platform's drawn rep frames and its
// jump and cartwheel frames, so a change to any of them is deliberate.

const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 16);
const LOOK = { hairStyle: 'short', accessory: 'none', floor: true } as const;
const JUMPS = [0, 1, 2].map(variant => ({ from: { x: 40, y: 200 }, to: { x: 220, y: 120 }, variant }));

const pins = () => {
  const lifts = Object.fromEntries(SPRITE_LIBRARIES[0].animations.flatMap(lift => (['rep', 'waiting'] as const).map((mood) => {
    const id: ClipId = cardClipId(lift, mood);
    return [id, digest(clipById(id).keyframes)];
  })));
  return {
    ...lifts,
    'platform rep frames': digest(SPRITE_LIBRARIES[0].animations.map(lift => clipFrames(cardClipId(lift, 'rep'), LOOK))),
    'platform round': digest([clipById('round').keyframes, clipFrames('round', LOOK)]),
    'platform jumps': digest(JUMPS.map(jump => Array.from({ length: FLOOR_JUMP_LAST_FRAME + 1 }, (_, frame) => floorJumpFrame(jump, frame)))),
    'platform cartwheel': digest(JUMPS.map(jump => Array.from({ length: CARTWHEEL_FRAME_COUNT }, (_, index) => platformCartwheelFrame(jump, index)))),
  };
};

it('keeps the shared rep and waiting keyframes and Platform\'s frames unchanged', () => {
  expect(pins()).toEqual(PINNED);
});

const PINNED = {
  'bench/rep': '6ea6e18f79155999',
  'bench/waiting': 'd79aa900f9fd9530',
  'curl/rep': '0c6ec9682b8daf1b',
  'curl/waiting': '1a772906bc00ee97',
  'deadlift/rep': '3d0bb493078ebd18',
  'deadlift/waiting': 'aa1b9928a2d327a1',
  'dumbbell-arnold-press/rep': 'edec3b2a9f899f01',
  'dumbbell-arnold-press/waiting': 'c8c26c14c86a96fa',
  'dumbbell-bench-press/rep': 'd69f96f2183688ae',
  'dumbbell-bench-press/waiting': '64ad3c1c5cec11a2',
  'dumbbell-preacher-curl/rep': 'f439070392b71e10',
  'dumbbell-preacher-curl/waiting': 'e474eebfc8a36ed3',
  'parallel-dips/rep': 'a70e0e01d93a7dd6',
  'parallel-dips/waiting': '7e05925c899c1ae6',
  'platform cartwheel': 'fea9da00fe5ec761',
  'platform jumps': 'f022ac57c9e3f6ed',
  'platform rep frames': '911d966557eb9ddc',
  'platform round': 'a23b592db22c183b',
  'preacher-curl/rep': '2c60d57194b510ea',
  'preacher-curl/waiting': '3d2fa896cdbe066e',
  'pullup/rep': 'f441174ef65a65b0',
  'pullup/waiting': '3fab785b70e1e2c7',
  'pushdown/rep': '96d80259b0ac48e3',
  'pushdown/waiting': '4a4d7e636cfab399',
  'seated-leg-curl-machine/rep': 'aacdf279320aa64e',
  'seated-leg-curl-machine/waiting': '4f01068ab73645c6',
  'seated-leg-extension-machine/rep': '25a4219198a16ff0',
  'seated-leg-extension-machine/waiting': 'b2e231c490a437db',
  'smith-incline-bench-press-60/rep': '58da8b91302d813c',
  'smith-incline-bench-press-60/waiting': '53a41893e4149536',
  'squat/rep': '9f7ac8ea68f40085',
  'squat/waiting': 'd40baafbbb61c449',
  'triceps-pushdown-v-bar/rep': '6651254680f2647c',
  'triceps-pushdown-v-bar/waiting': '63ca42931e9e97ec',
  'weighted-pullup/rep': 'c940d180fecb43ad',
  'weighted-pullup/waiting': 'ef4665d9bb620e0e',
};
