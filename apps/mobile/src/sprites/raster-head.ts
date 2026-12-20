import type { Accessory, HairStyle } from './character';
import { paint, type Canvas } from './raster-canvas';
import {
  emberOf, FACE_INK, MOUTH_INK, paintCigarShapes, paintFaceShapes, paintHeadShapes, type HeadLook,
} from './raster-head-shapes';
import { turnAbout, type Turn } from './raster-ink';
import { disc, flat, paintLayer } from './raster-shapes';
import type { Effects, Point, Pose } from './rig';

/**
 * The head, hair, headwear and face. At 1× they are hand pixel maps, which
 * read better at that size than any rasterised shape; above 1× they are the
 * shapes in `raster-head-shapes.ts`, placed on the same unit points. Either
 * way they are drawn facing right and turned a quarter with `face`.
 */

/** The head's centre in the frame, placed to the nearest pixel, and how it is turned. */
export type Head = { at: Point; turn: Turn; turned: boolean; size?: number };

export const headOf = (canvas: Canvas, pose: Pose): Head => {
  const at: Point = [canvas.snap(pose.head[0]), canvas.snap(pose.head[1])];
  return { at, turn: turnAbout(at, pose.face), turned: pose.face !== undefined };
};

/** A point about the head's centre, in the frame. */
const placer = ({ at: [hx, hy], turn, size = 1 }: Head): Turn => ([x, y]) => turn([hx + x * size, hy + y * size]);

// ---- 1×: the hand pixel maps ----

/** What the head and face draw on at 1×: the canvas, or the canvas turned about the head. */
type Painter = Pick<Canvas, 'set' | 'disc' | 'fx' | 'at'>;

const painterOf = (canvas: Canvas, { turn, turned }: Head): Painter => (!turned ? canvas : {
  at: (x, y) => turn([x, y]),
  set: (x, y, cell) => canvas.set(...turn([x, y]), cell),
  disc: (x, y, r, cell) => canvas.disc(...turn([x, y]), r, cell),
  fx: (x, y, colour, alpha) => canvas.fx(...turn([x, y]), colour, alpha),
});

const HAIR: Readonly<Record<HairStyle, readonly Point[]>> = {
  short: [[-1, -3], [0, -3], [1, -3], [-2, -2], [-1, -2], [0, -2], [1, -2], [-2, -1], [-2, 0], [-3, -1]],
  ponytail: [[-1, -3], [0, -3], [1, -3], [-2, -2], [-1, -2], [0, -2], [1, -2], [-2, -1], [-3, -1], [-4, 0], [-4, 1], [-3, 2]],
  buzz: [[-1, -2], [0, -2], [1, -2], [-2, -1]],
  bald: [],
};

const drawHeadwear = (canvas: Pick<Painter, 'set'>, hx: number, hy: number, accessory: Accessory) => {
  if (accessory === 'headband') for (let x = -2; x <= 2; x += 1) canvas.set(hx + x, hy - 2, paint('acc'));
  if (accessory !== 'cap') return;
  for (let x = -2; x <= 1; x += 1) {
    canvas.set(hx + x, hy - 3, paint('acc'));
    canvas.set(hx + x, hy - 2, paint('acc'));
  }
  for (let x = 2; x <= 4; x += 1) canvas.set(hx + x, hy - 2, paint('acc', 2));
};

const drawHead = (canvas: Pick<Painter, 'set' | 'disc'>, [hx, hy]: Point, fx: Effects, look: HeadLook) => {
  const face = fx.red ? 'flush' : 'skin';
  canvas.disc(hx, hy, 2.5, paint(face));
  canvas.set(hx + 3, hy, paint(face));
  for (const [x, y] of HAIR[look.hairStyle]) canvas.set(hx + x, hy + y, paint('hair'));
  drawHeadwear(canvas, hx, hy, look.accessory);
};

const drawEyes = (canvas: Painter, hx: number, ey: number, eyes: Effects['eyes']) => {
  if (eyes === 'x') {
    canvas.fx(hx + 1, ey, FACE_INK.ink);
    canvas.fx(hx + 2, ey + 1, FACE_INK.ink);
    canvas.fx(hx + 2, ey - 1, FACE_INK.ink);
  } else if (eyes === 'closed' || eyes === 'flat') {
    canvas.fx(hx + 1, ey, FACE_INK.lid);
    canvas.fx(hx + 2, ey, FACE_INK.lid);
  } else if (eyes === 'wide') {
    canvas.fx(hx + 1, ey, FACE_INK.white);
    canvas.fx(hx + 2, ey, FACE_INK.pupil);
  } else {
    canvas.fx(hx + 1, ey, FACE_INK.ink);
  }
};

const drawShades = (canvas: Painter, hx: number, ey: number, drop: number) => {
  const sy = ey - drop;
  for (let x = -1; x <= 3; x += 1) canvas.fx(hx + x, sy, FACE_INK.lens);
  canvas.fx(hx + 2, sy + 1, FACE_INK.lens);
  canvas.fx(hx + 3, sy + 1, FACE_INK.lens);
  canvas.fx(hx + 2, sy, FACE_INK.glint);
};

const MOUTHS: Readonly<Record<NonNullable<Effects['mouth']>, readonly Point[]>> = {
  open: [[2, 1], [2, 2]],
  grit: [[1, 1], [2, 1]],
  smirk: [[2, 1]],
};

const drawFace = (canvas: Painter, hx: number, hy: number, fx: Effects) => {
  if (fx.shades === undefined) drawEyes(canvas, hx, hy - 1, fx.eyes);
  else drawShades(canvas, hx, hy - 1, fx.shades);
  if (fx.mouth) for (const [x, y] of MOUTHS[fx.mouth]) canvas.fx(hx + x, hy + y, MOUTH_INK[fx.mouth]);
};

// The cigar turns with the face; its smoke rises from the tip whichever way that points.
const drawCigar = (canvas: Canvas, face: Painter, hx: number, hy: number, tick: number) => {
  face.fx(hx + 3, hy + 1, FACE_INK.ash);
  face.fx(hx + 4, hy + 1, FACE_INK.leaf);
  face.fx(hx + 5, hy + 1, FACE_INK.leaf);
  face.fx(hx + 6, hy + 1, emberOf(tick));
  const [tx, ty] = face.at(hx + 6, hy + 1);
  for (let puff = 0; puff < 3; puff += 1) {
    const age = (tick + puff * 5) % 15;
    canvas.fx(tx + Math.round(Math.sin(age * 0.7)), ty - 2 - age * 0.8, FACE_INK.smoke, Math.max(0, 0.7 - age * 0.05));
  }
};

// ---- either scale ----

// Place the original pixel details as adjoining blocks around the resized
// face. Round shared edges once so a cap or band cannot develop gaps.
function scaledPainter(canvas: Canvas, head: Head, size: number): Pick<Painter, 'set' | 'disc'> {
  const [hx, hy] = head.at;
  const edge = (at: number, origin: number) =>
    Math.round(canvas.scale * (origin + 0.5 + (at - origin - 0.5) * size));
  return {
    disc: (x, y, r, cell) => paintLayer(canvas, { shapes: [disc([x, y], r * size)], tone: flat(cell.m, cell.l) }, true),
    set: (x, y, cell) => {
      const [ax, ay] = head.turn([x, y]);
      for (let j = edge(ay, hy); j < edge(ay + 1, hy); j++) {
        for (let i = edge(ax, hx); i < edge(ax + 1, hx); i++) canvas.dot(i, j, cell);
      }
    },
  };
}

/** BoGa's original hair, headband and nose, also used on the live rig. */
export const paintPixelHead = (canvas: Canvas, head: Head, fx: Effects, look: HeadLook) =>
  drawHead(head.size && head.size !== 1 ? scaledPainter(canvas, head, head.size) : painterOf(canvas, head), head.at, fx, look);

/** The head, its hair and headwear: canvas cells, outlined with the body. */
export const paintHead = (canvas: Canvas, head: Head, fx: Effects, look: HeadLook) => {
  if (canvas.scale === 1) paintPixelHead(canvas, head, fx, look);
  else paintHeadShapes(canvas, placer(head), !!fx.red, look);
};

/** The eyes or shades, the mouth and the cigar: overlay ink over the head. */
export const paintFace = (canvas: Canvas, head: Head, fx: Effects & { tick: number }) => {
  const [hx, hy] = head.at;
  if (canvas.scale === 1) {
    const face = painterOf(canvas, head);
    drawFace(face, hx, hy, fx);
    if (fx.cigar) drawCigar(canvas, face, hx, hy, fx.tick);
    return;
  }
  const place = placer(head);
  paintFaceShapes(canvas, place, fx);
  if (fx.cigar) paintCigarShapes(canvas, place, fx.tick, place([6, 1]));
};
