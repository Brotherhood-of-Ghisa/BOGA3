import type { Canvas } from './raster-canvas';
import { capsule, flat, paintLayer, type Layer, type Shape, type Tone } from './raster-shapes';

/**
 * Each piece uses the same shapes at every resolution unless it supplies
 * a specialised 1× drawing for the smallest grid. The
 * benches, racks and machines are in `raster-scenery.ts`; what is held or in the
 * air in `raster-held.ts`.
 */

export type PartName =
  | 'bench-pad' | 'bench-leg' | 'bench-foot' | 'rack-upright' | 'rack-hook'
  | 'pullup-bar' | 'dip-bar' | 'upright' | 'rail' | 'tube' | 'pad' | 'guide-rod' | 'machine-arm' | 'stack-plate' | 'pulley'
  | 'plate' | 'dumbbell-grip' | 'dumbbell-head' | 'cable' | 'handle' | 'roller' | 'ball';

/** One part above 1×. `shapes` is its body, which carries its thickness. */
export type Part = { name: PartName; shapes: readonly Shape[]; paint: (canvas: Canvas) => void };
export type Equipment = { unit?: (canvas: Canvas) => void; parts: readonly Part[] };

export const NOTHING: Equipment = { parts: [] };

/** A part of one solid, its edge detail laid over it. */
export const part = (name: PartName, tone: Tone, shapes: readonly Shape[], ...detail: Layer[]): Part => ({
  name, shapes,
  paint: canvas => {
    paintLayer(canvas, { shapes, tone: canvas.scale === 1 && tone === STEEL ? CHROME : tone });
    // A bolt or groove would take up the full width of a small tube.
    if (canvas.scale >= 2) detail.forEach(layer => paintLayer(canvas, layer));
  },
});

export const drawEquipment = (canvas: Canvas, { unit, parts }: Equipment) => {
  if (canvas.scale === 1 && unit) unit(canvas);
  else parts.forEach((piece) => piece.paint(canvas));
};

/** Painted steel tube: the frames stand behind the character, so their core is the shadow step. */
export const STEEL: Tone = { m: 'bar', lit: 0, core: 2, shade: 2 };
/** Polished steel: bars, rods and handles. */
export const CHROME: Tone = { m: 'bar', lit: 0, core: 1, shade: 2 };
export const GOLD: Tone = { m: 'gold', lit: 0, core: 1, shade: 2 };
export const PAD: Tone = { m: 'bench', lit: 0, core: 1, shade: 2, seam: 2 };

/** A frame tube's thickness in units; a pad's is the three units its 1× line paints above 1×. */
export const TUBE = 1.5;
export const PAD_WIDTH = 3;

/** A bolt head, on a joint. */
export const bolts = (...at: (readonly [number, number])[]): Layer =>
  ({ shapes: at.map((point) => capsule(point, point, 0.7)), tone: flat('bar', 0) });
