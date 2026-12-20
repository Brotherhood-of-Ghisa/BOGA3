import { readdirSync } from 'node:fs';
import { join } from 'node:path';

import { resolveAnimation, SPRITE_ANIMATIONS, SPRITE_ANIMATION_LABELS, type SpriteAnimation } from '@/src/sprites/animations';
import { DEFAULT_SPRITE_CHARACTER as character, activeRig, resizePart, rigPreset, SPRITE_RESOLUTIONS } from '@/src/sprites/character';
import { cardClipId, clipById } from '@/src/sprites/clips';
import { LANDMINE_PIVOT } from '@/src/sprites/clips-free';
import { farPoint, MAX_STEP_PX, poseStep } from '@/src/sprites/rig';
import { clipSegment } from '@/src/sprites/routine';
import { unifiedFrame } from '@/src/sprites/unified-art';
import { unifiedRep, unifiedRoutine } from '@/src/sprites/unified-motion';
import { solveSkeleton } from '@/src/sprites/unified-skeleton';

const aliases: Record<string, SpriteAnimation> = {
  'barbell-back-squat': 'squat', 'barbell-deadlift': 'deadlift', 'pull-up': 'pullup',
  'dumbbell-bench-press-exercise-sprites': 'dumbbell-bench-press',
  'dumbbell-preacher-curl-exercise-sprites': 'dumbbell-preacher-curl',
  'smith-incline-bench-press-60-exercise-sprites': 'smith-incline-bench-press-60',
  'triceps-pushdown-v-bar-exercise-sprites': 'triceps-pushdown-v-bar',
  'preacher-curl-exercise-sprites': 'preacher-curl',
  'seated-leg-curl-machine-exercise-sprites': 'seated-leg-curl-machine',
  'seated-leg-extension-machine-exercise-sprites': 'seated-leg-extension-machine',
  'dumbbell-arnold-press-exercise-sprites': 'dumbbell-arnold-press',
};

it('resolves all 35 previous assignments to 24 distinct choices, leaving unknown assignments alone', () => {
  const saved = [...SPRITE_ANIMATIONS, ...Object.keys(aliases)];
  expect(new Set(saved).size).toBe(35);
  expect(new Set(Object.values(SPRITE_ANIMATION_LABELS)).size).toBe(24);
  for (const id of saved) expect(resolveAnimation(id)).toBe(aliases[id] ?? id);
  for (const unknown of ['squat-exercise-sprites', 'constructor', '__proto__', 1, null]) expect(resolveAnimation(unknown)).toBeNull();
  expect(activeRig(character)).toEqual(rigPreset('boga'));
});

it('ships no compiled animations or reaction artwork', () => {
  const assets = readdirSync(join(__dirname, '../src/sprites')).filter(file => /\.(json|png|gif|svg)$/.test(file));
  expect(assets).toEqual([]);
});

it.each(SPRITE_ANIMATIONS)('%s generates both presets, resizes and leaves the lift for the same routine', lift => {
  const rep = unifiedRep(lift);
  const peak = rep[Math.floor(rep.length / 2)];
  const start = clipById(cardClipId(lift, 'rep')).keyframes[0];
  expect(poseStep(start.pose, rep[0].pose)).toBeLessThan(0.01);
  expect(poseStep(rep[0].pose, rep.at(-1)!.pose)).toBeLessThan(0.01);
  const classic = rigPreset('boga');
  const geezer = rigPreset('exercise');
  const custom = resizePart(resizePart(geezer, 'head', 125), 'legWidth', 145);
  const painted = [classic, geezer, custom].map(look => unifiedFrame(lift, peak, character, look));
  expect(painted.map(frame => frame.grid ?? 32)).toEqual([32, 64, 64]);
  expect(painted.every(frame => frame.pixels.some(run => run.m === 'skin'))).toBe(true);
  expect(painted[0].pixels).not.toEqual(painted[1].pixels);
  expect(painted[1].pixels).not.toEqual(painted[2].pixels);
  const rest = clipSegment('asleep', 1, lift);
  const routine = unifiedRoutine(lift, custom, peak, [rest], false);
  expect(routine.frames.at(-1)!.fx.zzz).toBe(true);
  for (const key of rep) {
    const pose = solveSkeleton(lift, key, custom).pose;
    expect(Number.isFinite(poseStep(start.pose, pose))).toBe(true);
  }
});

it.each(SPRITE_RESOLUTIONS)('keeps the inclined backrest behind Bogus at %ipx', resolution => {
  const lift = 'incline-dumbbell-bench-press';
  const look = { ...rigPreset('boga'), resolution };
  const frame = unifiedFrame(lift, unifiedRep(lift)[0], character, look);
  // The lower edge of the tilted pad is visible here, beyond the upright seat.
  const scale = resolution / 32;
  expect(frame.pixels.some(run => run.m === 'bench' && run.l !== 3 && run.y === 20 * scale &&
    run.x <= 10 * scale && run.x + run.w > 10 * scale)).toBe(true);
});

it.each([85, 115])('keeps the squat bar on the shoulders at %i%% lengths, including hands-free reactions', length => {
  const look = { ...rigPreset('boga'), proportions: { torsoLength: length, armLength: length, legLength: length } };
  const frames = [...unifiedRep('squat'), ...clipById('squat/above').keyframes];
  for (const frame of frames) {
    const source = solveSkeleton('squat', frame, rigPreset('boga')).pose;
    const moved = solveSkeleton('squat', frame, look).pose;
    for (const axis of [0, 1]) {
      expect(moved.plate![axis] - moved.neck[axis]).toBeCloseTo(source.plate![axis] - source.neck[axis]);
    }
  }
});

const limits = [85, 115];
const builds = (['boga', 'exercise'] as const).flatMap(build => limits.flatMap(torsoLength =>
  limits.flatMap(armLength => limits.map(legLength => ({
    ...rigPreset(build), proportions: { torsoLength, armLength, legLength },
  })))));

it.each(SPRITE_ANIMATIONS)('%s releases and returns to the grip without jumps at opposite limb limits', lift => {
  const rep = unifiedRep(lift);
  const rest = clipSegment('asleep', 1, lift);
  const exercise = { ...clipSegment(cardClipId(lift, 'rep')), keyframes: rep };
  const interrupt = rep[Math.floor(rep.length * 0.45)];
  for (const look of builds) {
    for (const from of [rep[0], interrupt, rest.keyframes[0]]) {
      const entering = from === rest.keyframes[0];
      const plan = unifiedRoutine(lift, look, from, [entering ? exercise : rest], entering);
      const bridge = [from, ...plan.frames.slice(0, plan.starts.at(-1)! + 1)];
      const poses = bridge.map(frame => solveSkeleton(lift, frame, look).pose);
      const steps = poses.slice(1).map((pose, i) => poseStep(poses[i], pose));
      expect(Math.max(...steps)).toBeLessThanOrEqual(MAX_STEP_PX + 1e-6);
    }
  }
});

it('swings a rigid landmine bar forward and up about its floor pivot at every interpolated sample', () => {
  const lift = 'landmine-press';
  for (const look of builds) {
    const hands = unifiedRep(lift).map(frame => solveSkeleton(lift, frame, look).pose.hand);
    const [px, py] = LANDMINE_PIVOT;
    const radii = hands.map(([x, y]) => Math.hypot(px - x, py - y));
    expect(Math.max(...radii) - Math.min(...radii)).toBeLessThan(1e-6);
    const peak = hands[Math.floor(hands.length / 2)];
    expect(peak[0]).toBeGreaterThan(hands[0][0] + 4);
    expect(peak[0]).toBeLessThan(px);
    expect(peak[1]).toBeLessThan(hands[0][1]);
  }
});

it.each(['plank', 'side-plank'] as const)('%s keeps the supporting forearm planted throughout the hold', lift => {
  for (const look of builds) {
    for (const frame of unifiedRep(lift)) {
      const { pose } = solveSkeleton(lift, frame, look);
      for (const joint of ['elb', 'hand'] as const) {
        const point = lift === 'plank' ? pose[joint] : farPoint(pose, joint);
        expect(point[1]).toBeCloseTo(28);
      }
    }
  }
});

it('leaves the landmine at release instead of stretching it to follow a free hand into sleep', () => {
  const lift = 'landmine-press';
  const look = rigPreset('exercise');
  const start = unifiedRep(lift)[20];
  const exit = unifiedRoutine(lift, look, start, [clipSegment('asleep', 1, lift)], false);
  const released = exit.frames.find(key => key.fx.prop === 'landmine' && (key.pose.support ?? 0) < 0.5)!;
  const bare = { ...released, fx: { ...released.fx, prop: undefined } };
  expect(unifiedFrame(lift, released, character, look)).toEqual(unifiedFrame(lift, bare, character, look));
});
