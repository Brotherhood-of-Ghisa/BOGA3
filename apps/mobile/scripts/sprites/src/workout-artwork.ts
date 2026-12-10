import assert from 'node:assert/strict';

import squat from '../clips/barbell-back-squat.ts';
import celebration from '../clips/celebration.ts';
import defeat from '../clips/defeat.ts';
import kettlebell, { swingPreviewReps, swingRepMs, swingStartMs } from '../clips/kettlebell-swing.ts';
import medal from '../clips/medal.ts';
import phone from '../clips/scrolling-phone.ts';
import { compileClip, sampleMotion, samplePose } from './compiler.ts';
import { face, resolvePose, shapeBounds, sidePoseLayers } from './geometry.ts';
import type { Point, Shape } from './geometry.ts';
import mirror from './mirror-idle.ts';
import type { Palette } from './palette.ts';
import { toPixelPaths } from './pixels.ts';
import type { ClipSource } from './source.ts';
import { characterInk, type compileSquatPreview } from './squat-preview.ts';

type SceneShape = Shape & { alpha?: string };
type PreviewFrame = ReturnType<typeof compileSquatPreview>['frames'][number];
type ArtworkFrame = Omit<PreviewFrame, 'atMs'> & { headTilt?: number };

// Preserve the provenance recorded in the original mobile exports.
const source = '72d1da971bdb6ac600e6fa0a5d9b8b7018ba942d';
const viewBox = '40 5 240 240';
const template = face({ x: 60, y: 62 });
const [templateX, templateY] = shapeBounds(template[0]);

function isFacePixel(shape: Shape): boolean {
  if (shape.kind !== 'polygon') return false;
  const [left, top, right, bottom] = shapeBounds(shape);
  return right - left === 5 && bottom - top === 5;
}

function band(a: Point, b: Point, width: number): Shape {
  return { kind: 'line', a, b, width, role: 'goldAccent' };
}

function exportFrame(scene: readonly SceneShape[], hip: Point, palette: Palette): ArtworkFrame {
  const first = scene.findIndex(isFacePixel);
  assert(first >= 0, 'Expected the head after the body');
  const [x, y] = shapeBounds(scene[first]);
  const head = [x - templateX, y - templateY];
  const matchesHead = template.every((part, index) => {
    const placed = scene[first + index];
    if (!placed || placed.role !== part.role || !isFacePixel(placed)) return false;
    const originalBounds = shapeBounds(part);
    return shapeBounds(placed).every((coordinate, axis) => coordinate === originalBounds[axis] + head[axis % 2]);
  });
  assert(matchesHead, 'The reaction head no longer matches the side-view template');
  const back = scene.slice(0, first).filter((shape) => shape.role !== 'ground');
  const front = scene.slice(first + template.length);
  const grip = front.findLast((shape) => shape.kind === 'circle' && shape.radius === 5.5 && shape.role === 'outline');
  assert(grip?.kind === 'circle', 'Expected the left grip');
  const wrist = grip.center;
  const belt = band({ x: hip.x - 9, y: hip.y - 6 }, { x: hip.x + 9, y: hip.y - 6 }, 5);
  const wraps = band({ x: wrist.x - 5, y: wrist.y + 1 }, { x: wrist.x - 1, y: wrist.y + 4 }, 6);
  const ink = (shape: SceneShape) => characterInk(palette, shape) + (shape.alpha ?? '');
  return {
    body: toPixelPaths(back, ink),
    head,
    front: toPixelPaths(front, ink),
    belt: toPixelPaths([belt], () => 'accessoryBase'),
    wraps: toPixelPaths([wraps], () => 'accessoryBase'),
  };
}

function serialize(frames: readonly ArtworkFrame[], loop: boolean, still: number, viewport = viewBox, swing?: { lead: number; rep: number; previewReps: number }): string {
  const header = JSON.stringify({ source: swing ? undefined : source, viewBox: viewport, loop, still, ...swing, frames: [] }, null, 2).replace('[]\n}', '[\n');
  return header + frames.map((frame) => '    ' + JSON.stringify(frame)).join(',\n') + '\n  ]\n}\n';
}

function compileReaction(clip: ClipSource, stillLabel: string, palette: Palette, viewport = viewBox) {
  const mirrorLook = clip === mirror;
  const file = mirrorLook ? 'src/mirror-idle.ts' : 'clips/' + clip.id + '.ts';
  const { frames } = compileClip(clip, file, mirrorLook);
  const last = frames[frames.length - 1];
  const samples = Array.from({ length: Math.ceil(last.atMs * 12 / 1000) }, (_, index) =>
    frames.findLast((frame) => frame.atMs <= index * 1000 / 12)!);
  if (!clip.loop) samples.push(last);
  const stillAt = frames.find(({ label }) => label === stillLabel)?.atMs;
  assert(stillAt !== undefined, clip.id + ' has no pose labelled ' + stillLabel);
  const still = samples.findIndex(({ atMs }) => atMs >= stillAt);
  assert(still >= 0, clip.id + ' has no sampled still frame');
  const swing = clip === kettlebell
    ? { lead: swingStartMs * 12 / 1000, rep: swingRepMs * 12 / 1000, previewReps: swingPreviewReps }
    : undefined;
  const mobileSamples = swing ? samples.filter((_, index) =>
    index < swing.lead + swing.rep || index >= swing.lead + swing.rep * swing.previewReps) : samples;
  const artwork = mobileSamples.map(({ atMs, drawings }) => {
    const frame = exportFrame(drawings[0], resolvePose(samplePose(clip.poses, atMs), 'none').hip, palette);
    if (!mirrorLook) return frame;
    const { headDropPx } = sampleMotion(clip.poses, atMs);
    return { ...frame, headTilt: Math.round(headDropPx * 0.16 * 180 / Math.PI) };
  });
  return serialize(artwork, Boolean(clip.loop), still, viewport, swing);
}

const shift = (point: Point, dx: number): Point => ({ x: point.x + dx, y: point.y });

function shiftShape(shape: Shape, dx: number): Shape {
  if (shape.kind === 'line') return { ...shape, a: shift(shape.a, dx), b: shift(shape.b, dx) };
  if (shape.kind === 'circle') return { ...shape, center: shift(shape.center, dx) };
  return { ...shape, points: shape.points.map((point) => shift(point, dx)) };
}

function compileRack(palette: Palette, lastSquatFrame: PreviewFrame) {
  const { body: loadedBody, head, front: loadedFront, belt, wraps } = lastSquatFrame;
  const loaded = resolvePose(samplePose(squat.poses, 0), 'barbell');
  const { back, front } = sidePoseLayers(loaded, 'barbell');
  const neutral = compileClip(celebration, 'clips/celebration.ts').frames[0].drawings[0];
  const empty = resolvePose(samplePose(celebration.poses, 0), 'none');
  assert(front[8].role === 'paleNeutral' && front[9].kind === 'circle' && front[9].radius === 15 &&
    back[1].kind === 'circle' && back[1].radius === 15, 'Check the barbell layers before exporting the rack');
  const distance = -25;
  const { x, y } = shift(loaded.prop, distance);
  const stand: Shape[] = [
    { kind: 'line', a: { x, y: y + 10 }, b: { x, y: 223 }, width: 10, role: 'outline' },
    { kind: 'line', a: { x, y: y + 10 }, b: { x, y: 220 }, width: 5, role: 'slateBase' },
    { kind: 'line', a: { x: x - 14, y: 225 }, b: { x: x + 11, y: 225 }, width: 7, role: 'outline' },
  ];
  const body = [...back, ...face(loaded.head), ...front];
  const bar = [...back.slice(1, 5), ...front.slice(7, 13)].map((shape) => shiftShape(shape, distance));
  const stepIn = [-5, -10, -15, -20, distance].map((dx, index) => {
    const rack = stand.map((shape) => ({ ...shape, alpha: ['44', '77', 'aa', 'dd', 'ff'][index] }));
    return exportFrame([...rack, ...body.map((shape) => shiftShape(shape, dx))], shift(loaded.hip, dx), palette);
  });
  // The bar stays on the rack as the empty-handed lifter steps clear.
  const stepOut = [distance, -20, -15, -10, -5, 0].map((dx, index) => {
    const rack = [...stand, ...bar].map((shape) => ({ ...shape, alpha: ['ff', 'ff', 'dd', 'aa', '77', '44'][index] }));
    return exportFrame([...rack, ...neutral.map((shape) => shiftShape(shape, dx))], shift(empty.hip, dx), palette);
  });
  return serialize([{ body: loadedBody, head, front: loadedFront, belt, wraps }, ...stepIn, ...stepOut], false, 0);
}

export function compileWorkoutArtwork(palette: Palette, preview: ReturnType<typeof compileSquatPreview>) {
  return {
    'kettlebell-swing.preview.json': compileReaction(kettlebell, '1 · Chest height', palette, '40 0 240 240'),
    'celebration.reaction.json': compileReaction(celebration, 'Hold the cheer', palette),
    'defeat.reaction.json': compileReaction(defeat, 'Hold the slump', palette),
    'medal.reaction.json': compileReaction(medal, 'Bite the medal', palette),
    'scrolling-phone.reaction.json': compileReaction(phone, 'Reading', palette, '55 0 240 240'),
    'mirror-check.reaction.json': compileReaction(mirror, 'Flex biceps', palette, '0 0 320 260'),
    'back-squat-rack.reaction.json': compileRack(palette, preview.frames[preview.frames.length - 1]),
  };
}
