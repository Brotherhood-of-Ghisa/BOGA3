import { act, render, screen } from '@testing-library/react-native';
import * as Reanimated from 'react-native-reanimated';
import { Path } from 'react-native-svg';

import { BoGaRoutinePlayer, RoutineFrame, type BoGaCue, type BoGaRest } from '@/components/sprites/boga-routine-player';
import { SpriteView } from '@/components/sprites/sprite-view';
import { UnifiedArtwork } from '@/components/sprites/unified-artwork';
import { angledEquipment } from '@/src/sprites/angled-equipment';
import { defaultAngle, readAssignment, SPRITE_ANIMATIONS, writeAssignment } from '@/src/sprites/animations';
import {
  DEFAULT_SPRITE_CHARACTER, DEFAULT_UNIFIED_LOOK, PROPORTIONS, PROPORTION_RANGES, activeRig,
  isSpriteCharacter, resizePart, rigPreset, rigResolution, SPRITE_RESOLUTIONS, type UnifiedLook,
} from '@/src/sprites/character';
import { cardClipId, clipById } from '@/src/sprites/clips';
import { CARTWHEEL_START, CARTWHEEL_TURN, platformCartwheelFrame } from '@/src/sprites/platform-cartwheel';
import { equipmentOf } from '@/src/sprites/raster-held';
import { MAX_STEP_PX, poseStep, type Keyframe } from '@/src/sprites/rig';
import { clipSegment } from '@/src/sprites/routine';
import { unifiedFrame, unifiedRamps } from '@/src/sprites/unified-art';
import { UNIFIED_FPS, SPATIAL_LIFTS, unifiedRep, unifiedRoutine, type SpatialLift } from '@/src/sprites/unified-motion';
import { solveSkeleton } from '@/src/sprites/unified-skeleton';
import { frameRects } from '../scripts/sprites/gallery/paint';

const classic = DEFAULT_UNIFIED_LOOK;
const exercise = rigPreset('exercise');
const character = { ...DEFAULT_SPRITE_CHARACTER, unified: exercise };
const looks: UnifiedLook[] = [classic, exercise, { ...classic, view: 'auto' }, { ...exercise, view: 'side' }];
const scaled = (base: UnifiedLook, bound: 'min' | 'max') =>
  PROPORTIONS.reduce((look, key) => resizePart(look, key, PROPORTION_RANGES[key][bound]), base);
const sizes = looks.flatMap(look => [look, scaled(look, 'min'), scaled(look, 'max')]);

it('round-trips explicit exercise views, preserves legacy IDs and ignores malformed assignments', () => {
  expect(readAssignment('barbell-deadlift')).toEqual({ lift: 'deadlift' });
  expect(readAssignment('pull-up@0')).toEqual({ lift: 'pullup', angle: 0 });
  for (const invalid of [undefined, null, 'future@30', 'squat@91', 'squat@-1', 'squat@0.5', 'squat@', 'squat@05', 'squat@7@2']) {
    expect(readAssignment(invalid)).toBeNull();
  }
  for (const angle of [-1, 91, 0.5, NaN]) expect(() => writeAssignment('bench', angle)).toThrow(RangeError);
  expect(defaultAngle('deadlift', 'auto')).toBe(30);
  expect(defaultAngle('pullup', 'auto')).toBe(90);
  expect(defaultAngle('pullup', 'side')).toBe(0);
  expect(defaultAngle('lu-raise', 'side')).toBe(90);
});

it.each(SPRITE_ANIMATIONS)('renders independent side, intermediate and front views for %s on both presets', lift => {
  const rep = unifiedRep(lift);
  const keys = [rep[0], rep[Math.floor(rep.length / 2)]];
  for (const preset of [classic, exercise]) {
    const views = [0, 37, 90].map(angle => {
      expect(readAssignment(writeAssignment(lift, angle))).toEqual({ lift, angle });
      const look = { ...preset, angle };
      return keys.map(key => {
        const body = solveSkeleton(lift, key, look);
        expect(body.turn).toBeCloseTo(angle);
        const pixels = unifiedFrame(lift, key, character, look).pixels;
        expect(pixels.length).toBeGreaterThan(30);
        return JSON.stringify(pixels);
      }).join('/');
    });
    expect(new Set(views).size).toBe(3);
  }
});

it.each(SPRITE_ANIMATIONS)('turns into and out of a %s rep without a jump when the prop changes', lift => {
  const rep = unifiedRep(lift);
  const asleep = clipSegment('asleep', 1, lift);
  const movement = { ...clipSegment(cardClipId(lift, 'rep')), keyframes: rep };
  for (const look of [{ ...classic, angle: 45 }, { ...exercise, angle: 90 }, { ...scaled(classic, 'max'), angle: 90 }]) {
    const check = (from: Keyframe, target: typeof asleep) => {
      const plan = unifiedRoutine(lift, look, from, [target], target === movement);
      const frames = [from, ...plan.frames.slice(0, plan.starts[0] + 1)];
      const poses = frames.map(frame => solveSkeleton(lift, frame, look).pose);
      const steps = poses.slice(1).map((pose, i) => poseStep(poses[i], pose));
      expect(Math.max(...steps)).toBeLessThanOrEqual(MAX_STEP_PX + 1e-6);
    };
    check(rep[Math.floor(rep.length * 0.45)], asleep);
    check(asleep.keyframes[0], movement);
  }
});

it('keeps the parked bench bar on the rack throughout an exit and lowers the entire bar with the rack', () => {
  const look = { ...exercise, angle: 90 };
  const rest = clipSegment('asleep', 1, 'bench');
  const start = clipById('bench/waiting').keyframes[0];
  const exit = unifiedRoutine('bench', look, start, [rest], false);
  const parked = rest.keyframes[0];
  const bar = solveSkeleton('bench', parked, look).bar!;
  expect(bar.centre[0]).toBeCloseTo(15.5);
  expect(bar.centre[1]).toBeGreaterThan(bar.radius);
  for (const frame of exit.frames.filter(f => f.off && f.pose.plate?.[0] === parked.pose.plate?.[0])) {
    expect(solveSkeleton('bench', frame, look).bar).toEqual(bar);
  }
  const top = (sink: number, right: boolean) => {
    const key = { ...parked, fx: { ...parked.fx, sink } };
    const pixels = unifiedFrame('bench', key, character, look).pixels;
    return Math.min(...pixels.filter(p => p.m === 'plate' && (p.x > 32) === right).map(p => p.y));
  };
  for (const right of [false, true]) {
    expect(top(0, right)).toBeLessThan(8);
    expect(top(3, right)).toBe(top(0, right) + 6);
    expect(top(32, right)).toBeGreaterThan(16);
  }
});

it.each(['landmine-press', 'dumbbell-preacher-curl'] as const)('reveals a resting arm on a front-facing %s', lift => {
  const { pose } = solveSkeleton(lift, unifiedRep(lift)[0], { ...classic, angle: 90 });
  expect(pose.far?.elb?.[0]).toBeGreaterThan(pose.hip[0]);
  expect(pose.far?.hand?.[0]).toBeGreaterThan(pose.hip[0]);
  expect(pose.hand[0]).toBeLessThan(pose.hip[0]);
});

it('turns between a front squat and an identical standing pose and preserves the clip indices', () => {
  const look = { ...classic, angle: 90 };
  const rep = { ...clipSegment('squat/rep'), keyframes: unifiedRep('squat') };
  const idle = clipSegment('standing', 1, 'squat');
  for (const [from, to] of [[rep, idle], [idle, rep]]) {
    const last = from.keyframes.at(-1)!;
    const plan = unifiedRoutine('squat', look, last, [to], to === rep);
    const start = plan.starts[0];
    expect(start).toBeGreaterThan(0);
    expect(plan.frames[start]).toBe(to.keyframes[0]);
    expect(plan.loopFrom).toBe(to.loop ? start : null);
    expect(plan.still).toBe(start + to.still);
    const poses = [last, ...plan.frames.slice(0, start + 1)].map(key => solveSkeleton('squat', key, look).pose);
    expect(Math.max(...poses.slice(1).map((pose, i) => poseStep(poses[i], pose)))).toBeLessThanOrEqual(MAX_STEP_PX);
  }
});

it.each(SPRITE_RESOLUTIONS)('plants both palms without clipping the inverted head on a %ipx grid', resolution => {
  const jump = { from: { x: 40, y: 120 }, to: { x: 210, y: 200 }, variant: 0 };
  const { pose } = platformCartwheelFrame(jump, CARTWHEEL_START + CARTWHEEL_TURN / 2);
  const key = { pose, fx: { tick: 0, cartwheel: true } };
  for (const base of [classic, exercise]) {
    for (const variant of [base, scaled(base, 'min'), scaled(base, 'max')]) {
      const look = { ...variant, resolution };
      const body = solveSkeleton(null, key, look);
      expect(body.pose.hand).toEqual(pose.hand);
      expect(body.pose.far?.hand).toEqual(pose.far?.hand);
      const { pixels } = unifiedFrame(null, key, character, look);
      const hands = pixels.filter(p => p.y === 30 * resolution / 32 - 1 && p.m === 'skin');
      expect(hands.some(p => p.x < resolution / 2)).toBe(true);
      expect(hands.some(p => p.x > resolution / 2)).toBe(true);
      expect(pixels.some(p => p.m === 'hair' && p.y > body.pose.head[1] * resolution / 32)).toBe(true);
    }
  }
});

// [[sprites.character]] Read existing profiles without a renderer switch.
it('accepts existing profiles and strictly validates the optional settings', () => {
  expect(isSpriteCharacter(DEFAULT_SPRITE_CHARACTER)).toBe(true);
  expect(classic).toEqual({ build: 'boga', view: 'side' });
  expect(exercise).toEqual({ build: 'exercise', view: 'auto' });
  for (const unified of sizes) expect(isSpriteCharacter({ ...character, unified })).toBe(true);
  expect(activeRig({ ...character, unified: { ...classic, disabled: true } })).toEqual(classic);
  for (const unified of [null, {}, { ...classic, view: 'back' }, { ...classic, build: 'other' }, { ...exercise, extra: true },
    { ...classic, disabled: 'no' }]) {
    expect(isSpriteCharacter({ ...character, unified })).toBe(false);
  }
  for (const proportions of [null, [], 'small', { eyes: 100 }, { head: 82 }, { armLength: NaN }, { legWidth: 150 },
    { armWidth: 76 }, { torsoLength: '105' }, { legLength: 70 }]) {
    expect(isSpriteCharacter({ ...character, unified: { ...classic, proportions } })).toBe(false);
  }
  const custom = resizePart(resizePart(classic, 'head', 120), 'legLength', 90);
  const back = resizePart(custom, 'legLength', 100);
  expect(back.proportions).toEqual({ head: 120 });
  expect(resizePart(back, 'head', 100)).toEqual(classic);
  expect(custom.proportions).toEqual({ head: 120, legLength: 90 });
});

it('uses preset resolutions for earlier profiles and validates stored overrides', () => {
  expect(rigResolution(classic)).toBe(32);
  expect(rigResolution(exercise)).toBe(64);
  for (const resolution of SPRITE_RESOLUTIONS) {
    const saved = { ...character, unified: { ...exercise, resolution, disabled: true as const } };
    expect(isSpriteCharacter(saved)).toBe(true);
    expect(rigResolution(activeRig(saved))).toBe(resolution);
  }
  for (const resolution of [null, 0, 1.5, 40, 96, '48', NaN]) {
    expect(isSpriteCharacter({ ...character, unified: { ...classic, resolution } })).toBe(false);
  }
});

it('keeps a visible eye separate from the outline on Geezer’s 32px face', () => {
  const look = { ...exercise, resolution: 32 as const };
  const key = unifiedRep('deadlift')[11];
  const [x, y] = solveSkeleton('deadlift', key, look).pose.head.map(Math.round);
  const face = unifiedFrame('deadlift', key, character, look).pixels.filter(run => run.y === y);
  const at = (px: number) => face.find(run => run.x <= px && run.x + run.w > px)?.m;
  expect([at(x - 1), at(x), at(x + 1)]).toEqual(['skin', 'plate', 'skin']);
});

it.each([[32, 1, 1], [48, 2, 1], [64, 3, 2]] as const)(
  'shows two distinct eyes when Bogus faces forward at %ipx', (resolution, offset, row) => {
    const look = { ...classic, view: 'auto' as const, resolution };
    const key = unifiedRep('pullup')[0];
    const [x, y] = solveSkeleton('pullup', key, look).pose.head.map(value => Math.round(value * resolution / 32));
    const face = unifiedFrame('pullup', key, character, look).pixels.filter(run => run.y === y + row);
    const at = (px: number) => face.find(run => run.x <= px && run.x + run.w > px)?.m;
    expect([at(x - offset), at(x), at(x + offset)]).toEqual(['plate', 'skin', 'plate']);
  });

it.each([32, 48] as const)('uses a single steel hub for overlapping deadlift plates at %ipx', resolution => {
  const key = unifiedRep('deadlift')[0];
  const look = { ...classic, resolution };
  const { centre } = solveSkeleton('deadlift', key, look).bar!;
  const [x, y] = centre.map(value => Math.round(value * resolution / 32));
  const { pixels } = unifiedFrame('deadlift', key, character, look);
  const hubs = pixels.filter(run => run.m === 'bar' && run.l === 0 && run.y === y);
  expect(hubs).toHaveLength(1);
  expect(hubs[0].x).toBe(x);
  expect(pixels.some(run => run.m === 'gold' || run.m === 'bench')).toBe(false);
});

describe.each(SPATIAL_LIFTS)('%s', lift => {
  const rep = unifiedRep(lift);
  const clip = cardClipId(lift, 'rep');
  const project = (look: UnifiedLook) => (frame: Keyframe) => solveSkeleton(lift, frame, look).pose;

  it('loops through both authored anchors with smooth, finite steps in either view', () => {
    const original = clipById(clip).keyframes;
    expect(rep[0].pose).toEqual(original[0].pose);
    expect(rep.at(-1)?.pose).toEqual(rep[0].pose);
    expect(rep.length).toBeGreaterThan(2 * original.length);
    for (const look of sizes) {
      const poses = rep.map(project(look));
      const steps = poses.slice(1).map((pose, i) => poseStep(poses[i], pose));
      expect(Math.max(...steps)).toBeLessThan(MAX_STEP_PX);
      expect(steps.filter(step => step > 0).length).toBeGreaterThan(30);
    }
  });

  it('keeps projected joints within the bridge limit when interrupted, leaving and returning', () => {
    const asleep = clipSegment('asleep', 1, lift);
    const start = rep[Math.floor(rep.length * 0.45)];
    for (const look of sizes) {
      const exit = unifiedRoutine(lift, look, start, [asleep], false);
      const entry = unifiedRoutine(lift, look, asleep.keyframes[0], [{ ...clipSegment(clip), keyframes: rep }], true);
      const steps = [exit, entry].flatMap((plan, i) => {
        const poses = [i ? asleep.keyframes[0] : start, ...plan.frames.slice(0, plan.starts.at(-1)! + 1)].map(project(look));
        return poses.slice(1).map((pose, j) => poseStep(poses[j], pose));
      });
      expect(Math.max(...steps)).toBeLessThanOrEqual(MAX_STEP_PX + 1e-6);
      expect(exit.frames[exit.loopFrom!]).toBe(asleep.keyframes[0]);
      expect(entry.frames[entry.starts.at(-1)!]).toBe(rep[0]);
      if (lift !== 'deadlift') {
        expect(exit.frames.some(k => k.transit === 'exit')).toBe(true);
        expect(entry.frames.some(k => k.transit === 'entry')).toBe(true);
      }
    }
  });

  it('draws distinct silhouettes on one grid, caching the shape independently of clothing colour', () => {
    const frame = unifiedFrame(lift, rep[0], character, exercise);
    expect(frame.grid).toBe(64);
    expect(frame.pixels.some(run => run.m === 'floor')).toBe(false);
    expect(unifiedFrame(lift, rep[0], { ...character, top: '#ffffff' }, exercise)).toBe(frame);
    expect(unifiedFrame(lift, rep[0], character, classic).pixels).not.toEqual(frame.pixels);
    expect(unifiedFrame(lift, rep[0], { ...character, hairStyle: 'ponytail', accessory: 'cap' }, exercise).pixels).not.toEqual(frame.pixels);
    expect(unifiedFrame(lift, rep[0], character, exercise, true).pixels.some(run => run.m === 'floor')).toBe(true);
  });

  it('caches the same pose separately for all resolutions with its equipment intact', () => {
    const draw = (resolution: typeof SPRITE_RESOLUTIONS[number]) =>
      unifiedFrame(lift, rep[0], character, { ...exercise, resolution }, true);
    const frames = SPRITE_RESOLUTIONS.map(draw);
    expect(frames.map(frame => frame.grid ?? 32)).toEqual([32, 48, 64]);
    for (const [i, frame] of frames.entries()) {
      expect(draw(SPRITE_RESOLUTIONS[i])).toBe(frame);
      expect(frame.pixels.some(run => run.m === 'bar' || run.m === 'bench')).toBe(true);
      expect(frame.pixels.some(run => run.m === 'floor' && run.y === 30 * SPRITE_RESOLUTIONS[i] / 32)).toBe(true);
    }
  });

  it.each([classic, exercise])('adapts the shirt shading to the grid for $build', base => {
    const shades = SPRITE_RESOLUTIONS.map(resolution => {
      const frame = unifiedFrame(lift, rep[11], character, { ...base, resolution });
      const shirt = frame.pixels.filter(run => run.m === 'top' && run.l !== 3);
      return [...new Set(shirt.map(run => run.l))].sort();
    });
    expect(shades).toEqual([[1], [1, 2], [0, 1, 2]]);
  });

  it('renders each individual adjustment and includes all seven controls in the frame cache', () => {
    for (const base of [classic, exercise]) {
      const renderPart = (look: UnifiedLook) => unifiedFrame(lift, rep[22], character, look);
      const normal = renderPart(base);
      for (const part of PROPORTIONS) {
        const large = resizePart(base, part, PROPORTION_RANGES[part].max);
        const small = resizePart(base, part, PROPORTION_RANGES[part].min);
        expect(renderPart(large).pixels).not.toEqual(renderPart(small).pixels);
        expect(renderPart(large)).toBe(renderPart({ ...large, proportions: { ...large.proportions } }));
        expect(renderPart(resizePart(large, part, 100))).toEqual(normal);
      }
    }
  });
});

it.each(['seated-leg-extension-machine', 'seated-leg-curl-machine'] as const)(
  'parks the angled %s at the unloaded position for both leg length limits', lift => {
    const rep = unifiedRep(lift);
    for (const legLength of [85, 115]) {
      const look = { ...resizePart(exercise, 'legLength', legLength), angle: 45 };
      const gear = (frame: Keyframe, parked: boolean) => {
        const fx = { ...frame.fx, parked };
        const { camera, pose } = solveSkeleton(lift, { ...frame, fx }, look);
        const parts = angledEquipment(camera!, pose, fx, equipmentOf(pose, fx), legLength / 100);
        const plate = parts.scene.parts.find(p => p.name === 'stack-plate')!.shapes[0];
        const layer = lift === 'seated-leg-curl-machine' ? parts.scene : parts.held[0];
        const roller = layer.parts.find(p => p.name === 'roller')!.shapes[0];
        if (plate.kind !== 'capsule' || roller.kind !== 'capsule') throw new Error('Missing stack or roller');
        return { stack: plate.from[1], pad: roller.from };
      };
      const down = gear(rep[0], false);
      const peak = rep[Math.floor(rep.length / 2)];
      const parked = gear(peak, true);
      expect(down.stack).toBeCloseTo(21);
      expect(gear(peak, false).stack).toBeLessThan(down.stack);
      expect(parked.stack).toBeCloseTo(down.stack);
      expect(parked.pad[0]).toBeCloseTo(down.pad[0], 1);
      expect(parked.pad[1]).toBeCloseTo(down.pad[1], 1);
    }
  },
);

describe('the original BoGa extension machine', () => {
  const lift = 'seated-leg-extension-machine';
  const rep = unifiedRep(lift);
  const draw = (index: number, look = classic) => unifiedFrame(lift, rep[index], character, look);

  it('keeps the tall stack, upholstered seat and long base in the app and gallery for Bogus at 32px', () => {
    const frame = draw(0);
    const view = render(<UnifiedArtwork frame={frame} character={character} size={64} />);
    const fills = view.UNSAFE_getAllByType(Path).map(path => path.props.fill);
    const rects = frameRects(frame, unifiedRamps(character));
    for (const piece of [
      { x: 2, y: 13, w: 4, colour: '#979bbd' }, { x: 6, y: 13, w: 3, colour: '#6b2f3a' },
      { x: 3, y: 22, w: 4, colour: '#3e4350' }, { x: 7, y: 29, w: 19, colour: '#979bbd' },
    ]) {
      expect(fills).toContain(piece.colour);
      expect(rects).toContainEqual({ ...piece, alpha: 1 });
    }
    for (const base of [classic, exercise]) {
      for (const resolution of SPRITE_RESOLUTIONS) {
        const pixels = draw(0, { ...base, resolution }).pixels;
        expect(pixels.some(run => run.m === 'machineFrame')).toBe(base === classic && resolution === 32);
      }
    }
  });

  it('keeps the shoes, belt buckle and mirror colours when the machine sinks out of view', () => {
    const belted = { ...character, accessory: 'belt' as const };
    const pose = clipById('ready').keyframes[0].pose;
    const fx = { tick: 0, mirror: true };
    const standing = unifiedFrame(lift, { pose, off: 1, fx }, belted, classic);
    const hidden = unifiedFrame(lift, { pose, off: 1, fx: {
      ...fx, scene: 'leg-extension', parked: true, sink: 32,
    } }, belted, classic);
    expect(standing.pixels.some(run => run.m === 'plate' && run.l === 3)).toBe(true);
    expect(standing.pixels.some(run => run.m === 'bar' && run.l === 0 && run.x < 20)).toBe(true);
    const ramps = unifiedRamps(belted);
    expect(frameRects(hidden, ramps)).toEqual(frameRects(standing, ramps));
  });

  it.each([85, 90, 95, 100, 105, 110, 115])('lifts and parks the stack and ankle pad with %i%% legs', legLength => {
    const look = resizePart(classic, 'legLength', legLength);
    const start = draw(0, look);
    const peak = draw(28, look);
    const parked = unifiedFrame(lift, { ...rep[0], fx: { ...rep[0].fx, parked: true } }, character, look);
    const stack = (frame: typeof start) => frame.pixels.filter(run => run.m === 'weightStack' && run.l !== 3);
    // The shoe can shade the pad. Compare the occupied pixels across poses.
    const roller = (frame: typeof start) => frame.pixels.filter(run => run.m === 'machinePad' && run.x > 18 && run.l !== 3)
      .flatMap(run => Array.from({ length: run.w }, (_, i) => ({ x: run.x + i, y: run.y })));
    expect(stack(start).map(run => run.y)).toEqual([22, 23, 24, 25, 26, 27]);
    expect(stack(peak)[0].y).toBe(17);
    expect(roller(peak)[0].x).toBeGreaterThan(roller(start)[0].x);
    expect(stack(parked)).toEqual(stack(start));
    expect(roller(parked)).toEqual(roller(start));
  });
});

it('plants the feet, locks both grips and swings the roller around a fixed knee', () => {
  for (const look of sizes) {
    const bodies = (lift: SpatialLift) => unifiedRep(lift).map(frame => solveSkeleton(lift, frame, look));
    const pulls = bodies('pullup');
    const lifts = bodies('deadlift');
    expect(pulls[0].turn).toBe(look.view === 'side' ? 0 : 90);
    expect(lifts[0].turn).toBe(look.view === 'side' ? 0 : 30);
    expect(pulls.every(({ pose }) => pose.hand[1] === 6 && pose.far?.hand?.[1] === 6)).toBe(true);
    expect(pulls.every(({ pose }) => pose.knee[1] <= 26.501 && pose.toe[1] < 27 && pose.far!.toe![1] < 27)).toBe(true);
    expect(lifts[0].bar!.centre[1] + lifts[0].bar!.radius).toBeCloseTo(29.5);
    for (const { pose, bar } of lifts) {
      expect(pose.ankle).toEqual(lifts[0].pose.ankle);
      expect(pose.hand[1]).toBeCloseTo(bar!.centre[1]);
      expect(pose.far!.hand![1]).toBeCloseTo(bar!.centre[1]);
    }
    for (const { pose: { knee, ankle } } of bodies('seated-leg-extension-machine')) {
      expect(knee).toEqual([19, 20]);
      const shin = Math.sqrt(50) * (look.proportions?.legLength ?? 100) / 100;
      expect(Math.hypot(ankle[0] - knee[0], ankle[1] - knee[1])).toBeCloseTo(shin);
    }
  }
});

describe('live playback', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.spyOn(Reanimated, 'useReducedMotion').mockReturnValue(false);
  });
  afterEach(() => { jest.useRealTimers(); jest.restoreAllMocks(); });

  const tick = (ms: number) => act(() => { jest.advanceTimersByTime(ms); });
  const shown = () => screen.UNSAFE_getByType(RoutineFrame).props;

  it('uses 24 fps for repeated reps and hands off once to the original reaction and cue callback', () => {
    const done = jest.fn();
    const cue: BoGaCue = { id: 10, reps: 2, reaction: 'deadlift/pr', hold: 3 };
    render(<BoGaRoutinePlayer character={character} cue={cue} lift="deadlift" rest="waiting" seed="a" size={64} onCueEnd={done} />);
    expect(UNIFIED_FPS).toBe(24);
    tick(500);
    expect(shown().keyframe).toBe(unifiedRep('deadlift')[12]);
    tick(1500);
    expect(shown().keyframe).toBe(unifiedRep('deadlift')[48 % unifiedRep('deadlift').length]);
    tick(2000);
    expect(shown().clip).toBe('deadlift/rep');
    tick(250);
    expect(shown()).toMatchObject({ clip: 'deadlift/pr' });
    expect(done).not.toHaveBeenCalled();
    tick(10000);
    expect(done).toHaveBeenCalledWith(10, false);
    tick(10000);
    expect(done).toHaveBeenCalledTimes(1);
  });

  it.each([false, true])('keeps the active rep clock when changing character from %s while paused', enabled => {
    const player = (on: boolean, paused: boolean, id: number) => <BoGaRoutinePlayer
      character={on ? character : DEFAULT_SPRITE_CHARACTER} cue={{ id, reps: 2, reaction: null }}
      clock={{ paused, step: 0, speed: 1 }} lift="pullup" rest="waiting" seed="a" size={64}
    />;
    const view = render(player(enabled, false, 1));
    tick(500);
    const frozen = shown().keyframe;
    view.rerender(player(!enabled, true, 1));
    tick(500);
    expect(shown().keyframe).toBe(frozen);
    view.rerender(player(!enabled, false, 1));
    tick(500);
    expect(shown().character).toEqual(enabled ? DEFAULT_SPRITE_CHARACTER : character);
    const expected = unifiedRep('pullup')[24];
    expect(shown().keyframe).toBe(expected);
    view.rerender(player(!enabled, false, 2));
    expect(shown().frame.grid ?? 32).toBe(enabled ? 32 : 64);
  });

  it('repaints the current rep at the new resolution without changing its clock or size', () => {
    const player = (resolution: 32 | 48 | 64) => <BoGaRoutinePlayer
      character={{ ...character, unified: { ...exercise, resolution } }} cue={{ id: 1, reps: 2, reaction: null }}
      lift="pullup" rest="waiting" seed="a" size={48} />;
    const view = render(player(32));
    tick(500);
    const pose = shown().keyframe;
    for (const size of SPRITE_RESOLUTIONS) {
      view.rerender(player(size));
      expect(shown().keyframe).toBe(pose);
      expect(shown().frame.grid ?? 32).toBe(size);
      expect(shown().size).toBe(48);
    }
    tick(500);
    expect(shown().keyframe).toBe(unifiedRep('pullup')[24]);
  });

  it('keeps the same character through idle, walking, sleep, waking and a new set', () => {
    const look = { ...scaled(classic, 'max'), resolution: 48 as const };
    const custom = { ...character, unified: look };
    const player = (rest: BoGaRest, cue?: BoGaCue) => <BoGaRoutinePlayer character={custom} cue={cue}
      lift="pullup" rest={rest} seed="a" size={64} walk={{ min: -60, max: 10 }} />;
    const check = () => expect(shown().frame).toBe(unifiedFrame('pullup', shown().keyframe, custom, look));
    const view = render(player('waiting'));
    check();
    for (let i = 0; i < 4; i++) tick(30000);
    for (let i = 0; i < 36 && !shown().keyframe.fx.sink; i++) tick(84);
    expect(shown().keyframe.fx.sink).toBeGreaterThan(0);
    check();
    tick(30000);
    expect(shown().keyframe.fx.scene).toBeUndefined();
    view.rerender(player('asleep'));
    tick(30000);
    expect(shown()).toMatchObject({ clip: 'asleep' });
    check();
    view.rerender(player('getting-up'));
    expect(shown().clip).toBe('long-idle/getting-up');
    check();
    view.rerender(player('waiting', { id: 2, reaction: null, reps: 1 }));
    expect(shown()).toMatchObject({ clip: 'pullup/rep', bridge: true });
    check();
  });

  it('honours legacy settings on every lift and updates the live preview on a settings change', () => {
    const view = render(<SpriteView character={DEFAULT_SPRITE_CHARACTER} clip="deadlift/rep" size={80} loop />);
    expect(view.UNSAFE_getByType(UnifiedArtwork).props.frame.grid ?? 32).toBe(32);
    view.rerender(<SpriteView character={{ ...character, unified: { ...exercise, disabled: true } }} clip="deadlift/rep" size={80} loop />);
    expect(view.UNSAFE_getByType(UnifiedArtwork).props.frame.grid).toBe(64);
    view.rerender(<SpriteView character={character} clip="squat/rep" size={80} loop />);
    expect(view.UNSAFE_getByType(UnifiedArtwork).props.frame.grid).toBe(64);
    view.rerender(<SpriteView character={character} clip="deadlift/rep" size={80} loop />);
    tick(500);
    const first = view.UNSAFE_getByType(UnifiedArtwork).props.frame;
    view.rerender(<SpriteView character={{ ...character, top: '#ff0022', unified: classic }} clip="deadlift/rep" size={80} loop />);
    expect(view.UNSAFE_getByType(UnifiedArtwork).props.frame).not.toBe(first);
    expect(view.UNSAFE_getAllByType(Path).some(p => p.props.fill === '#ff0022')).toBe(true);
  });

  it('honours Reduce Motion for a preview and still reports a finished set', () => {
    jest.spyOn(Reanimated, 'useReducedMotion').mockReturnValue(true);
    const done = jest.fn();
    const view = render(<SpriteView character={character} clip="pullup/rep" size={80} loop />);
    const first = view.UNSAFE_getByType(UnifiedArtwork).props.frame;
    tick(500);
    expect(view.UNSAFE_getByType(UnifiedArtwork).props.frame).toBe(first);
    view.rerender(<BoGaRoutinePlayer character={character} cue={{ id: 5, reps: 1, reaction: null }}
      lift="pullup" rest="waiting" seed="a" size={64} onCueEnd={done} />);
    expect(done).toHaveBeenCalledWith(5, true);
  });
});
