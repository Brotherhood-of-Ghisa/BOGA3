import type { Accessory } from './character';
import type { Material, RampStep } from './palette';
import { FLOOR_ROW, paint, PixelGrid, type Canvas } from './raster-canvas';
import { lerp, type Effects, type Point, type Pose } from './rig';

/**
 * The near body as one shape. Its parts are painted into a mask with a region
 * per pixel, then shaded from the shape: lit along the top edge and shaded
 * along the bottom and right ones, with nothing drawn where two regions meet
 * but a flat change of colour. The arm is a second shape in front of the
 * trunk, outlined where it lies over it. The far limbs, the head and anything
 * held stay in `raster.ts`.
 */

export type BodyRegion = 'top' | 'shorts' | 'thigh' | 'shin' | 'arm' | 'shoe';
export type BodyCell = { region: BodyRegion; m: Material };
export type BodyMask = (BodyCell | null)[][];
/** The trunk (torso, shorts and near leg) and the near arm in front of it, each its own mask. */
export type BodyLayers = { scale: number; trunk: BodyMask; arm: BodyMask };
type BodyLook = { accessory: Accessory };

/** A region's line where it meets another: one ramp step darker, as a hem. */
const HEMS: Readonly<Partial<Record<BodyRegion, BodyRegion>>> = { thigh: 'shin' };

export const along = (from: Point, to: Point, t: number): Point => [lerp(from[0], to[0], t), lerp(from[1], to[1], t)];
export const shifted = (point: Point, dx: number): Point => [point[0] + dx, point[1]];

/** The upper body moves with a shake; the feet stay planted. */
const shaken = (pose: Pose, dx: number): Pose => {
  if (!dx) return pose;
  return {
    ...pose,
    head: shifted(pose.head, dx), neck: shifted(pose.neck, dx), hip: shifted(pose.hip, dx),
    elb: shifted(pose.elb, dx), hand: shifted(pose.hand, dx),
    ...(pose.plate ? { plate: [pose.plate[0] + dx, pose.plate[1], pose.plate[2]] as const } : {}),
    ...(pose.handle ? { handle: shifted(pose.handle, dx) } : {}),
    // The far arm is upper body too; the far leg stays planted.
    ...(pose.far ? { far: {
      ...pose.far,
      ...(pose.far.elb ? { elb: shifted(pose.far.elb, dx) } : {}),
      ...(pose.far.hand ? { hand: shifted(pose.far.hand, dx) } : {}),
    } } : {}),
  };
};

/** The pose as drawn: shaken, except on the Smith machine, whose bar and grip stay on the guide. */
export const drawnPose = (pose: Pose, fx: Effects): Pose => shaken(pose, fx.scene === 'smith-incline' ? 0 : fx.shake ?? 0);

const cell = (region: BodyRegion, m: Material): BodyCell => ({ region, m });

/** How far up the spine from the hip the shorts reach, in units: a straight waistline. */
const WAIST = 1.5;
/** How tall the belt's band above the waistline is, in units. */
const BELT = 3;

/** Units up the spine from the hip, for each pixel of the mask. */
const upSpine = (scale: number, { hip, neck }: Pose) => {
  const spine = Math.hypot(neck[0] - hip[0], neck[1] - hip[1]) || 1;
  const [ux, uy] = [(neck[0] - hip[0]) / spine, (neck[1] - hip[1]) / spine];
  const unit = (pixel: number) => (pixel - (scale - 1) / 2) / scale;
  return (px: number, py: number) => (unit(px) - hip[0]) * ux + (unit(py) - hip[1]) * uy;
};

/** The torso up to the waistline, across the spine, is the shorts; the belt is a band above it. */
const waistband = (trunk: PixelGrid<BodyCell>, pose: Pose, belt: boolean) => {
  const height = upSpine(trunk.scale, pose);
  const shorts = cell('shorts', 'bottoms');
  const band = cell('top', 'acc');
  trunk.grid.forEach((row, py) => row.forEach((part, px) => {
    if (part?.region !== 'top') return;
    const up = height(px, py);
    if (up < WAIST) row[px] = shorts;
    else if (belt && up < WAIST + BELT) row[px] = band;
  }));
};

const paintTrunk = (pose: Pose, look: BodyLook, scale: number): BodyMask => {
  const trunk = new PixelGrid<BodyCell>(scale);
  trunk.limb(pose.hip, pose.knee, 3, cell('thigh', 'bottoms'));
  trunk.limb(pose.knee, pose.ankle, 2, cell('shin', 'skin'));
  trunk.limb(pose.ankle, pose.toe, 2, cell('shoe', 'shoe'));
  trunk.limb(pose.hip, pose.neck, 4, cell('top', 'top'));
  waistband(trunk, pose, look.accessory === 'belt');
  return trunk.grid;
};

const paintArm = (pose: Pose, scale: number): BodyMask => {
  const arm = new PixelGrid<BodyCell>(scale);
  const sleeve = along(pose.neck, pose.elb, 0.45);
  arm.limb(pose.neck, sleeve, 2, cell('arm', 'top'));
  arm.limb(sleeve, pose.elb, 2, cell('arm', 'skin'));
  arm.limb(pose.elb, pose.hand, 2, cell('arm', 'skin'));
  return arm.grid;
};

/** Nothing of the body reaches into the ground, so its shading ends on the floor. */
const aboveGround = (mask: BodyMask, scale: number): BodyMask => {
  for (let y = FLOOR_ROW * scale; y < mask.length; y += 1) mask[y].fill(null);
  return mask;
};

/** The near body's two masks at `scale`, for a pose as drawn (`drawnPose`). */
export const bodyLayers = (pose: Pose, look: BodyLook, scale: number): BodyLayers =>
  ({ scale, trunk: aboveGround(paintTrunk(pose, look, scale), scale), arm: aboveGround(paintArm(pose, scale), scale) });

// ---- shading ----

const NEIGHBOURS: readonly Point[] = [[0, 1], [-1, 0], [1, 0], [0, -1]];

/** How far in from an edge the light and the shade reach, in pixels: one at 1×, half a unit above. */
const edgeDepth = (s: number) => Math.max(1, Math.round(s * 0.5));

const within = (mask: BodyMask, x: number, y: number) => !!mask[y]?.[x];

/** Lit from above: the top edge takes the highlight, the bottom and right edges the shadow. */
const shapeStep = (mask: BodyMask, x: number, y: number, s: number): RampStep => {
  const depth = edgeDepth(s);
  for (let k = 1; k <= depth; k += 1) if (!within(mask, x, y - k)) return 0;
  for (let k = 1; k <= depth; k += 1) if (!within(mask, x, y + k) || !within(mask, x + k, y)) return 2;
  return 1;
};

const meets = (mask: BodyMask, x: number, y: number, region: BodyRegion) =>
  NEIGHBOURS.some(([dx, dy]) => mask[y + dy]?.[x + dx]?.region === region);

const trunkStep = (trunk: BodyMask, x: number, y: number, s: number, part: BodyCell): RampStep => {
  const step = shapeStep(trunk, x, y, s);
  const hem = HEMS[part.region];
  return hem && meets(trunk, x, y, hem) ? (Math.min(2, step + 1) as RampStep) : step;
};

/**
 * The arm's material beside a trunk pixel inside the body, where the arm's
 * outline falls on the trunk. On the body's edge the silhouette's outline
 * already parts them.
 */
const armBeside = (trunk: BodyMask, arm: BodyMask, x: number, y: number): Material | null => {
  let beside: Material | null = null;
  // An indexed loop: this runs for every trunk pixel.
  for (let side = 0; side < NEIGHBOURS.length; side += 1) {
    const dx = NEIGHBOURS[side][0];
    const dy = NEIGHBOURS[side][1];
    const front = arm[y + dy]?.[x + dx];
    if (!front && !trunk[y + dy]?.[x + dx]) return null;
    beside = beside ?? front?.m ?? null;
  }
  return beside;
};

/**
 * The shaded body, fixed so the canvas's own shading keeps it; empty where
 * neither shape reaches. At 1× the arm is two pixels across the torso's four,
 * so it shows by its colour alone: an outline there would cover the torso.
 */
export const shadeBody = ({ scale, trunk, arm }: BodyLayers) => trunk.map((row, y) => row.map((part, x) => {
  const front = arm[y][x];
  if (front) return paint(front.m, shapeStep(arm, x, y, scale), true);
  if (!part) return null;
  const outline = scale > 1 ? armBeside(trunk, arm, x, y) : null;
  return outline ? paint(outline, 3, true) : paint(part.m, trunkStep(trunk, x, y, scale, part), true);
}));

/** Paints the near body over whatever is already on the canvas, with an optional layer between trunk and arm. */
export const paintBody = (canvas: Canvas, pose: Pose, look: BodyLook, between?: (canvas: Canvas) => void) => {
  const layers = bodyLayers(pose, look, canvas.scale);
  if (!between) {
    shadeBody(layers).forEach((row, y) => row.forEach((painted, x) => {
      if (painted) canvas.grid[y][x] = painted;
    }));
    return;
  }
  const { scale, trunk, arm } = layers;
  trunk.forEach((row, y) => row.forEach((part, x) => {
    if (!part) return;
    const outline = scale > 1 ? armBeside(trunk, arm, x, y) : null;
    canvas.grid[y][x] = outline ? paint(outline, 3, true) : paint(part.m, trunkStep(trunk, x, y, scale, part), true);
  }));
  between(canvas);
  arm.forEach((row, y) => row.forEach((front, x) => {
    if (front) canvas.grid[y][x] = paint(front.m, shapeStep(arm, x, y, scale), true);
  }));
};
