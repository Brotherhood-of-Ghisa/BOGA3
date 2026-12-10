import assert from 'node:assert/strict';

import { height, pixelSize, width } from './geometry.ts';
import type { Palette, PaletteRole } from './palette.ts';
import { pixelPaths } from './pixels.ts';

type Layer = [x: number, y: number, ...rows: string[]];
type Frame = { body: number; head: number[]; front: number; belt: number; wraps: number };
type SeatedSource = {
  viewBox: string;
  inks: Record<string, string>;
  heads?: Record<string, Layer>;
  hats?: Record<string, Layer>;
  frames: Frame[];
  layers: Layer[];
};

const columns = width / pixelSize;
const rows = height / pixelSize;
const characterInk = /^(?:(?:top|bottoms|skin|hair)(?:Shadow|Base|Highlight)|accessory(?:Base|Shadow))$/;

function resolveInk(value: string, palette: Palette): string {
  if (value.startsWith('@')) {
    const role = value.slice(1) as PaletteRole;
    assert(Object.hasOwn(palette, role), 'Unknown palette role ' + value);
    return palette[role];
  }
  assert(characterInk.test(value) || /^#[\da-f]{6}(?:[\da-f]{2})?$/i.test(value), 'Invalid ink ' + value);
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

export function compileSeatedPreview(id: string, source: SeatedSource, palette: Palette) {
  const inks = Object.fromEntries(Object.entries(source.inks).map(([symbol, value]) => [symbol, resolveInk(value, palette)]));
  const paths = source.layers.map(layer => compileLayer(layer, inks));
  const adornments = (layers: Record<string, Layer>) =>
    Object.fromEntries(Object.entries(layers).map(([name, layer]) => [name, compileLayer(layer, inks)]));
  assert(source.frames.length >= 2, id + ' must have at least two frames');
  assert.deepEqual(source.frames[0], source.frames.at(-1), id + ' must end in its starting pose');
  return {
    version: 1,
    id,
    viewBox: source.viewBox,
    ...(source.heads && source.hats ? { adornments: { heads: adornments(source.heads), hats: adornments(source.hats) } } : {}),
    frames: source.frames.map(({ body, head, front, belt, wraps }, index) => {
      assert([body, front, belt, wraps].every(layer => Object.hasOwn(paths, layer)), id + ' has an invalid layer reference');
      assert(head.length === 2 && head.every(Number.isInteger), id + ' has an invalid head position');
      return { atMs: Math.round(index * 1000 / 12), body: paths[body], head, front: paths[front], belt: paths[belt], wraps: paths[wraps] };
    }),
  };
}
