import {
  bone, box, circle, drawArm, drawJersey, dumbbell, face, flatBench, floorY, frontShoe, lengths, line, lyingHead,
  pixelSize, point, polygon, projectView, rotateArtwork, shift, shoe, shortsLeg, turnedHeads, validateArmLengths, validateDrawing, weightPlate,
} from './geometry.ts';
import type { Point, Shape, SpacePoint, SpatialArm, ViewAngle } from './geometry.ts';
import type { PaletteRole } from './palette.ts';
import { plankLayers } from './planks.ts';
import type { ExerciseEquipment } from './source.ts';

type Side = -1 | 1;
type Project = ReturnType<typeof projectView>;
type Figure = { hip: Point; shoulder: Point; head: Point; knee: Point; ankle: Point; lying?: boolean };
type Gear = (project: Project) => Shape[];
type Lift = {
  figure: Figure;
  arm: (side: Side) => SpatialArm;
  scene?: Gear;
  held?: Gear;
  dumbbells?: 'near' | 'both';
};

const space = (p: Point, depth: number): SpacePoint => ({ ...p, depth });
const leftFoot = point(160, 218);
const across = (view: Project, at: Point, width: number, role: PaletteRole, weight = 8) =>
  line(view(at, -width), view(at, width), weight, role);

// Intersect the two limb-length spheres in the plane defined by the grip and
// the elbow's bend direction. The grip stays on the equipment through the tween.
function armTo(shoulder: SpacePoint, wrist: SpacePoint, side: Side, elbowDown = false): SpatialArm {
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

function barbell(view: Project, center: Point, span: number, radius: number): Shape[] {
  return [
    across(view, center, span, 'outline', 8),
    across(view, center, span, 'slateHighlight', 4),
    ...weightPlate(view(center, -span), radius, true),
    ...weightPlate(view(center, span), radius, false),
  ];
}

function deadlift(progress: number): Lift {
  const knee = bone(leftFoot, lengths.shin, 20 * (1 - progress));
  const hip = bone(knee, lengths.thigh, -70 + 63 * progress);
  const tilt = 82 - 73 * progress;
  const shoulder = bone(hip, lengths.torso, tilt);
  const head = bone(shoulder, lengths.head, tilt * 0.65);
  const gripX = 185;
  const wrist = point(gripX, shoulder.y + Math.sqrt(60.96 ** 2 - (gripX - shoulder.x) ** 2));
  return {
    figure: { hip, shoulder, head, knee, ankle: leftFoot },
    arm: side => armTo(space(shoulder, side * 20), space(wrist, side * 20), side),
    held: view => barbell(view, wrist, 71, 22),
  };
}

function pressBench(view: Project, hip: Point, rack: boolean): Shape[] {
  if (!rack) return flatBench(view);
  const seat = shift(hip, 3, 13);
  const back = bone(seat, 78, -30);
  const start = point(120, 22);
  const rail = point(158, 22);
  const feet = (at: Point) => point(at.x, floorY - 6);
  const frame = [-1, 1].flatMap(side => [start, rail].flatMap(top => [
    line(view(top, side * 74), view(feet(top), side * 74), 9, 'outline'),
    line(view(top, side * 74), view(feet(top), side * 74), 4, 'slateHighlight'),
    line(view(feet(top), side * 74), view(feet(shift(top, 30)), side * 74), 9, 'outline'),
  ]));
  return [
    ...frame, across(view, start, 74, 'outline', 10),
    line(view(feet(back)), view(back), 9, 'outline'),
    line(view(feet(seat)), view(seat), 10, 'outline'),
    line(view(back), view(seat), 18, 'outline'),
    line(view(back), view(seat), 10, 'slateBase'),
    line(view(seat), view(shift(seat, 28)), 13, 'outline'),
    line(view(seat), view(shift(seat, 28)), 6, 'slateHighlight'),
  ];
}

function press(progress: number, smith: boolean): Lift {
  const hip = smith ? point(173, 167) : point(166, 153);
  const tilt = smith ? -30 : -90;
  const shoulder = bone(hip, lengths.torso, tilt);
  const head = bone(shoulder, lengths.head + 4, tilt);
  const wrist = smith ? point(158, 113 - 54 * progress) : point(131 - 13 * progress, 140 - 45 * progress);
  return {
    figure: { hip, shoulder, head, knee: point(215, 167), ankle: point(222, 218), lying: !smith },
    arm: side => armTo(space(shoulder, side * 19), space(wrist, side * (smith ? 32 : 34)), side),
    scene: view => pressBench(view, hip, smith),
    ...(smith ? { held: (view: Project) => barbell(view, wrist, 74, 14) } : { dumbbells: 'both' }),
  };
}

function preacher(progress: number): Lift {
  const shoulder = point(136, 112);
  const elbow = bone(shoulder, lengths.upperArm, 140);
  const arm = (side: Side): SpatialArm => ({
    shoulder: space(shoulder, side * 16),
    elbow: space(elbow, side * 16),
    wrist: space(bone(elbow, lengths.forearm, side === 1 ? 137 - 125 * progress : 104), side * 16),
  });
  return {
    figure: { shoulder, hip: point(124, 168), head: point(132, 86), knee: point(175, 179), ankle: point(171, 218) },
    arm, dumbbells: 'near',
    scene: view => [
      line(view(point(120, 177)), view(point(120, 224)), 10, 'outline'),
      line(view(point(100, 222)), view(point(186, 222)), 12, 'outline'),
      line(view(point(108, 177)), view(point(142, 177)), 15, 'outline'),
      line(view(point(108, 176)), view(point(142, 176)), 7, 'slateBase'),
      line(view(point(163, 150)), view(point(179, 224)), 9, 'slateShadow'),
      polygon([view(point(143, 130), -26), view(point(143, 130), 26),
        view(point(185, 175), 26), view(point(185, 175), -26)], 'slateBase'),
      line(view(point(143, 130), 26), view(point(185, 175), 26), 10, 'outline'),
      line(view(point(143, 128), 24), view(point(185, 173), 24), 5, 'slateHighlight'),
      across(view, point(143, 130), 26, 'outline', 5),
      across(view, point(185, 175), 26, 'outline', 6),
    ],
  };
}

function pullUp(progress: number): Lift {
  const beam = point(171, 47);
  const shoulder = point(161 - 11 * progress, 105 - 56 * progress);
  const hip = bone(shoulder, lengths.torso, 174);
  const knee = bone(hip, lengths.thigh, 145);
  const ankle = bone(knee, lengths.shin, -80);
  const head = bone(shoulder, lengths.head, 8);
  return {
    figure: { hip, shoulder, head, knee, ankle },
    arm: side => armTo(space(shoulder, 19 * side), space(beam, 34 * side), side, true),
    scene: view => [
      ...([-1, 1] as const).flatMap(side => {
        const top = view(point(229, 47), side * 69);
        const foot = point(top.x, floorY - 5);
        return [
          line(top, foot, 10, 'outline'), line(top, foot, 4, 'slateHighlight'),
          line(view(beam, side * 69), top, 9, 'outline'),
          line(shift(foot, -14), shift(foot, 14), 8, 'outline'),
        ];
      }),
      across(view, beam, 71, 'outline'), across(view, beam, 71, 'slateHighlight', 4),
    ],
  };
}

function cableStack(view: Project, bottom: number, pulley: Point): Shape[] {
  const tower = view(point(248, 27), 73);
  const base = point(tower.x, floorY - 7);
  const stack = shift(base, -12, -bottom);
  return [
    line(tower, base, 13, 'outline'),
    line(tower, base, 5, 'slateBase'),
    line(tower, view(pulley), 9, 'outline'),
    line(shift(base, -28), shift(base, 13), 9, 'outline'),
    line(shift(tower, -3), shift(stack, 0, -40), 5, 'slateHighlight'),
    ...Array.from({ length: 5 }, (_, index) =>
      box(shift(stack, -12, -8 * (index + 1)), 24, 6, index % 2 ? 'slateBase' : 'slateShadow')),
    circle(view(pulley), 8, 'outline'),
    circle(view(pulley), 4, 'slateHighlight'),
  ];
}

function pushdown(progress: number): Lift {
  const shoulder = point(145, 68);
  const elbow = bone(shoulder, lengths.upperArm, 170);
  const wrist = bone(elbow, Math.sqrt(lengths.forearm ** 2 - 5 ** 2), 62 + 112 * progress);
  const pulley = point(207, 31);
  return {
    figure: { shoulder, hip: point(139, 125), head: point(150, 42), knee: point(150, 170), ankle: point(145, 218) },
    arm: side => ({ shoulder: space(shoulder, side * 19), elbow: space(elbow, side * 19), wrist: space(wrist, side * 14) }),
    scene: view => cableStack(view, 29 * progress, pulley),
    held: view => {
      const vertex = view(shift(wrist, 3, -16));
      const ends = [-14, 14].map(depth => view(wrist, depth));
      return [
        line(view(pulley), vertex, 4, 'slateHighlight'),
        ...ends.map(end => line(vertex, end, 7, 'outline')),
        ...ends.map(end => line(vertex, end, 3, 'slateHighlight')),
      ];
    },
  };
}

// Keep the handle across the hand as the arm turns. Centre each small end on
// a pixel so its outline and hub don't flicker as the dumbbell rotates.
function raisedDumbbell(grip: Point, sweep: number) {
  const dx = 14 * Math.cos(sweep);
  const dy = -14 * Math.sin(sweep);
  const snap = (v: number) => (Math.floor(v / pixelSize) + 0.5) * pixelSize;
  const end = (sign: Side) => point(snap(grip.x + sign * dx), snap(grip.y + sign * dy));
  const left = end(-1);
  const right = end(1);
  const bell = (center: Point) => {
    const a = shift(center, -dy / 3, dx / 3);
    const b = shift(center, dy / 3, -dx / 3);
    return [line(a, b, 15, 'outline'), line(a, b, 7, 'plateBase'), circle(center, 3, 'goldAccent')];
  };
  return [line(left, right, 8, 'outline'), ...bell(left), ...bell(right)];
}

function luRaise(progress: number): Lift {
  // Lift just forward of the frontal plane. Both dumbbells travel with the hands
  // through shoulder height, all the way to a narrow overhead V.
  const hip = bone(leftFoot, lengths.shin + lengths.thigh, 0);
  const shoulder = bone(hip, lengths.torso, 0);
  const sweep = (20 + 143 * progress) * Math.PI / 180;
  const forward = 15 * Math.PI / 180;
  const along = (side: Side, reach: number) => {
    const radius = reach * Math.sin(sweep);
    return space(shift(shoulder, radius * Math.sin(forward), reach * Math.cos(sweep)),
      side * (23 + radius * Math.cos(forward)));
  };
  const reach = lengths.upperArm + lengths.forearm;
  return {
    figure: { hip, shoulder, head: bone(shoulder, 31, 0), knee: bone(leftFoot, lengths.shin, 0), ankle: leftFoot },
    arm: side => ({ shoulder: along(side, 0), elbow: along(side, lengths.upperArm), wrist: along(side, reach) }),
    held: view => ([-1, 1] as const).flatMap(side => {
      const wrist = along(side, reach);
      const direction = Math.sign(view(shoulder, wrist.depth).x - view(shoulder).x);
      return raisedDumbbell(view(wrist, wrist.depth), direction * sweep);
    }),
  };
}

function landminePress(progress: number): Lift {
  const ankle = point(72, 218);
  const knee = bone(ankle, lengths.shin, 0);
  const hip = bone(knee, lengths.thigh, 0);
  const shoulder = bone(hip, lengths.torso, 13);
  const pivot = point(262.5, floorY - 17.5);
  const angle = -47.5 + 12.6 * progress;
  const along = (distance: number) => bone(pivot, distance, angle);
  const grip = along(217);
  return {
    figure: { ankle, knee, hip, shoulder, head: bone(shoulder, lengths.head, 4) },
    arm: side => armTo(space(shoulder, side * 20), space(grip, side * 6), side, true),
    held: view => {
      const base = view(pivot);
      // Project the loaded plate perpendicular to the shaft as it pivots.
      const rim = (distance: number, radius: number, role: PaletteRole) =>
        polygon(Array.from({ length: 16 }, (_, i) => {
          const phase = i * Math.PI / 8;
          return view(bone(along(distance), radius * Math.cos(phase), angle + 90), radius * Math.sin(phase));
        }), role);
      return [
        line(base, view(along(223)), 12, 'outline'),
        line(base, view(along(223)), 5, 'slateHighlight'),
        box(shift(base, -18, 7.5), 36, 10, 'outline'),
        circle(base, 12, 'outline'), circle(base, 6, 'slateHighlight'),
        line(view(bone(along(185), 16, angle - 90)), view(bone(along(185), 16, angle + 90)), 18, 'outline'),
        rim(190, 23, 'outline'), rim(180, 23, 'outline'),
        rim(188, 19, 'plateShadow'), rim(183, 18, 'plateBase'),
        circle(view(along(178)), 8, 'outline'), circle(view(along(178)), 4, 'goldAccent'),
      ];
    },
  };
}

const lifts: Record<Exclude<ExerciseEquipment, 'forearm-plank' | 'side-plank'>, (progress: number) => Lift> = {
  'deadlift-barbell': deadlift,
  'flat-dumbbell-bench': progress => press(progress, false),
  'preacher-dumbbell': preacher,
  'smith-incline-bench': progress => press(progress, true),
  'pull-up-bar': pullUp,
  'v-bar-cable': pushdown,
  'lu-raise-dumbbells': luRaise,
  'landmine-barbell': landminePress,
};

export function equipmentLayers(equipment: ExerciseEquipment, lift: number, angle: ViewAngle) {
  if (equipment === 'forearm-plank' || equipment === 'side-plank') {
    return plankLayers(equipment, lift / 100, angle);
  }
  const { figure, arm, scene, held, dumbbells } = lifts[equipment](lift / 100);
  const { shoulder, hip, head, lying } = figure;
  const sideView = projectView(angle);
  const project = (at: Point, depth = 0) => {
    // Frame the full overhead reach without moving the planted shoes.
    if (equipment === 'lu-raise-dumbbells') {
      const zoom = 0.88;
      return sideView(shift(leftFoot, (at.x - leftFoot.x) * zoom, (at.y - leftFoot.y) * zoom), depth * zoom);
    }
    return sideView(lying ? shift(at, 0, (at.x - 253) * angle / 170) : at, depth);
  };
  const projectJoint = (at: SpacePoint) => project(at, at.depth);
  const far = arm(-1);
  const near = arm(1);
  const legs = (side: Side, shaded: boolean) => {
    const ankle = project(figure.ankle, 17 * side);
    return [
      ...shortsLeg(project(hip, 12 * side), project(figure.knee, 17 * side), ankle, shaded),
      ...(angle < 60 ? shoe(ankle, shaded) : frontShoe(ankle, shaded)),
    ];
  };
  const grip = (limb: SpatialArm, shaded: boolean) => [
    circle(projectJoint(limb.wrist), 6, 'outline'),
    circle(projectJoint(limb.wrist), 4, shaded ? 'skinShadow' : 'skinHighlight'),
  ];
  const draw = (limb: SpatialArm, shaded: boolean) => {
    const shoulder = projectJoint(limb.shoulder);
    const elbow = projectJoint(limb.elbow);
    const wrist = projectJoint(limb.wrist);
    return [
      ...(equipment === 'lu-raise-dumbbells' ? [line(shoulder, wrist, 20, 'outline')] : []),
      ...drawArm({ shoulder, elbow, wrist }, shaded),
    ];
  };
  const frontal = angle >= 60 && !lying;
  const chest = project(shoulder);
  const waist = project(hip);
  const faceAt = project(head);
  const back = [
    box(point(45, floorY - 5), 230, 5, 'ground'),
    ...(scene?.(project) ?? []),
    ...legs(-1, true), ...legs(1, false),
    ...(!frontal ? draw(far, true) : []),
    ...(dumbbells === 'both' && !frontal ? dumbbell(projectJoint(far.wrist), true, angle >= 60) : []),
    line(chest, faceAt, 13, 'skinShadow'),
    ...(frontal ? drawJersey(chest, waist, angle === 90) : [
      line(waist, chest, 33, 'outline'), line(waist, chest, 25, 'jerseyShadow'),
      line(shift(waist, 2, -3), shift(chest, 2, -3), 15, 'jerseyBase'),
    ]),
  ];
  const front = [
    ...(frontal ? draw(far, angle !== 90) : []),
    ...draw(near, false),
    ...(held?.(project) ?? []),
    ...(dumbbells === 'both' && frontal ? dumbbell(projectJoint(far.wrist), true, true) : []),
    ...(dumbbells ? dumbbell(projectJoint(near.wrist), false, angle >= 60) : []),
    ...grip(far, true), ...grip(near, false),
  ];
  return { back, front, head: faceAt, hip: waist, wrists: [projectJoint(far.wrist), projectJoint(near.wrist)],
    far, near, lying, faceAngle: angle, headTilt: 0 };
}

export function equipmentFrame(equipment: ExerciseEquipment, lift: number, angle: ViewAngle) {
  const { back, front, head, far, near, lying, faceAngle, headTilt } = equipmentLayers(equipment, lift, angle);
  const pixels = faceAngle === 0 ? undefined : turnedHeads[faceAngle];
  const portrait = lying ? lyingHead(head, angle) : face(head, pixels);
  const shapes = [...back, ...(headTilt ? rotateArtwork(portrait, head, headTilt) : portrait), ...front];
  return { shapes, issues: [...validateDrawing(shapes), ...validateArmLengths(far), ...validateArmLengths(near)] };
}
