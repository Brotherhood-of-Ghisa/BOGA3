import {
  bone, box, circle, drawArm, floorY, frontShoe, lengths, line, point, projectView, rotateArtwork, shift, shoe, shortsLeg,
} from './geometry.ts';
import type { Point, Shape, SpacePoint, SpatialArm, ViewAngle } from './geometry.ts';

const elbowY = floorY - 9;
const shoulderY = elbowY - lengths.upperArm;
const shoulderX = 225;

function support(depth: number, side: boolean): SpatialArm {
  const shoulder = { x: shoulderX, y: shoulderY, depth };
  const elbow = { ...shoulder, y: elbowY };
  const wrist = side
    ? { ...elbow, x: shoulderX - 15, depth: Math.sqrt(lengths.forearm ** 2 - 15 ** 2) }
    : { ...elbow, x: shoulderX + lengths.forearm };
  return { shoulder, elbow, wrist };
}

function reachUp(chest: Point): SpatialArm {
  const shoulder = { ...shift(chest, 0, -19), depth: 0 };
  const elbow = { ...shoulder, y: shoulder.y - lengths.upperArm };
  return { shoulder, elbow, wrist: { ...elbow, y: elbow.y - lengths.forearm } };
}

export function plankLayers(equipment: 'forearm-plank' | 'side-plank', breath: number, angle: ViewAngle) {
  const side = equipment === 'side-plank';
  const chest = point(shoulderX, side ? shoulderY - 19 : shoulderY);
  const slope = Math.asin((200 - chest.y) / (lengths.torso + lengths.thigh + lengths.shin)) * 180 / Math.PI;
  const hip = bone(chest, lengths.torso, -90 - slope);
  const knee = bone(hip, lengths.thigh, -90 - slope);
  const ankle = bone(knee, lengths.shin, -90 - slope);
  const near = support(side ? 0 : 19, side);
  const far = side ? reachUp(chest) : support(-19, false);

  // Look down the length of the body as the camera turns towards the head.
  const view = projectView(angle);
  const project = (at: Point, depth = 0) =>
    view(shift(at, 0, Math.min(0, at.x - shoulderX) * angle / 210), depth);
  const joint = (at: SpacePoint) => project(at, at.depth);
  const arm = (limb: SpatialArm, shaded: boolean) => [
    ...drawArm({ shoulder: joint(limb.shoulder), elbow: joint(limb.elbow), wrist: joint(limb.wrist) }, shaded),
    circle(joint(limb.wrist), 8, 'outline'),
    circle(joint(limb.wrist), 5, shaded ? 'skinShadow' : 'skinHighlight'),
  ];
  const leg = (level: -1 | 1) => {
    const offset = (at: Point, spread: number) => side
      ? project(shift(at, 0, level * spread))
      : project(at, level * spread);
    const foot = offset(ankle, side ? 11 : 14);
    const shaded = level === -1;
    const boot = side ? frontShoe : shoe;
    return [
      ...(angle !== 0 && (!side || !shaded)
        ? [box(shift(foot, -14, side ? 10 : 21), 28, 5, 'ground')]
        : []),
      ...shortsLeg(offset(hip, 8), offset(knee, 9), foot, shaded),
      ...rotateArtwork(boot(foot, shaded), foot, 90),
    ];
  };
  const head = project(bone(chest, 32, 90 - slope));
  const waist = project(hip);
  const shoulders = project(chest);
  // Only the ribcage expands. The spine, feet and supporting forearms stay put.
  const ribs = shift(shoulders, -6, -4 * breath);
  // Seen end-on the head hides the chest. Carry the highlight up the back
  // with the breath, and keep both sleeves behind the face.
  const highlight = shift(waist, 5, -8 - 4 * breath * angle / 90);
  const endOn = !side && angle === 90;
  const nearArm = arm(near, false);
  const back: Shape[] = [
    box(point(45, floorY - 5), 230, 5, 'ground'),
    ...leg(-1), ...leg(1), ...arm(far, !side),
    line(shoulders, head, 14, 'skinShadow'),
    line(waist, ribs, side ? 39 : 33, 'outline'),
    line(waist, ribs, side ? 31 : 25, 'jerseyShadow'),
    line(shift(waist, 0, -3), shift(ribs, 0, -3), side ? 21 : 15, 'jerseyBase'),
    line(highlight, shift(ribs, -5, -9), 5, 'jerseyHighlight'),
    ...(endOn ? nearArm : []),
  ];
  const faceAngle = side ? ({ 0: 90, 30: 60, 60: 30, 90: 0 } as const)[angle] : angle;
  return { back, front: endOn ? [] : nearArm, head, hip: waist, wrists: [joint(far.wrist), joint(near.wrist)],
    far, near, lying: false, faceAngle, headTilt: side ? 90 : 90 - angle };
}
