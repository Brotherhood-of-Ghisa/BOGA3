import { createHash } from 'crypto';

import { angledEquipment, hangingRack } from '@/src/sprites/angled-equipment';
import { defaultAngle, SPRITE_ANIMATIONS } from '@/src/sprites/animations';
import { DEFAULT_SPRITE_CHARACTER, rigPreset, SPRITE_RESOLUTIONS } from '@/src/sprites/character';
import { cardClipId } from '@/src/sprites/clips';
import type { Equipment } from '@/src/sprites/raster-equipment';
import { equipmentOf } from '@/src/sprites/raster-held';
import { farPoint, type Point } from '@/src/sprites/rig';
import { clipSegment } from '@/src/sprites/routine';
import { unifiedFrame } from '@/src/sprites/unified-art';
import { unifiedRep, unifiedRoutine } from '@/src/sprites/unified-motion';
import { solveSkeleton } from '@/src/sprites/unified-skeleton';

const character = DEFAULT_SPRITE_CHARACTER;
const presets = [rigPreset('boga'), rigPreset('exercise')];
const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 16);

it('preserves every 0° rep frame on the two original grids', () => {
  const profiles = presets.map(preset => digest(SPRITE_ANIMATIONS.map(lift =>
    digest(unifiedRep(lift).map(key => unifiedFrame(lift, key, character, { ...preset, angle: 0 }))))));
  expect(profiles).toEqual(['5415c758bb2d5038', '80dd03257178e6e1']);
});

it.each(SPRITE_ANIMATIONS)('turns the near side of %s to screen left and honours the default camera', lift => {
  const rep = unifiedRep(lift);
  for (const preset of presets) {
    const explicit = { ...preset, angle: defaultAngle(lift, preset.view) };
    for (const key of [rep[0], rep[Math.floor(rep.length / 2)]]) {
      expect(unifiedFrame(lift, key, character, preset)).toEqual(unifiedFrame(lift, key, character, explicit));
      for (let angle = 1; angle <= 90; angle++) {
        const body = solveSkeleton(lift, key, { ...preset, angle });
        if (body.shoulder >= 0 || body.pelvis >= 0) throw new Error(`Reversed at ${angle}°`);
      }
    }
    expect(rep.every(key => {
      const { pose } = solveSkeleton(lift, key, { ...preset, angle: 90 });
      return pose.hand[0] < farPoint(pose, 'hand')[0] && pose.ankle[0] < farPoint(pose, 'ankle')[0];
    })).toBe(true);
  }
});

it('turns smoothly into the default Lu raise exactly as it does for a saved front view', () => {
  const lift = 'lu-raise';
  const from = clipSegment('asleep', 1, lift).keyframes[0];
  const rep = { ...clipSegment(cardClipId(lift, 'rep')), keyframes: unifiedRep(lift) };
  for (const preset of presets) {
    const frames = (look: typeof preset) => {
      const plan = unifiedRoutine(lift, look, from, [rep], true);
      return plan.frames.slice(0, plan.starts[0]).map(key => solveSkeleton(lift, key, look).turn);
    };
    const turns = frames(preset);
    expect(turns.some(angle => angle > 0 && angle < 90)).toBe(true);
    expect(turns).toEqual(frames({ ...preset, angle: 90 }));
  }
});

function onRail(hand: Point, gear: Equipment) {
  const bar = gear.parts.find(p => p.name === 'dip-bar' || p.name === 'pullup-bar')?.shapes[0];
  if (bar?.kind !== 'capsule') throw new Error('Missing horizontal rail');
  return Math.abs(hand[1] - bar.from[1]) < 0.001 && hand[0] >= bar.from[0] - 0.001 && hand[0] <= bar.to[0] + 0.001;
}

it.each(['parallel-dips', 'pullup', 'weighted-pullup'] as const)('keeps both %s grips on their own support through the turn', lift => {
  const rep = unifiedRep(lift);
  for (const preset of presets) {
    for (const key of [rep[0], rep[Math.floor(rep.length / 2)]]) {
      for (let angle = 1; angle <= 90; angle++) {
        const { pose, camera } = solveSkeleton(lift, key, { ...preset, angle });
        const gear = camera
          ? angledEquipment(camera, pose, key.fx, equipmentOf(pose, key.fx), 1)
          : { scene: hangingRack(angle, false), between: null };
        const far = farPoint(pose, 'hand');
        if (pose.hand[0] >= far[0] || !onRail(far, gear.scene) || !onRail(pose.hand, gear.between ?? gear.scene)) {
          throw new Error(`Grip detached or crossed at ${angle}°`);
        }
      }
    }
  }
});

it.each(['pullup', 'weighted-pullup'] as const)('draws the %s bar over the face, beneath the fingers, only while visible', lift => {
  for (const preset of presets) {
    for (const resolution of SPRITE_RESOLUTIONS) {
      const look = { ...preset, angle: 90, resolution };
      const key = unifiedRep(lift).find(frame => Math.abs(solveSkeleton(lift, frame, look).pose.head[1] - 6) < 0.6)!;
      const { pose } = solveSkeleton(lift, key, look);
      const scale = resolution / 32;
      const material = (x: number, frame = key) => {
        const col = Math.round(x * scale);
        return unifiedFrame(lift, frame, character, look).pixels.find(run =>
          run.y === 6 * scale && run.x <= col && col < run.x + run.w)?.m;
      };
      expect(material(pose.head[0])).toBe('bar');
      expect(material(pose.hand[0])).toBe('skin');
      expect(material(farPoint(pose, 'hand')[0])).toBe('skin');
      expect(material(pose.head[0], { ...key, fx: { ...key.fx, sink: 32 } })).not.toBe('bar');
    }
  }
});

it('keeps the squat bar behind the shoulders and the swing centred on the hands', () => {
  for (const preset of presets) {
    const look = { ...preset, angle: 90 };
    const key = unifiedRep('squat')[0];
    const { bar } = solveSkeleton('squat', key, look);
    const { pixels } = unifiedFrame('squat', key, character, look);
    const scale = preset.build === 'boga' ? 1 : 2;
    const col = Math.round(bar!.centre[0] * scale);
    const row = Math.round(bar!.centre[1] * scale);
    expect(pixels.find(p => p.y === row && p.x <= col && col < p.x + p.w)?.m).toBe('top');
    for (const frame of unifiedRep('kettlebell-swing')) {
      const { pose, bell } = solveSkeleton('kettlebell-swing', frame, look);
      expect(bell!.centre[0]).toBeCloseTo((pose.hand[0] + farPoint(pose, 'hand')[0]) / 2);
    }
  }
});
