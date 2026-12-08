import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

// Run with Node 24 and an exercise-sprites checkout at the approved revision.
const checkout = process.argv[2];
if (!checkout) throw new Error('Usage: node apps/mobile/scripts/import-workout-reactions.mjs <exercise-sprites checkout>');
const reactions = [
  ['medal', 'Bite the medal'],
  ['celebration', 'Hold the cheer'], ['defeat', 'Hold the slump'],
];
const git = (...args) => execFileSync('git', args, { cwd: checkout, encoding: 'utf8' }).trim();
assert.equal(git('status', '--porcelain', '--', 'src', 'palette.json', 'clips/barbell-back-squat.ts', ...reactions.map(([name]) => 'clips/' + name + '.ts')), '',
  'Commit the source changes before exporting workout reactions');
const source = git('rev-parse', 'HEAD');
const load = (path) => import(pathToFileURL(resolve(checkout, path)).href);
const { compileClip, samplePose } = await load('src/compiler.ts');
const { face, resolvePose, shapeBounds, sidePoseLayers } = await load('src/geometry.ts');
const { parsePalette } = await load('src/palette.ts');
const { toPixelPaths } = await load('src/pixels.ts');
const palette = parsePalette(JSON.parse(readFileSync(resolve(checkout, 'palette.json'), 'utf8')));

// The imported squat's hair and hat paths use this same side-view template.
const template = face({ x: 60, y: 62 });
const [templateX, templateY] = shapeBounds(template[0]);
const pixels = (shape) => {
  if (shape.kind !== 'polygon') return false;
  const [left, top, right, bottom] = shapeBounds(shape);
  return right - left === 5 && bottom - top === 5;
};
const colours = {
  jerseyHighlight: 'topHighlight', jerseyBase: 'topBase', jerseyShadow: 'topShadow',
  hairHighlight: 'hairHighlight', hairBase: 'hairBase',
  skinHighlight: 'skinHighlight', skinBase: 'skinBase', skinShadow: 'skinShadow',
};
const ink = ({ role, garment }) => garment === 'bottoms'
  ? role.replace('slate', 'bottoms')
  : colours[role] ?? palette[role];
const sceneInk = (shape) => {
  const fill = ink(shape);
  return shape.alpha === undefined ? fill : fill + shape.alpha;
};
const band = (a, b, width) => ({ kind: 'line', a, b, width, role: 'goldAccent' });

function exportFrame(scene, hip) {
  const first = scene.findIndex(pixels);
  assert(first >= 0, 'Expected the head after the body');
  const [x, y] = shapeBounds(scene[first]);
  const head = [x - templateX, y - templateY];
  const matchesHead = template.every((part, index) => {
    const placed = scene[first + index];
    if (!placed || placed.role !== part.role || !pixels(placed)) return false;
    const originalBounds = shapeBounds(part);
    return shapeBounds(placed).every((coordinate, axis) => coordinate === originalBounds[axis] + head[axis % 2]);
  });
  assert(matchesHead, 'The reaction head no longer matches the side-view template');
  const back = scene.slice(0, first).filter((shape) => shape.role !== 'ground');
  const front = scene.slice(first + template.length);
  const wrist = front.findLast((shape) => shape.kind === 'circle' && shape.radius === 5.5 && shape.role === 'outline')?.center;
  assert(wrist, 'Expected the left grip');
  const belt = band({ x: hip.x - 9, y: hip.y - 6 }, { x: hip.x + 9, y: hip.y - 6 }, 5);
  const wraps = band({ x: wrist.x - 5, y: wrist.y + 1 }, { x: wrist.x - 1, y: wrist.y + 4 }, 6);
  return {
    body: toPixelPaths(back, sceneInk),
    head,
    front: toPixelPaths(front, sceneInk),
    belt: toPixelPaths([belt], () => 'accessoryBase'),
    wraps: toPixelPaths([wraps], () => 'accessoryBase'),
  };
}

const viewBox = '40 5 240 240';

function writeReaction(name, loop, still, frames) {
  const target = new URL('../src/sprites/' + name + '.reaction.json', import.meta.url);
  const header = JSON.stringify({ source, viewBox, loop, still, frames: [] }, null, 2).replace('[]\n}', '[\n');
  writeFileSync(target, header + frames.map((frame) => '    ' + JSON.stringify(frame)).join(',\n') + '\n  ]\n}\n');
}

for (const [name, stillLabel] of reactions) {
  const { default: clip } = await load('clips/' + name + '.ts');
  const { frames } = compileClip(clip, 'clips/' + name + '.ts');
  const duration = frames.at(-1).atMs;
  const samples = Array.from({ length: Math.ceil(duration * 12 / 1000) }, (_, index) =>
    frames.findLast((frame) => frame.atMs <= index * 1000 / 12));
  if (!clip.loop) samples.push(frames.at(-1));
  const stillAt = frames.find(({ label }) => label === stillLabel).atMs;
  const still = samples.findIndex(({ atMs }) => atMs >= stillAt);
  assert(still >= 0);
  writeReaction(name, Boolean(clip.loop), still, samples.map(({ atMs, drawings }) =>
    exportFrame(drawings[0], resolvePose(samplePose(clip.poses, atMs), 'none').hip)));
}

const shift = (point, dx) => ({ x: point.x + dx, y: point.y });
function shiftShape(shape, dx) {
  if (shape.kind === 'line') return { ...shape, a: shift(shape.a, dx), b: shift(shape.b, dx) };
  if (shape.kind === 'circle') return { ...shape, center: shift(shape.center, dx) };
  return { ...shape, points: shape.points.map((point) => shift(point, dx)) };
}

const { default: squat } = await load('clips/barbell-back-squat.ts');
const loaded = resolvePose(samplePose(squat.poses, 0), 'barbell');
const { back, front } = sidePoseLayers(loaded, 'barbell');
const { frames: squatFrames } = JSON.parse(readFileSync(new URL('../src/sprites/barbell-back-squat.preview.json', import.meta.url)));
const { atMs: _atMs, ...lastSquatFrame } = squatFrames.at(-1);
const { default: cheer } = await load('clips/celebration.ts');
const neutral = compileClip(cheer, 'clips/celebration.ts').frames[0].drawings[0];
const empty = resolvePose(samplePose(cheer.poses, 0), 'none');
assert(front[8].role === 'paleNeutral' && front[9].radius === 15 && back[1].radius === 15,
  'Check the barbell layers before re-exporting the rack transition');
const distance = -25;
const { x, y } = shift(loaded.prop, distance);
const stand = [
  { kind: 'line', a: { x, y: y + 10 }, b: { x, y: 223 }, width: 10, role: 'outline' },
  { kind: 'line', a: { x, y: y + 10 }, b: { x, y: 220 }, width: 5, role: 'slateBase' },
  { kind: 'line', a: { x: x - 14, y: 225 }, b: { x: x + 11, y: 225 }, width: 7, role: 'outline' },
];
const body = [...back, ...face(loaded.head), ...front];
const bar = [...back.slice(1, 5), ...front.slice(7, 13)].map((shape) => shiftShape(shape, distance));
const stepIn = [-5, -10, -15, -20, distance].map((dx, index) => {
  const rack = stand.map((shape) => ({ ...shape, alpha: ['44', '77', 'aa', 'dd', 'ff'][index] }));
  return exportFrame([...rack, ...body.map((shape) => shiftShape(shape, dx))], shift(loaded.hip, dx));
});
// The bar stays on the support while the empty-handed lifter steps clear.
const stepOut = [distance, -20, -15, -10, -5, 0].map((dx, index) => {
  const rack = [...stand, ...bar].map((shape) => ({ ...shape, alpha: ['ff', 'ff', 'dd', 'aa', '77', '44'][index] }));
  return exportFrame([...rack, ...neutral.map((shape) => shiftShape(shape, dx))], shift(empty.hip, dx));
});
writeReaction('back-squat-rack', false, 0, [lastSquatFrame, ...stepIn, ...stepOut]);
