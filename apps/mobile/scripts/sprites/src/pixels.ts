import { height, pixelSize, shapeBounds, width } from './geometry.ts';
import type { Point, Shape } from './geometry.ts';
import type { Palette } from './palette.ts';

const columns = width / pixelSize;
const rows = height / pixelSize;

function onStroke(p: Point, a: Point, b: Point, radius: number): boolean {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lengthSquared = dx * dx + dy * dy;
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (lengthSquared || 1)));
  return (p.x - a.x - t * dx) ** 2 + (p.y - a.y - t * dy) ** 2 <= radius ** 2;
}

export function inPolygon(p: Point, points: readonly Point[], includeEdges = false): boolean {
  let inside = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const a = points[i];
    const b = points[j];
    if (includeEdges && (p.x - a.x) * (b.y - a.y) === (p.y - a.y) * (b.x - a.x) &&
      p.x >= Math.min(a.x, b.x) && p.x <= Math.max(a.x, b.x) &&
      p.y >= Math.min(a.y, b.y) && p.y <= Math.max(a.y, b.y)) return true;
    if ((a.y > p.y) !== (b.y > p.y) && p.x < a.x + (b.x - a.x) * (p.y - a.y) / (b.y - a.y)) {
      inside = !inside;
    }
  }
  return inside;
}

function covers(shape: Shape, p: Point): boolean {
  switch (shape.kind) {
    case 'line':
      return onStroke(p, shape.a, shape.b, shape.width / 2);
    case 'circle':
      return (p.x - shape.center.x) ** 2 + (p.y - shape.center.y) ** 2 <= shape.radius ** 2;
    case 'polygon':
      return inPolygon(p, shape.points);
  }
}

function paint(shapes: readonly Shape[], inkFor: (shape: Shape) => string, rowCount = rows): (string | undefined)[] {
  const pixels: (string | undefined)[] = Array(columns * rowCount);
  for (const shape of shapes) {
    const colour = inkFor(shape);
    const [left, top, right, bottom] = shapeBounds(shape);
    for (let row = Math.floor(top / pixelSize); row < Math.ceil(bottom / pixelSize); row++) {
      for (let col = Math.floor(left / pixelSize); col < Math.ceil(right / pixelSize); col++) {
        if (covers(shape, { x: (col + 0.5) * pixelSize, y: (row + 0.5) * pixelSize })) {
          pixels[row * columns + col] = colour;
        }
      }
    }
  }
  return pixels;
}

export function toPixelSvg(shapes: readonly Shape[], palette: Palette): string {
  return toPixelPaths(shapes, shape => palette[shape.role]).map(([fill, path]) =>
    '    <path fill="' + fill + '" d="' + path + '"/>').join('\n');
}

export function toPixelPaths(shapes: readonly Shape[], inkFor: (shape: Shape) => string, rowCount = rows): [string, string][] {
  return pixelPaths(paint(shapes, inkFor, rowCount), columns, rowCount, pixelSize);
}

export function pixelPaths(
  pixels: readonly (string | undefined)[], columns: number, rows: number, size: number,
): [string, string][] {
  const paths = new Map<string, string[]>();
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < columns;) {
      const color = pixels[row * columns + col];
      let end = col + 1;
      while (end < columns && pixels[row * columns + end] === color) end++;
      if (color) {
        const run = (end - col) * size;
        const commands = paths.get(color) ?? [];
        commands.push('M' + col * size + ' ' + row * size + 'h' + run + 'v' + size + 'h-' + run + 'z');
        paths.set(color, commands);
      }
      col = end;
    }
  }
  return Array.from(paths, ([color, commands]) => [color, commands.join('')]);
}
