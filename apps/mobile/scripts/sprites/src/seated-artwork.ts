import assert from 'node:assert/strict';

import { height, pixelSize, width } from './geometry.ts';
import type { Palette, PaletteRole } from './palette.ts';
import { pixelPaths } from './pixels.ts';
import type { compileSquatPreview } from './squat-preview.ts';

type Layer = readonly [x: number, y: number, ...rows: string[]];
type SquatPreview = ReturnType<typeof compileSquatPreview>;
type Frame = {
  body: number;
  head: readonly [number, number];
  front: number;
  belt: number;
  wraps: number;
};
type Clip = { frames: readonly number[]; aftermath: number };
type SeatedSource = {
  viewBox: string;
  inks: Record<string, string>;
  heads?: Record<string, Layer>;
  hats?: Record<string, Layer>;
  clips: Record<string, Clip>;
  frames: readonly Frame[];
  layers: readonly Layer[];
};

const columns = width / pixelSize;
const rows = height / pixelSize;
const aftermathClips = ['pr', 'above', 'usual', 'below', 'way-below'];
const characterRoles = /^(?:(?:top|bottoms|skin|hair)(?:Shadow|Base|Highlight)|accessory(?:Base|Shadow))$/;

function resolveInk(value: string, palette: Palette): string {
  if (value.startsWith('@')) {
    const role = value.slice(1) as PaletteRole;
    assert(Object.hasOwn(palette, role), 'Unknown palette role ' + value);
    return palette[role];
  }
  assert(characterRoles.test(value) || /^#[\da-f]{6}(?:[\da-f]{2})?$/i.test(value), 'Invalid ink ' + value);
  return value;
}

function compileLayer([x, y, ...lines]: Layer, inks: Record<string, string>) {
  assert(Number.isInteger(x) && x >= 0 && x < columns && Number.isInteger(y) && y >= 0 && y + lines.length <= rows,
    'Layer origin or height is outside the sprite grid');
  const pixels: (string | undefined)[] = Array(columns * rows);
  lines.forEach((line, row) => {
    assert(x + line.length <= columns, 'Layer row is outside the sprite grid');
    Array.from(line).forEach((cell, column) => {
      if (cell === '.') return;
      assert(Object.hasOwn(inks, cell), 'Unknown ink symbol ' + cell);
      pixels[(y + row) * columns + x + column] = inks[cell];
    });
  });
  return pixelPaths(pixels, columns, rows, pixelSize);
}

const validIndex = (index: number, count: number) => Number.isInteger(index) && index >= 0 && index < count;
const jsonLines = (items: readonly unknown[]) => items.map((item) => JSON.stringify(item)).join(',\n');

function compileAdornments(parts: Record<string, Layer> | undefined, shared: SquatPreview['heads'], inks: Record<string, string>) {
  if (!parts) return shared;
  for (const name of Object.keys(shared)) {
    assert(Object.hasOwn(parts, name), 'Missing character variant ' + name);
  }
  return Object.fromEntries(Object.entries(parts).map(([name, layer]) => [name, compileLayer(layer, inks)]));
}

export function compileSeatedArtwork(
  id: string, source: SeatedSource, palette: Palette, squat: SquatPreview,
): string {
  const { viewBox, clips, frames, layers } = source;
  const inks = Object.fromEntries(Object.entries(source.inks).map(([symbol, value]) => {
    assert(/^[A-Za-z]$/.test(symbol), 'Invalid ink symbol ' + symbol);
    return [symbol, resolveInk(value, palette)];
  }));
  const paths = layers.map((layer) => compileLayer(layer, inks));
  const heads = compileAdornments(source.heads, squat.heads, inks);
  const hats = compileAdornments(source.hats, squat.hats, inks);
  for (const name of ['rep', 'idle', ...aftermathClips]) {
    assert(Object.hasOwn(clips, name), 'Missing clip ' + name);
  }
  for (const [name, clip] of Object.entries(clips)) {
    assert(clip.frames.length > 0 && clip.frames.every((index) => validIndex(index, frames.length)),
      'Invalid frames for ' + name);
    const allowedEnd = clip.frames.length + (aftermathClips.includes(name) ? 0 : 1);
    assert(validIndex(clip.aftermath, allowedEnd), 'Invalid aftermath for ' + name);
  }
  for (const { body, front, belt, wraps, head } of frames) {
    assert([body, front, belt, wraps].every((index) => validIndex(index, layers.length)), 'Invalid layer reference');
    assert(head.length === 2 && head.every(Number.isInteger), 'Invalid head position');
  }
  const header = JSON.stringify({ version: 1, id, viewBox, heads, hats, clips });
  return header.slice(0, -1) + ',"frames":[\n' + jsonLines(frames) + '\n],"paths":[\n' + jsonLines(paths) + '\n]}\n';
}
