import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

// Run with Node 24 and an exercise-sprites checkout at the approved revision.
const checkout = process.argv[2];
if (!checkout) throw new Error('Usage: node apps/mobile/scripts/import-workout-reactions.mjs <exercise-sprites checkout>');
const reactions = [
  ['scrolling-phone', 'Reading'], ['medal', 'Bite the medal'],
  ['celebration', 'Hold the cheer'], ['defeat', 'Hold the slump'],
];
const git = (...args) => execFileSync('git', args, { cwd: checkout, encoding: 'utf8' }).trim();
assert.equal(git('status', '--porcelain', '--', 'src', 'palette.json', ...reactions.map(([name]) => 'clips/' + name + '.ts')), '',
  'Commit the source changes before exporting workout reactions');
const source = git('rev-parse', 'HEAD');
const load = (path) => import(pathToFileURL(resolve(checkout, path)).href);
const { compileClip, samplePose } = await load('src/compiler.ts');
const { face, resolvePose, shapeBounds } = await load('src/geometry.ts');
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
const band = (a, b, width) => ({ kind: 'line', a, b, width, role: 'goldAccent' });

function exportFrame(clip, { atMs, drawings }) {
  const scene = drawings[0];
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
  const { hip } = resolvePose(samplePose(clip.poses, atMs), 'none');
  const belt = band({ x: hip.x - 9, y: hip.y - 6 }, { x: hip.x + 9, y: hip.y - 6 }, 5);
  const wraps = band({ x: wrist.x - 5, y: wrist.y + 1 }, { x: wrist.x - 1, y: wrist.y + 4 }, 6);
  return {
    body: toPixelPaths(back, ink),
    head,
    front: toPixelPaths(front, ink),
    belt: toPixelPaths([belt], () => 'accessoryBase'),
    wraps: toPixelPaths([wraps], () => 'accessoryBase'),
  };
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
  const output = {
    source,
    viewBox: '55 0 240 240',
    loop: Boolean(clip.loop),
    still,
    frames: samples.map((frame) => exportFrame(clip, frame)),
  };
  const target = new URL('../src/sprites/' + name + '.reaction.json', import.meta.url);
  const header = JSON.stringify({ ...output, frames: [] }, null, 2).replace('[]\n}', '[\n');
  writeFileSync(target, header + output.frames.map((frame) => '    ' + JSON.stringify(frame)).join(',\n') + '\n  ]\n}\n');
}
