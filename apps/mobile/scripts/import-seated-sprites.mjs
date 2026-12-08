import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

// Node 24+. Pass the Exercise Sprites checkout containing the authored seated clips.
const checkout = process.argv[2];
assert.ok(checkout, 'Usage: node apps/mobile/scripts/import-seated-sprites.mjs <exercise-sprites checkout>');
const load = (path) => import(pathToFileURL(resolve(checkout, path)).href);
const { compileClip, sampleFramePose } = await load('src/compiler.ts');
const { face, faceOrigin, line, point, shift } = await load('src/geometry.ts');
const { parsePalette } = await load('src/palette.ts');
const { toPixelPaths } = await load('src/pixels.ts');
const { drawSeatedExercise } = await load('src/seated-exercise.ts');
const { seatedVariants } = await load('src/seated-variants.ts');
const { compileSquatPreview } = await load('src/squat-preview.ts');
const palette = parsePalette(JSON.parse(await readFile(resolve(checkout, 'palette.json'), 'utf8')));
const squat = compileSquatPreview(palette);
const fps = 12;

const layouts = {
  'preacher-curl': { angle: 0, viewBox: '54 17 240 240' },
  'seated-leg-curl-machine': { angle: 0, viewBox: '47 17 240 240' },
  'seated-leg-extension-machine': { angle: 0, viewBox: '47 17 240 240' },
  'dumbbell-arnold-press': { angle: 90, viewBox: '40 5 240 240' },
};
const aftermathStarts = { pr: 3, above: 2, usual: 2, below: 5, 'way-below': 5 };
const colours = {
  jerseyHighlight: 'topHighlight', jerseyBase: 'topBase', jerseyShadow: 'topShadow',
  hairHighlight: 'hairHighlight', hairBase: 'hairBase',
  skinHighlight: 'skinHighlight', skinBase: 'skinBase', skinShadow: 'skinShadow',
};
const ink = ({ role, garment }) => {
  if (garment === 'bottoms') return role.replace('slate', 'bottoms');
  return garment === 'shoe' ? palette[role] : colours[role] ?? palette[role];
};
const accessoryInk = ({ role }) => {
  if (role === 'goldAccent') return 'accessoryBase';
  if (role === 'headbandShadow') return 'accessoryShadow';
  return palette[role];
};

const template = point(60, 62);
const origin = faceOrigin(template);
const frontHair = {
  short: ['.#hHHHh#.', '#hhHHHhh#', '#hhhHhhh#'],
  ponytail: ['.#hHHHh#.', '#hhHHHhh#', '#hhhHhhh#'],
  buzz: ['.#hhHhh#.', '#hSSLSSh#', '#sSSLLSs#'],
  bald: ['.#sSLSs#.', '#sSSLLSs#', '#sSSLLSs#'],
};
const frontHeads = Object.fromEntries(Object.entries(frontHair).map(([style, rows]) => {
  const tail = style === 'ponytail'
    ? face(shift(template, -15, 10), ['..###', '.#Hh#', '#Hhh#', '#hh#.', '.##..'])
    : [];
  const pixels = ['..#####..', ...rows, '#sSLLLSs#', '#s#SLS#s#', '.#sSLSS#.', '.#sSSSs#.', '..#####..'];
  return [style, toPixelPaths([...tail, ...face(template, pixels)], ink)];
}));
const frontHats = {
  headband: toPixelPaths(face(template, ['.........', '.........', '.........', '.bBBBBBb.']), accessoryInk),
  cap: toPixelPaths(face(template, ['..#####..', '.#bBBBb#.', '#bBBBBBb#', '.#######.']), accessoryInk),
};

function exportClip(source, angle, packFrame) {
  compileClip(source, source.id);
  const duration = source.poses.at(-1).atMs;
  const variant = Object.keys(aftermathStarts).find((key) => source.id.endsWith('-' + key) && !(
    key === 'below' && source.id.endsWith('-way-below')
  ));
  const aftermathAt = variant ? source.poses[aftermathStarts[variant]].atMs : duration;
  const count = Math.ceil(duration * fps / 1000);
  const indices = Array.from({ length: count + Number(!source.loop) }, (_, index) => {
    const time = Math.min(index * 1000 / fps, duration);
    const { angles, motion } = sampleFramePose(source.poses, time);
    const { body, front, head, hip, wrists } = drawSeatedExercise(angles, source.equipment, angle, motion).layers;
    const offset = faceOrigin(head);
    const groundless = body.filter((shape) => shape.role !== 'ground');
    const frame = {
      body: toPixelPaths(groundless, ink),
      head: [offset.x - origin.x, offset.y - origin.y],
      front: toPixelPaths(front, ink),
      belt: toPixelPaths([line(shift(hip, -9, -5), shift(hip, 9, -5), 5, 'goldAccent')], accessoryInk),
      wraps: toPixelPaths(wrists.map((wrist) => line(shift(wrist, -3), shift(wrist, 3), 5, 'goldAccent')), accessoryInk),
    };
    return packFrame(frame);
  });
  return { frames: indices, aftermath: Math.min(count, Math.ceil(aftermathAt * fps / 1000)) };
}

function artworkStore() {
  const frames = [], paths = [];
  const frameIndices = new Map(), pathIndices = new Map();
  const intern = (value, list, indices) => {
    const key = JSON.stringify(value);
    if (!indices.has(key)) indices.set(key, list.push(value) - 1);
    return indices.get(key);
  };
  const packFrame = ({ head, body, front, belt, wraps }) => intern({
    head, body: intern(body, paths, pathIndices), front: intern(front, paths, pathIndices),
    belt: intern(belt, paths, pathIndices), wraps: intern(wraps, paths, pathIndices),
  }, frames, frameIndices);
  return { frames, paths, packFrame };
}

for (const [id, { angle, viewBox }] of Object.entries(layouts)) {
  const { default: rep } = await load('clips/' + id + '.ts');
  const { frames, paths, packFrame } = artworkStore();
  const clips = Object.fromEntries([rep, ...seatedVariants(rep)].map((source) => [
    source.id === id ? 'rep' : source.id.slice(id.length + 1), exportClip(source, angle, packFrame),
  ]));
  const heads = angle === 90 ? frontHeads : squat.heads;
  const hats = angle === 90 ? frontHats : squat.hats;
  const target = new URL('../src/sprites/' + id + '.preview.json', import.meta.url);
  const header = JSON.stringify({ version: 1, id, viewBox, heads, hats, clips });
  const lines = (items) => items.map((item) => JSON.stringify(item)).join(',\n');
  await writeFile(target, header.slice(0, -1) + ',"frames":[\n' + lines(frames) +
    '\n],"paths":[\n' + lines(paths) + '\n]}\n');
}
