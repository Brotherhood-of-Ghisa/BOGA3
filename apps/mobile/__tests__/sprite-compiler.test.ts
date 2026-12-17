import assert from 'node:assert/strict';

import deadlift from '../scripts/sprites/clips/barbell-deadlift.ts';
import squat from '../scripts/sprites/clips/barbell-back-squat.ts';
import celebration from '../scripts/sprites/clips/celebration.ts';
import defeat from '../scripts/sprites/clips/defeat.ts';
import curl from '../scripts/sprites/clips/dumbbell-biceps-curl.ts';
import flatPress from '../scripts/sprites/clips/dumbbell-bench-press-exercise-sprites.ts';
import preacher from '../scripts/sprites/clips/dumbbell-preacher-curl-exercise-sprites.ts';
import press from '../scripts/sprites/clips/incline-dumbbell-bench-press.ts';
import jumping from '../scripts/sprites/clips/jumping.ts';
import landing from '../scripts/sprites/clips/landing.ts';
import landmine from '../scripts/sprites/clips/landmine-press.ts';
import luRaise from '../scripts/sprites/clips/lu-raise.ts';
import facePull from '../scripts/sprites/clips/lying-face-pull.ts';
import medal from '../scripts/sprites/clips/medal.ts';
import phone from '../scripts/sprites/clips/scrolling-phone.ts';
import plank from '../scripts/sprites/clips/plank.ts';
import pullUp from '../scripts/sprites/clips/pull-up.ts';
import sidePlank from '../scripts/sprites/clips/side-plank.ts';
import smithPress from '../scripts/sprites/clips/smith-incline-bench-press-60-exercise-sprites.ts';
import pushdown from '../scripts/sprites/clips/triceps-pushdown-v-bar-exercise-sprites.ts';
import waiting from '../scripts/sprites/clips/waiting-standing.ts';
import paletteFile from '../scripts/sprites/palette.json';
import { compileCatalog, compileClip, samplePose } from '../scripts/sprites/src/compiler.ts';
import { equipmentLayers } from '../scripts/sprites/src/exercise-lifts.ts';
import { compileFacePullPreview } from '../scripts/sprites/src/face-pull-preview.ts';
import { drawPose, resolvePose, shapeBounds, validateFrame } from '../scripts/sprites/src/geometry.ts';
import { parsePalette } from '../scripts/sprites/src/palette.ts';
import { toPixelSvg } from '../scripts/sprites/src/pixels.ts';
import { lintClip } from '../scripts/sprites/src/source.ts';
import { compileSquatPreview } from '../scripts/sprites/src/squat-preview.ts';

const palette = parsePalette(paletteFile);

const entries = [
  { file: 'clips/barbell-back-squat.ts', source: squat },
  { file: 'clips/dumbbell-biceps-curl.ts', source: curl },
  { file: 'clips/incline-dumbbell-bench-press.ts', source: press },
  { file: 'clips/lying-face-pull.ts', source: facePull },
];

test('compiles identical SVG and manifest regardless of source discovery order', () => {
  const catalog = compileCatalog(entries, palette);
  assert.deepEqual(catalog, compileCatalog([...entries].reverse(), palette));
  assert.equal(catalog.manifest.version, 1);
  assert.deepEqual(catalog.manifest.clips.map(clip => clip.id), [squat.id, curl.id, press.id, facePull.id]);
  assert.deepEqual(catalog.manifest.viewAnglesDeg, [0, 30, 60, 90]);
  const frames = catalog.manifest.clips.flatMap(clip => {
    assert.deepEqual(clip.views.map(view => view.angleDeg), [30, 60, 90]);
    for (const view of clip.views) assert.equal(view.frames.length, clip.frames.length);
    return [...clip.frames, ...clip.views.flatMap(view => view.frames)];
  });
  assert.equal(new Set(frames.map(frame => frame.id)).size, frames.length);
  assert.equal(new Set(frames.map(frame => frame.tile.join(','))).size, frames.length);
  for (const { id, tile: [x, y] } of frames) {
    assert.ok(catalog.svg.includes('<g id="' + id + '" shape-rendering="crispEdges">'));
    assert.ok(catalog.svg.includes('<use href="#' + id + '" x="' + x + '" y="' + y + '"/>'));
  }
});

test('uses the input palette for SVG fills while keeping the same frame timing', () => {
  const standard = compileCatalog(entries, palette);
  const alternate = compileCatalog(entries, parsePalette({ ...palette, outline: '#123abc' }));
  assert.ok(standard.svg.includes('fill="' + palette.outline + '"'));
  assert.ok(alternate.svg.includes('fill="#123abc"'));
  assert.ok(!alternate.svg.includes('fill="' + palette.outline + '"'));
  assert.deepEqual(alternate.manifest, standard.manifest);
});

test('editing the squat bottom pose changes the compiled drawings and keeps frame timing', () => {
  const poses = squat.poses.map((pose, index) =>
    index === 1 ? { ...pose, angles: { ...pose.angles, knee: -122 } } : pose,
  );
  const authored = compileCatalog([entries[0]], palette);
  const edited = compileCatalog([{ ...entries[0], source: { ...squat, poses } }], palette);
  expect(edited.manifest).toEqual(authored.manifest);
  expect(edited.definitions).not.toEqual(authored.definitions);
});

test('rejects missing, extra, or malformed palette roles', () => {
  assert.throws(() => parsePalette([]), /Expected an object/);
  assert.throws(() => parsePalette({}), /Missing colour role: outline/);
  assert.throws(() => parsePalette({ ...palette, trim: '#ffffff' }), /Unknown colour role: trim/);
  assert.throws(() => parsePalette({ ...palette, outline: 'red' }), /outline must be a six-digit hex colour/);
});

test('paints later layers over earlier ones as grid-aligned SVG runs', () => {
  const outline = { kind: 'circle', center: { x: 10, y: 10 }, radius: 6, role: 'outline' } as const;
  const highlight = { kind: 'circle', center: { x: 12.5, y: 7.5 }, radius: 2, role: 'goldAccent' } as const;
  assert.equal(toPixelSvg([outline, highlight], palette), [
    '    <path fill="' + palette.outline + '" d="M5 5h5v5h-5zM5 10h10v5h-10z"/>',
    '    <path fill="' + palette.goldAccent + '" d="M10 5h5v5h-5z"/>',
  ].join('\n'));
});

test('keeps authored poses at exact times and samples actual motion between them', () => {
  const lifts = [deadlift, flatPress, preacher, smithPress, pullUp, pushdown, luRaise, plank, sidePlank, landmine];
  for (const { file, source } of [...entries, ...lifts.map(source => ({ source, file: source.id + '.ts' }))]) {
    const { frames } = compileClip(source, file);
    assert.deepEqual(frames.filter(frame => frame.label).map(({ atMs, label }) => ({ atMs, label })),
      source.poses.map(({ atMs, label }) => ({ atMs, label })));
    assert.ok(frames.every((f, index) => index === 0 ||
      (f.atMs > frames[index - 1].atMs && f.atMs - frames[index - 1].atMs <= 42)));
    assert.deepEqual(frames[0].drawings, frames.at(-1)!.drawings);
    const peak = frames.find(frame => frame.atMs === source.poses[1].atMs)!;
    const views = peak.drawings.map(drawing => toPixelSvg(drawing, palette));
    assert.equal(new Set(views).size, 4);
    for (const [index, view] of views.entries()) {
      assert.notEqual(toPixelSvg(frames[0].drawings[index], palette), view);
    }
  }
});

test('exports the seven standard animations with motion and the intended playback in all views', () => {
  const standard = [celebration, defeat, jumping, landing, medal, phone, waiting];
  const { manifest } = compileCatalog(standard.map(source => ({ source, file: source.id + '.ts' })), palette);
  assert.deepEqual(manifest.clips.map(clip => clip.id), standard.map(source => source.id));
  assert.deepEqual(manifest.clips.filter(clip => clip.loop).map(clip => clip.id), [phone.id, waiting.id]);
  for (const source of standard) {
    const { frames } = compileClip(source, source.id + '.ts');
    for (const [view, start] of frames[0].drawings.entries()) {
      const still = toPixelSvg(start, palette);
      assert.ok(frames.some(frame => toPixelSvg(frame.drawings[view], palette) !== still));
    }
  }
});

test('the left hand holds the phone steady while the right hand sweeps up its screen', () => {
  const { frames } = compileClip(phone, 'scrolling-phone.ts');
  const poses = ['Wind up', 'Touch the screen', 'Swipe up', 'Follow through'].map(label =>
    frames.find(frame => frame.label === label)!);
  const phoneScreen = (drawing: typeof frames[number]['drawings'][number]) =>
    drawing.findLast(shape => shape.kind === 'polygon' && shape.role === 'slateHighlight')!;
  for (const [view, still] of frames[0].drawings.entries()) {
    const screen = phoneScreen(still);
    const [left, top, right, bottom] = shapeBounds(screen);
    const headband = still.find(shape => shape.kind === 'polygon' && shape.role === 'goldAccent')!;
    assert.ok(Math.abs(top - shapeBounds(headband)[1]) < 10);
    const gripCenters = poses.map(({ drawings }) => drawings[view].flatMap(shape =>
      shape.kind === 'circle' && shape.radius === 5.5 && shape.role === 'outline' ? [shape.center] : []));
    const [windUp, touch, swipe, followThrough] = gripCenters;
    for (const [index, grips] of gripCenters.entries()) {
      assert.deepEqual(grips[1], windUp[1]);
      assert.deepEqual(phoneScreen(poses[index].drawings[view]), screen);
    }
    assert.ok(windUp[0].y - followThrough[0].y > 80);
    for (const [index, hand] of [[1, touch], [2, swipe]] as const) {
      const finger = poses[index].drawings[view].findLast(shape => shape.kind === 'line' && shape.role === 'skinHighlight');
      assert.ok(finger?.kind === 'line');
      assert.deepEqual(finger.a, hand[0]);
      assert.ok(finger.b.x >= left && finger.b.x <= right && finger.b.y >= top && finger.b.y <= bottom);
    }
    assert.ok(touch[0].y - swipe[0].y > 10);
  }
});

test('the medal reaches the mouth for the bite and returns to the chest', () => {
  const { frames } = compileClip(medal, 'medal.ts');
  const bitten = frames.find(frame => frame.label === 'Bite the medal')!;
  for (const [view, start] of frames[0].drawings.entries()) {
    const pendant = (shapes: typeof start) => shapes.findLast(shape => shape.kind === 'circle' && shape.role === 'goldAccent');
    const resting = pendant(start);
    const lifted = pendant(bitten.drawings[view]);
    const mouth = bitten.drawings[view].findLast(shape => shape.kind === 'line' && shape.width === 7 && shape.role === 'outline');
    assert.ok(resting?.kind === 'circle' && lifted?.kind === 'circle' && mouth?.kind === 'line');
    assert.ok(resting.center.y - lifted.center.y > 10);
    const [left, , right, bottom] = shapeBounds(mouth);
    const [medalLeft, medalTop, medalRight] = shapeBounds(lifted);
    assert.ok(medalLeft <= right && medalRight >= left && medalTop <= bottom);
    assert.deepEqual(pendant(frames.at(-1)!.drawings[view]), resting);
  }
});

test('jump and landing share touchdown, with airborne clearance and planted recovery in every view', () => {
  const jump = compileClip(jumping, 'jumping.ts').frames;
  const recover = compileClip(landing, 'landing.ts').frames;
  assert.deepEqual(jump.at(-1)!.drawings, recover[0].drawings);
  const sole = (drawing: typeof jump[number]['drawings'][number]) =>
    Math.max(...drawing.filter(shape => shape.role !== 'ground').map(shape => shapeBounds(shape)[3]));
  const apex = jump.find(frame => frame.label === 'Airborne')!;
  for (const [view, start] of jump[0].drawings.entries()) {
    assert.ok(sole(apex.drawings[view]) < sole(start) - 20);
    assert.ok(recover.every(frame => sole(frame.drawings[view]) === sole(start)));
  }
  assert.deepEqual(recover.at(-1)!.drawings, jump[0].drawings);
});

test('rejects broken loop seams and motion values the clip cannot use', () => {
  assert.throws(() => compileClip({ ...celebration, loop: true }, 'broken-loop.ts'), /loop must end in its starting pose/);
  const poses = [
    { ...jumping.poses[0], motion: { liftPx: -1, swipe: 1, medalLift: 1 } },
    ...jumping.poses.slice(1),
  ];
  assert.deepEqual(lintClip({ ...jumping, poses }), [
    'poses[0].motion.liftPx must be between 0 and 8',
    'poses[0].motion.swipe requires phone equipment',
    'poses[0].motion.medalLift requires medal equipment',
  ]);
  assert.match(lintClip({ ...squat, poses }).join('\n'), /motion requires a reaction rig/);
});

test('exports the authored squat timing and independently coloured character parts', () => {
  const preview = compileSquatPreview(palette);
  const { frames } = compileClip(squat, 'clips/barbell-back-squat.ts');
  assert.equal(preview.id, squat.id);
  assert.deepEqual(preview.frames.map(frame => frame.atMs), frames.map(frame => frame.atMs));
  assert.deepEqual(preview.frames[0].body, preview.frames.at(-1)!.body);
  assert.notDeepEqual(preview.frames[0].body, preview.frames.find(frame => frame.atMs === 1400)!.body);
  assert.deepEqual(Object.keys(preview.heads), ['short', 'ponytail', 'buzz', 'bald']);
  assert.equal(new Set(Object.values(preview.heads).map(paths => JSON.stringify(paths))).size, 4);
  assert.notDeepEqual(preview.hats.headband, preview.hats.cap);
  for (const frame of preview.frames) {
    assert.ok(frame.body.some(([fill]) => fill === 'bottomsBase'));
    assert.ok(frame.front.some(([fill]) => fill === palette.plateBase));
    assert.equal(frame.belt[0][0], 'accessoryBase');
    assert.equal(frame.wraps[0][0], 'accessoryBase');
  }
});

test('lint reports the offending source field and rejects duplicate clip identities', () => {
  assert.deepEqual(lintClip(null), ['source must be a clip object']);
  assert.throws(() => compileClip({
    ...curl,
    poses: [
      { atMs: 10, label: 'Start', angles: { elbow: Number.NaN, wrist: 12 } },
      { atMs: 0, label: '', angles: {} },
    ],
  }, 'bad-curl.ts'), (error: Error) => {
    assert.match(error.message, /bad-curl\.ts: poses\[0\]\.atMs/);
    assert.match(error.message, /poses\[0\]\.angles\.elbow must be between/);
    assert.match(error.message, /poses\[0\]\.angles\.wrist is an unknown joint/);
    assert.match(error.message, /poses\[1\]\.label/);
    return true;
  });
  assert.match(lintClip({ ...squat, poses: [
    { ...squat.poses[0], angles: { elbow: 10 } }, squat.poses[1],
  ] }).join('\n'), /elbow is fixed by the barbell grip/);
  assert.throws(() => compileCatalog([entries[0], { ...entries[0], file: 'copy.ts' }], palette), /copy\.ts: duplicate clip id/);
});

test('the three-quarter squat keeps the face clear and separates the near plate from the grip', () => {
  const { frames } = compileClip(squat, 'clips/barbell-back-squat.ts');
  for (const { drawings } of frames) {
    for (const drawing of drawings.slice(1, 3)) {
      const [farPlate, nearPlate] = drawing.filter(shape =>
        shape.kind === 'circle' && shape.role === 'outline' && shape.radius === 13);
      const nearGrip = drawing.findLast(shape =>
        shape.kind === 'circle' && shape.role === 'outline' && shape.radius === 5.5);
      assert.ok(farPlate && nearPlate && nearGrip);
      const face = drawing.findIndex(shape => shape.role === 'hairBase');
      assert.ok(drawing.indexOf(farPlate) < face && face < drawing.indexOf(nearPlate));
      assert.ok(shapeBounds(nearPlate)[2] < shapeBounds(nearGrip)[0]);
    }
  }
});

test('the incline press keeps its bench and feet fixed while both dumbbells rise', () => {
  const { frames } = compileClip(press, 'clips/incline-dumbbell-bench-press.ts');
  const top = frames.find(frame => frame.label === 'Arms extended')!;
  for (const [index, lowered] of frames[0].drawings.entries()) {
    const raised = top.drawings[index];
    const supports = (drawing: typeof lowered) => drawing.filter(shape =>
      shape.kind === 'line' && shape.role === 'outline' && shape.a.y >= 169 &&
      shape.b.y >= 169);
    assert.deepEqual(supports(raised), supports(lowered));
    const grips = (drawing: typeof lowered) => drawing.flatMap(shape =>
      shape.kind === 'circle' && shape.radius === 4.5 ? [shape.center.y] : []);
    assert.equal(grips(lowered).length, 2);
    assert.equal(grips(raised).length, 2);
    assert.ok(grips(raised).every((y, side) => y < grips(lowered)[side] - 20));
  }
  assert.match(lintClip({ ...press, poses: [
    { ...press.poses[0], angles: { elbow: 10 } }, press.poses[1],
  ] }).join('\n'), /elbow is fixed by the incline press rig/);
});

test('the lying face pull keeps the rope on both hands and the shoes on the bench', () => {
  const { frames } = compileClip(facePull, 'lying-face-pull.ts');
  const peak = frames.find(frame => frame.label === 'Rope at forehead')!;
  const supports = (shapes: typeof peak.drawings[number]) => shapes.filter(shape =>
    shape.role === 'paleNeutral' || shape.role === 'slateBase');
  const grips = (shapes: typeof peak.drawings[number]) => shapes.flatMap(shape =>
    shape.kind === 'circle' && shape.radius === 6 ? [shape.center] : []);
  for (const [view, start] of frames[0].drawings.entries()) {
    const pulled = peak.drawings[view];
    assert.ok(supports(start).some(shape => shape.role === 'paleNeutral'));
    assert.equal(grips(start).length, 2);
    assert.ok(grips(pulled).every((hand, side) => hand.y > grips(start)[side].y + 25));
    for (const frame of frames) {
      const drawing = frame.drawings[view];
      assert.deepEqual(supports(drawing), supports(start));
      const rope = drawing.filter(shape => shape.kind === 'line' && shape.width === 6);
      assert.equal(rope.length, 2);
      assert.ok(rope[0].kind === 'line' && rope[1].kind === 'line');
      assert.deepEqual(rope[0].a, rope[1].a);
      assert.deepEqual([rope[0].b, rope[1].b], grips(drawing));
    }
  }
  assert.ok(grips(peak.drawings[2])[0].x - grips(peak.drawings[2])[1].x > 50);
  assert.match(lintClip({ ...facePull, poses: [
    { ...facePull.poses[0], angles: { elbow: 20 } }, facePull.poses[1],
  ] }).join('\n'), /elbow is fixed by the lying face pull rig/);
  assert.match(lintClip({ ...curl, poses: [
    { ...curl.poses[0], angles: { pull: 20 } }, curl.poses[1],
  ] }).join('\n'), /pull requires bench-rope-cable equipment/);
});

test('ships the approved 60-degree face pull and preserves the loop timing and recolourable parts', () => {
  const preview = compileFacePullPreview(palette);
  const { frames } = compileClip(facePull, 'lying-face-pull.ts');
  assert.equal(preview.viewAngle, 60);
  assert.deepEqual(preview.frames.map(frame => frame.atMs), frames.map(frame => frame.atMs));
  const [start] = preview.frames;
  const peak = preview.frames.find(frame => frame.atMs === facePull.poses[1].atMs)!;
  assert.deepEqual(start.body, preview.frames.at(-1)!.body);
  assert.deepEqual(start.front, preview.frames.at(-1)!.front);
  assert.notDeepEqual(start.front, peak.front);
  assert.ok(start.body.some(([fill]) => fill === 'topBase'));
  assert.ok(start.body.some(([fill]) => fill === palette.jerseyBase));
  assert.ok(start.body.some(([fill]) => fill.startsWith('bottoms')));
  assert.equal(start.belt[0][0], 'accessoryBase');
  assert.equal(start.wraps[0][0], 'accessoryBase');
});

test('rejects an out-of-balance squat between two individually valid key poses', () => {
  const poses = [
    { atMs: 0, label: 'Standing', angles: { shin: 5, knee: -6, hip: 11 } },
    { atMs: 1400, label: 'Bottom', angles: { shin: 25, knee: -118, hip: 132 } },
  ];
  for (const { angles } of poses) {
    const pose = resolvePose({ ...angles, upperArm: 0, elbow: 0 }, 'barbell');
    assert.deepEqual(validateFrame(pose, drawPose(pose, 'barbell'), 'barbell'), []);
  }
  assert.throws(() => compileClip({ ...squat, poses }, 'bad-squat.ts'),
    /bad-squat\.ts \(barbell-back-squat\), 500 ms, 0°: barbell moved outside the support foot/);
});

test('geometry detects a stretched limb, detached equipment, stroke clipping and floor penetration', () => {
  const pose = resolvePose({ shin: 0, knee: 0, hip: 0, upperArm: 0, elbow: 0 }, 'dumbbells');
  const shapes = drawPose(pose, 'dumbbells');
  shapes.push(
    { kind: 'line', a: { x: 1, y: 5 }, b: { x: 2, y: 10 }, width: 4, role: 'outline' },
    { kind: 'circle', center: { x: 160, y: 230 }, radius: 2, role: 'outline' },
  );
  const errors = validateFrame({ ...pose, wrist: { ...pose.wrist, x: pose.wrist.x + 8 } }, shapes, 'dumbbells');
  assert.ok(errors.includes('forearm length changed'));
  assert.ok(errors.includes('equipment detached from the grip'));
  assert.ok(errors.some(issue => issue.includes('including stroke exceeds the SVG viewport')));
  assert.ok(errors.some(issue => issue.includes('penetrates the floor')));
});

test('sweeps a dumbbell in each hand from the thighs through a wide T to overhead and back', () => {
  const at = (lift: number) => equipmentLayers(luRaise.equipment, lift, 90);
  const start = at(0);
  const wide = at(50);
  const peak = at(100);
  for (const i of [0, 1]) {
    expect(start.wrists[i].y).toBeGreaterThanOrEqual(start.hip.y - 3);
    expect(Math.abs(wide.wrists[i].x - wide.head.x)).toBeGreaterThan(65);
    expect(peak.wrists[i].y).toBeLessThan(peak.head.y - 20);
  }
  for (const { atMs } of compileClip(luRaise, 'lu-raise.ts').frames) {
    const { front, wrists } = at(samplePose(luRaise.poses, atMs).lift);
    const hubs = front.filter(shape => shape.kind === 'circle' && shape.role === 'goldAccent');
    expect(hubs).toHaveLength(4);
    for (const hand of wrists) {
      expect(hubs.filter(hub => hub.kind === 'circle' &&
        Math.hypot(hub.center.x - hand.x, hub.center.y - hand.y) < 18)).toHaveLength(2);
    }
  }
});

test('presses the landmine up and forward with both hands on the end of a pivoting bar', () => {
  const at = (lift: number) => equipmentLayers(landmine.equipment, lift, 0);
  const start = at(0);
  const finish = at(100);
  expect(start.near.wrist.y).toBeGreaterThan(start.near.shoulder.y);
  expect(finish.near.wrist.y).toBeLessThan(finish.near.shoulder.y);
  expect(finish.near.wrist.x).toBeGreaterThan(start.near.wrist.x + 30);
  for (const { atMs } of compileClip(landmine, landmine.id + '.ts').frames) {
    const { front, near, far } = at(samplePose(landmine.poses, atMs).lift);
    const shaft = front.find(shape => shape.kind === 'line' && shape.a.y - shape.b.y > 100);
    assert.ok(shaft?.kind === 'line');
    expect(shaft.a).toEqual({ x: 262.5, y: 212.5 });
    expect(Math.hypot(shaft.b.x - shaft.a.x, shaft.b.y - shaft.a.y)).toBeCloseTo(223);
    expect(near.wrist.depth).toBe(-far.wrist.depth);
    for (const { wrist } of [near, far]) {
      expect(Math.hypot(wrist.x - shaft.b.x, wrist.y - shaft.b.y)).toBeCloseTo(6);
      expect(Math.hypot(wrist.x - shaft.a.x, wrist.y - shaft.a.y)).toBeCloseTo(217);
    }
  }
});

test.each([plank, sidePlank])('$id breathes without moving the supports, hips or head', source => {
  const at = (lift: number) => equipmentLayers(source.equipment, lift, 0);
  const start = at(0);
  const { near, far, hip, head } = start;
  expect(near.elbow.x).toBe(near.shoulder.x);
  expect(near.wrist.y).toBe(near.elbow.y);
  expect(near.elbow.y).toBeGreaterThan(hip.y);
  if (source === plank) {
    expect(far.elbow.y).toBe(near.elbow.y);
    expect(far.wrist.y).toBe(near.wrist.y);
  } else {
    expect(far.wrist.y).toBeLessThan(head.y - 60);
    expect(far.wrist.x).toBe(near.elbow.x);
  }
  expect(at(100).back).not.toEqual(start.back);
  for (const { atMs } of compileClip(source, source.id + '.ts').frames) {
    expect(at(samplePose(source.poses, atMs).lift)).toMatchObject({ near, far, hip, head });
  }
});

test('keeps the Smith bar on its rails and both pull-up grips on the fixed bar through the tween', () => {
  for (const source of [smithPress, pullUp]) {
    const { frames } = compileClip(source, source.id + '.ts');
    for (const angle of [0, 30, 60, 90] as const) {
      const at = (time: number) => equipmentLayers(source.equipment, samplePose(source.poses, time).lift, angle);
      const still = at(0).wrists;
      for (const { atMs } of frames) {
        const { wrists } = at(atMs);
        expect(wrists.map(wrist => wrist.x)).toEqual(still.map(wrist => wrist.x));
        expect(wrists[0].y).toBe(wrists[1].y);
        if (source === pullUp) expect(wrists).toEqual(still);
      }
      if (source === smithPress) expect(at(source.poses[1].atMs).wrists[0].y).toBeLessThan(still[0].y - 35);
    }
  }
});

test('extends both press rigs at lockout and pulls the elbows down to clear the pull-up bar', () => {
  for (const source of [flatPress, smithPress]) {
    const { near: { shoulder, wrist } } = equipmentLayers(source.equipment, 100, 0);
    expect(Math.hypot(wrist.x - shoulder.x, wrist.y - shoulder.y, wrist.depth - shoulder.depth)).toBeGreaterThan(60);
  }
  const { near: { shoulder, elbow, wrist }, head } = equipmentLayers(pullUp.equipment, 100, 0);
  expect(elbow.y - shoulder.y).toBeGreaterThan(15);
  expect(head.y + 22).toBeLessThan(wrist.y);
});
