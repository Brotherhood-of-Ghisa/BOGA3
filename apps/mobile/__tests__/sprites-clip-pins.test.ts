import { createHash } from 'crypto';

import { SPRITE_ANIMATIONS } from '@/src/sprites/animations';
import { cardClipId, clipById, type ClipId } from '@/src/sprites/clips';
import { DEFAULT_SPRITE_CHARACTER, DEFAULT_UNIFIED_LOOK, rigPreset } from '@/src/sprites/character';
import { buildRamps } from '@/src/sprites/palette';
import { SPATIAL_LIFTS, unifiedRep } from '@/src/sprites/unified-motion';
import { unifiedFrame, unifiedRamps } from '@/src/sprites/unified-art';
import { FLOOR_JUMP_LAST_FRAME, floorJumpFrame } from '@/src/sprites/floor-jump';
import { CARTWHEEL_FRAME_COUNT, platformCartwheelFrame } from '@/src/sprites/platform-cartwheel';

// Platform, the animation picker and the BoGa routine share the rep and
// waiting clips: bridges are added between clips, never inside them. These
// digests pin the clips' keyframes, Platform's drawn rep frames and its
// jump and cartwheel frames, so a change to any of them is deliberate.

const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 16);
const LOOK = DEFAULT_SPRITE_CHARACTER;
const JUMPS = [0, 1, 2].map(variant => ({ from: { x: 40, y: 200 }, to: { x: 220, y: 120 }, variant }));

const pins = () => {
  const lifts = Object.fromEntries(SPRITE_ANIMATIONS.flatMap(lift => (['rep', 'waiting'] as const).map((mood) => {
    const id: ClipId = cardClipId(lift, mood);
    return [id, digest(clipById(id).keyframes)];
  })));
  return {
    ...lifts,
    'platform rep frames': digest(SPRITE_ANIMATIONS.map(lift => unifiedRep(lift).map(k => unifiedFrame(lift, k, LOOK, DEFAULT_UNIFIED_LOOK)))),
    'platform round': digest([clipById('round').keyframes, clipById('round').keyframes.map(k => unifiedFrame(null, k, LOOK, DEFAULT_UNIFIED_LOOK))]),
    'platform jumps': digest(JUMPS.map(jump => Array.from({ length: FLOOR_JUMP_LAST_FRAME + 1 }, (_, frame) => floorJumpFrame(jump, frame)))),
    'platform cartwheel': digest(JUMPS.map(jump => Array.from({ length: CARTWHEEL_FRAME_COUNT }, (_, index) => platformCartwheelFrame(jump, index)))),
  };
};

it('keeps the shared rep and waiting keyframes and Platform\'s frames unchanged', () => {
  expect(pins()).toEqual(PINNED);
});

it('preserves Geezer’s full-detail palette and 64px poses through all three spatial lifts', () => {
  const look = rigPreset('exercise');
  const { machineFrame, weightStack, machinePad, ...shared } = unifiedRamps(LOOK);
  const original = buildRamps(LOOK);
  expect([machineFrame, weightStack, machinePad]).toEqual([original.bar, original.plate, original.bench]);
  expect(digest(shared)).toBe('5a6f4c4c642c1d08');
  const samples = SPATIAL_LIFTS.map(lift => {
    const rep = unifiedRep(lift);
    return digest([0, 0.25, 0.5, 0.75].map(t => unifiedFrame(lift, rep[Math.floor(rep.length * t)], LOOK, look, true)));
  });
  expect(samples).toEqual(['f3ea1edbad7db085', '9467a21fc4a66e4f', 'f3a482dffb5f03c2']);
});

const PINNED = {
  'side-plank/waiting': '16dac72c753baed3',
  'side-plank/rep': '302b3b0a78a27e69',
  'plank/waiting': '5219701b07cfb642',
  'plank/rep': '59bd9a01e4de30c3',
  'lying-face-pull/waiting': '4b64820f86238b1c',
  'lying-face-pull/rep': 'e797e8f3998d30e4',
  'lu-raise/waiting': '7950e98683b17f2e',
  'lu-raise/rep': '1d3b50d4b68bc31f',
  'landmine-press/waiting': '21189533ec57edef',
  'landmine-press/rep': 'a0f7b71fa4784137',
  'kettlebell-swing/waiting': '3ac4f734022ac07b',
  'kettlebell-swing/rep': 'c644479ada59810d',
  'incline-dumbbell-bench-press/waiting': '31cb6957210444f3',
  'incline-dumbbell-bench-press/rep': '8fad4e44ad5e97dc',
  'dumbbell-biceps-curl/waiting': 'fc413e5e35a6147f',
  'dumbbell-biceps-curl/rep': '4de2961a9494b508',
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
  'platform cartwheel': 'f556157c691078cf',
  'platform jumps': 'f022ac57c9e3f6ed',
  'platform rep frames': 'dee631a0e499ed82',
  'platform round': 'fc72a5fd5bac5653',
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
