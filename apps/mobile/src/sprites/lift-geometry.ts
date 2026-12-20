/** Geometry shared by live rigs and the offline atlas. Forward is x, down is y, depth crosses the bar. */
export const lengths = { shin: 49, thigh: 53, torso: 58, upperArm: 31, forearm: 30, head: 26 };
export type Point = { x: number; y: number };
export type SpacePoint = Point & { depth: number };
export type SpatialArm = { shoulder: SpacePoint; elbow: SpacePoint; wrist: SpacePoint };
export const point = (x: number, y: number): Point => ({
  x: Math.round(x * 1000) / 1000,
  y: Math.round(y * 1000) / 1000,
});

export const shift = (p: Point, x: number, y = 0): Point => point(p.x + x, p.y + y);

export function bone(start: Point, length: number, angle: number): Point {
  const radians = angle * Math.PI / 180;
  return shift(start, length * Math.sin(radians), -length * Math.cos(radians));
}

type Side = -1 | 1;
const space = (p: Point, depth: number): SpacePoint => ({ ...p, depth });
const leftFoot = point(160, 218);
// Intersect the two limb-length spheres in the plane defined by the grip and
// the elbow's bend direction. The grip stays on the equipment through the tween.
export function armTo(shoulder: SpacePoint, wrist: SpacePoint, side: Side, elbowDown = false): SpatialArm {
  const dx = wrist.x - shoulder.x;
  const dy = wrist.y - shoulder.y;
  const dz = wrist.depth - shoulder.depth;
  const reach = Math.hypot(dx, dy, dz);
  const along = (lengths.upperArm ** 2 - lengths.forearm ** 2 + reach ** 2) / (2 * reach);
  const out = Math.sqrt(lengths.upperArm ** 2 - along ** 2);
  const axis = [dx / reach, dy / reach, dz / reach];
  const bend = elbowDown ? [-0.25, 1, side * 0.4] : [-0.25, 0, side];
  const projection = bend.reduce((sum, component, index) => sum + component * axis[index], 0);
  const perpendicular = bend.map((component, index) => component - projection * axis[index]);
  const scale = out / Math.hypot(...perpendicular);
  const offset = axis.map((component, index) => component * along + perpendicular[index] * scale);
  return { shoulder, wrist, elbow: space(shift(shoulder, offset[0], offset[1]), shoulder.depth + offset[2]) };
}

export function deadliftBody(progress: number) {
  const knee = bone(leftFoot, lengths.shin, 20 * (1 - progress));
  const hip = bone(knee, lengths.thigh, -70 + 63 * progress);
  const tilt = 82 - 73 * progress;
  const shoulder = bone(hip, lengths.torso, tilt);
  const head = bone(shoulder, lengths.head, tilt * 0.65);
  const gripX = 185;
  const wrist = point(gripX, shoulder.y + Math.sqrt(60.96 ** 2 - (gripX - shoulder.x) ** 2));
  return {
    figure: { hip, shoulder, head, knee, ankle: leftFoot },
    arm: (side: Side) => armTo(space(shoulder, side * 20), space(wrist, side * 20), side),
    wrist,
  };
}

export function pullUpBody(progress: number) {
  const beam = point(171, 47);
  const shoulder = point(161 - 11 * progress, 105 - 56 * progress);
  const hip = bone(shoulder, lengths.torso, 174);
  const knee = bone(hip, lengths.thigh, 145);
  const ankle = bone(knee, lengths.shin, -80);
  const head = bone(shoulder, lengths.head, 8);
  return {
    figure: { hip, shoulder, head, knee, ankle },
    arm: (side: Side) => armTo(space(shoulder, 19 * side), space(beam, 34 * side), side, true),
    beam,
  };
}
