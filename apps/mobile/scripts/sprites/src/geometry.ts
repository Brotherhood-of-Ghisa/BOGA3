import type { PaletteRole } from './palette.ts';
import type { ClipSource, Joint, Motion, ReactionEquipment } from './source.ts';

export const width = 320;
export const height = 260;
export const pixelSize = 5;
export const viewAngles = [0, 30, 60, 90] as const;
export type ViewAngle = typeof viewAngles[number];
export const floorY = 230;
const ankle = { x: 160, y: 218 };
export const lengths = { shin: 49, thigh: 53, torso: 58, upperArm: 31, forearm: 30, head: 26 };
const tolerance = 0.01;

export type Point = { x: number; y: number };
type Line = { kind: 'line'; a: Point; b: Point; width: number; role: PaletteRole };
type Circle = { kind: 'circle'; center: Point; radius: number; role: PaletteRole };
type Polygon = { kind: 'polygon'; points: Point[]; role: PaletteRole };
export type Shape = (Line | Circle | Polygon) & { garment?: 'bottoms' | 'shoe' };

type Angles = Record<Exclude<Joint, 'press' | 'pull' | 'lift'>, number>;
type Equipment = Extract<ClipSource['equipment'], 'barbell' | 'dumbbells'>;
type Pose = {
  ankle: Point; knee: Point; hip: Point; shoulder: Point; elbow: Point; wrist: Point; head: Point;
  prop: Point; backSupport: Point; torsoAngle: number;
};

export const point = (x: number, y: number): Point => ({
  x: Math.round(x * 1000) / 1000,
  y: Math.round(y * 1000) / 1000,
});

export const shift = (p: Point, x: number, y = 0): Point => point(p.x + x, p.y + y);

export function bone(start: Point, length: number, angle: number): Point {
  const radians = angle * Math.PI / 180;
  return shift(start, length * Math.sin(radians), -length * Math.cos(radians));
}

export function resolvePose(angles: Angles, equipment: Equipment | 'none', liftPx = 0): Pose {
  const thighAngle = angles.shin + angles.knee;
  const torsoAngle = thighAngle + angles.hip;
  const foot = liftPx === 0 ? ankle : shift(ankle, 0, -liftPx * pixelSize);
  const knee = bone(foot, lengths.shin, angles.shin);
  const hip = bone(knee, lengths.thigh, thighAngle);
  const shoulder = bone(hip, lengths.torso, torsoAngle);
  const head = bone(shoulder, lengths.head, torsoAngle);
  const upperArmAngle = torsoAngle + 180 + (equipment === 'barbell' ? 38 : -angles.upperArm);
  const forearmAngle = upperArmAngle + (equipment === 'barbell' ? 151 : -angles.elbow);
  const elbow = bone(shoulder, lengths.upperArm, upperArmAngle);
  const wrist = bone(elbow, lengths.forearm, forearmAngle);
  const backSupport = bone(bone(shoulder, 14.4, torsoAngle - 90), 5.2, torsoAngle);
  return { ankle: foot, knee, hip, shoulder, elbow, wrist, head, prop: wrist, backSupport, torsoAngle };
}

export const line = (a: Point, b: Point, width: number, role: PaletteRole): Line => ({ kind: 'line', a, b, width, role });
export const circle = (center: Point, radius: number, role: PaletteRole): Circle => ({ kind: 'circle', center, radius, role });
export const polygon = (points: Point[], role: PaletteRole): Polygon => ({ kind: 'polygon', points, role });

export function box(topLeft: Point, w: number, h: number, role: PaletteRole): Polygon {
  return polygon([topLeft, shift(topLeft, w), shift(topLeft, w, h), shift(topLeft, 0, h)], role);
}

export function shoe(at: Point, far: boolean): Shape[] {
  return [
    polygon([
      shift(at, -9, -9), shift(at, 6, -9), shift(at, 12, 0), shift(at, 22, 1),
      shift(at, 25, 6), shift(at, 25, 12), shift(at, -9, 12),
    ], 'outline'),
    box(shift(at, -5, -4), 13, 8, far ? 'slateShadow' : 'slateBase'),
    { ...box(shift(at, 3, 1), 15, 5, far ? 'slateShadow' : 'jerseyBase'), garment: 'shoe' },
    box(shift(at, -5, 7), 26, 5, far ? 'slateHighlight' : 'paleNeutral'),
  ];
}

const headRoles: Record<string, PaletteRole> = {
  '#': 'outline', h: 'hairBase', H: 'hairHighlight', b: 'headbandShadow', B: 'goldAccent', s: 'skinShadow', S: 'skinBase', L: 'skinHighlight',
};

const headPixels = [
  '..#####..',
  '.#hHHhh#.',
  '#hHHhhh#.',
  '#bbbBBB#.',
  '#hhhSLL#.',
  '#hSsL#L##',
  '.#sSSSLL#',
  '..#SSSS#.',
  '...####..',
];

export const turnedHeads = {
  30: [
    '..#####..',
    '.#hHHhh#.',
    '#hhHHhh#.',
    '#bbBBBB#.',
    '#hSSLLL#.',
    '#hS#L#L##',
    '.#sSSSLL#',
    '..#SSSS#.',
    '...####..',
  ],
  60: [
    '..#####..',
    '.#hHHHh#.',
    '#hhHHhh#.',
    '#bBBBBB#.',
    '#hSSLLL#.',
    '#h#SL#L##',
    '.#sSSSLL#',
    '..#sSSS#.',
    '...####..',
  ],
  90: [
    '..#####..',
    '.#hHHHh#.',
    '#hhHHHhh#',
    '#bBBBBBb#',
    '#sSLLLSs#',
    '#s#SLS#s#',
    '.#sSLSS#.',
    '.#sSSSs#.',
    '..#####..',
  ],
} as const;

export function faceOrigin(at: Point): Point {
  return point(Math.round((at.x - 20) / pixelSize) * pixelSize, Math.round((at.y - 22) / pixelSize) * pixelSize);
}

export function face(at: Point, pixels: readonly string[] = headPixels): Shape[] {
  const { x: left, y: top } = faceOrigin(at);
  return pixels.flatMap((row, y) => [...row].flatMap((mark, x) => mark === '.' ? [] :
    [box(point(left + x * pixelSize, top + y * pixelSize), pixelSize, pixelSize, headRoles[mark])]));
}

export function leg(hip: Point, knee: Point, ankle: Point, far: boolean): Shape[] {
  return [
    line(hip, knee, far ? 21 : 24, 'outline'),
    line(knee, ankle, far ? 16 : 19, 'outline'),
    { ...line(hip, knee, far ? 14 : 17, far ? 'slateShadow' : 'slateBase'), garment: 'bottoms' },
    { ...line(knee, ankle, far ? 9 : 12, far ? 'slateShadow' : 'slateBase'), garment: 'bottoms' },
    { ...line(shift(hip, 4), shift(knee, 4), 5, far ? 'slateShadow' : 'slateHighlight'), garment: 'bottoms' },
  ];
}

export function shortsLeg(hip: Point, knee: Point, ankle: Point, far: boolean): Shape[] {
  const hem = blendPoint(hip, knee, 0.52);
  const sock = blendPoint(knee, ankle, 0.79);
  const skin = far ? 'skinShadow' : 'skinBase';
  return [
    line(hip, knee, far ? 21 : 24, 'outline'),
    line(knee, ankle, far ? 16 : 19, 'outline'),
    line(hem, knee, far ? 14 : 17, skin),
    line(knee, sock, far ? 9 : 12, skin),
    line(sock, ankle, far ? 9 : 12, 'paleNeutral'),
    { ...line(hip, hem, far ? 14 : 17, far ? 'slateShadow' : 'slateBase'), garment: 'bottoms' },
    { ...line(shift(hip, 5), shift(hem, 5), 4, 'slateHighlight'), garment: 'bottoms' },
    ...(!far ? [line(shift(blendPoint(hem, knee, 0.28), 4), shift(blendPoint(hem, knee, 0.7), 5), 5, 'skinHighlight')] : []),
  ];
}

export function weightPlate(center: Point, radius: number, far: boolean): Shape[] {
  return [
    circle(center, radius, 'outline'),
    circle(center, radius - 4, far ? 'slateShadow' : 'plateShadow'),
    circle(shift(center, -1, -2), radius - 7, far ? 'slateBase' : 'plateBase'),
    circle(center, 3.8, far ? 'slateHighlight' : 'goldAccent'),
  ];
}

export function dumbbell(grip: Point, far: boolean, frontView = false): Shape[] {
  const drop = frontView ? 0 : 4;
  const rear = shift(grip, -11, drop);
  const front = shift(grip, 11, -drop);
  return [
    line(rear, front, 7, 'outline'),
    ...weightPlate(rear, 9, far),
    ...weightPlate(front, 9, far),
  ];
}

export function drawPose(pose: Pose, equipment: Equipment, angle: ViewAngle = 0): Shape[] {
  if (angle !== 0) return drawTurnedPose(pose, equipment, angle);
  const { back, front } = sidePoseLayers(pose, equipment);
  return [...back, ...face(pose.head), ...front];
}

export function sidePoseLayers(pose: Pose, equipment: Equipment) {
  const { ankle, knee, hip, shoulder, elbow, wrist, head, prop, torsoAngle } = pose;
  const far = (joint: Point) => shift(joint, -10);
  const farProp = equipment === 'barbell' ? shift(prop, -24, -9) : far(prop);
  const nearProp = shift(prop, 10, 4);
  const sleeve = bone(shoulder, 10, torsoAngle + 180 + (equipment === 'barbell' ? 38 : 0));
  const back = [
    box(point(85, floorY - pixelSize), 150, pixelSize, 'ground'),
    ...(equipment === 'barbell' ? weightPlate(farProp, 15, true) : dumbbell(farProp, true)),
    ...leg(far(hip), far(knee), far(ankle), true),
    ...shoe(far(ankle), true),
    ...leg(hip, knee, ankle, false),
    ...shoe(ankle, false),
    line(far(shoulder), far(elbow), 16, 'outline'),
    line(far(elbow), far(wrist), 13, 'outline'),
    line(far(shoulder), far(elbow), 10, 'skinShadow'),
    line(far(elbow), far(wrist), 8, 'skinShadow'),
    line(shoulder, bone(head, 7, torsoAngle + 180), 16, 'outline'),
    line(shoulder, bone(head, 7, torsoAngle + 180), 10, 'skinShadow'),
    line(hip, shoulder, 35, 'outline'),
    line(hip, shoulder, 27, 'jerseyShadow'),
    line(shift(bone(hip, 4, torsoAngle), 3), shift(shoulder, 3), 19, 'jerseyBase'),
    line(shift(bone(hip, 7, torsoAngle), 7), shift(shoulder, 8), 6, 'jerseyHighlight'),
  ];
  const front = [
    line(shoulder, elbow, 18, 'outline'),
    line(elbow, wrist, 15, 'outline'),
    line(shoulder, elbow, 12, 'skinBase'),
    line(elbow, wrist, 9, 'skinBase'),
    line(shift(elbow, 2, -2), shift(wrist, 2, -2), 5, 'skinHighlight'),
    line(shoulder, sleeve, 20, 'outline'),
    line(shoulder, sleeve, 13, 'jerseyHighlight'),
    ...(equipment === 'barbell'
      ? [line(farProp, nearProp, 7, 'outline'), line(farProp, nearProp, 3, 'paleNeutral'), ...weightPlate(nearProp, 15, false)]
      : dumbbell(prop, false)),
    circle(wrist, 5.5, 'outline'),
    circle(wrist, 3.5, 'skinHighlight'),
  ];
  return { back, front };
}

export function frontShoe(at: Point, shaded: boolean): Shape[] {
  return [
    polygon([shift(at, -9, -8), shift(at, 9, -8), shift(at, 14, 2),
      shift(at, 14, 12), shift(at, -14, 12), shift(at, -14, 2)], 'outline'),
    box(shift(at, -7, -4), 14, 6, shaded ? 'slateShadow' : 'slateBase'),
    { ...box(shift(at, -9, 2), 18, 5, shaded ? 'slateShadow' : 'jerseyBase'), garment: 'shoe' },
    box(shift(at, -11, 7), 22, 5, shaded ? 'slateHighlight' : 'paleNeutral'),
  ];
}

type Arm = { shoulder: Point; elbow: Point; wrist: Point };

export function drawArm({ shoulder, elbow, wrist }: Arm, shaded: boolean, showBiceps = false): Shape[] {
  const sleeve = point(shoulder.x + (elbow.x - shoulder.x) * 0.33, shoulder.y + (elbow.y - shoulder.y) * 0.33);
  return [
    line(shoulder, elbow, 18, 'outline'),
    line(shoulder, sleeve, 20, shaded ? 'jerseyShadow' : 'jerseyHighlight'),
    line(elbow, wrist, 15, 'outline'),
    line(sleeve, elbow, 10, shaded ? 'skinShadow' : 'skinBase'),
    ...(showBiceps && wrist.y < shoulder.y - 15 ? [
      line(blendPoint(shoulder, elbow, 0.48), blendPoint(shoulder, elbow, 0.68), 14, 'skinHighlight'),
    ] : []),
    line(elbow, wrist, 9, shaded ? 'skinShadow' : 'skinBase'),
  ];
}

export function drawJersey(shoulder: Point, hip: Point, front: boolean): Shape[] {
  const chest = front ? 23 : 22;
  const waist = 15;
  return [
    polygon([shift(shoulder, -chest, -5), shift(shoulder, chest, -5),
      shift(hip, waist, 9), shift(hip, -waist, 9)], 'outline'),
    polygon([shift(shoulder, -chest + 4), shift(shoulder, chest - 4),
      shift(hip, waist - 4, 5), shift(hip, -waist + 4, 5)], 'jerseyShadow'),
    polygon([shift(shoulder, -chest + 10, 2), shift(shoulder, chest - 5, 2),
      shift(hip, waist - 5, 3), shift(hip, -waist + 10, 3)], 'jerseyBase'),
    line(shift(shoulder, -11, 4), shift(shoulder, 9, 4), 4, 'jerseyHighlight'),
  ];
}

export function projectView(angle: ViewAngle) {
  // The side view offsets overlapping limbs slightly so the rear equipment reads at pixel scale.
  const factors = { 0: [1, -0.22], 30: [Math.sqrt(3) / 2, -0.5], 60: [0.5, -Math.sqrt(3) / 2], 90: [0, 1] };
  const [forward, across] = factors[angle];
  return (p: Point, depth = 0) => point(ankle.x + (p.x - ankle.x) * forward + depth * across, p.y);
}

function drawTurnedPose(pose: Pose, equipment: Equipment, angle: Exclude<ViewAngle, 0>): Shape[] {
  const { back, front, head } = turnedPoseLayers(pose, equipment, angle);
  return [...back, ...face(head, turnedHeads[angle]), ...front];
}

function blendPoint(from: Point, to: Point, amount: number): Point {
  return shift(from, (to.x - from.x) * amount, (to.y - from.y) * amount);
}

function turnedArm(pose: Pose, project: ReturnType<typeof projectView>, side: -1 | 1, equipment: Equipment | 'none'): Arm {
  const loaded = equipment === 'barbell';
  const raised = equipment === 'none' ? Math.max(0, pose.shoulder.y - pose.wrist.y) : 0;
  return {
    shoulder: project(pose.shoulder, 17 * side),
    elbow: project(pose.elbow, ((loaded ? 22 : 18) + raised * 0.25) * side),
    wrist: project(pose.wrist, ((loaded ? 30 : 20) + raised * 0.5) * side),
  };
}

function drawKettlebell(grip: Point, pitch: number): Shape[] {
  const radians = pitch * Math.PI / 180;
  const at = ([x, y]: readonly number[]) => shift(grip, x * Math.cos(radians) - y * Math.sin(radians),
    x * Math.sin(radians) + y * Math.cos(radians));
  const handle = [[-9, 12], [-9, 2], [-5, -3], [6, -3], [10, 2], [10, 12]].map(at);
  const rim = (width: number, role: PaletteRole) => handle.slice(1).map((end, index) => line(handle[index], end, width, role));
  return [
    ...rim(8, 'outline'), ...rim(4.5, 'slateHighlight'),
    polygon([[-8, 9], [8, 9], [14, 14], [17, 21], [15, 30], [11, 35], [-11, 35], [-16, 30], [-17, 21], [-14, 14]].map(at), 'outline'),
    polygon([[-8, 13], [7, 13], [12, 17], [13, 24], [9, 31], [-10, 31], [-13, 26], [-13, 18]].map(at), 'plateShadow'),
    polygon([[-8, 13], [6, 13], [10, 16], [10, 25], [-9, 25], [-12, 22], [-11, 16]].map(at), 'plateBase'),
    line(at([-7, 17]), at([1, 16]), 4, 'headbandShadow'),
  ];
}

export function drawReactionPose(
  pose: Pose, farPose: Pose, equipment: ReactionEquipment, motion: Record<Motion, number>, angle: ViewAngle, mirrorLook = false,
): Shape[] {
  const { headDropPx, swipe, medalLift } = motion;
  const project = projectView(angle);
  const dipped = { ...pose, head: shift(pose.head, 0, headDropPx * pixelSize) };
  const head = project(dipped.head);
  const left = turnedArm(pose, project, 1, 'none');
  const right = turnedArm(farPose, project, -1, 'none');
  const ribbon: Shape[] = [];
  const props: Shape[] = [];

  if (equipment === 'phone') {
    left.wrist = project(pose.wrist, 14);
    const phone = shift(left.wrist, -8, -23);
    const rightSide = angle === 90 ? -1 : 1;
    const touch = point(phone.x + (rightSide === 1 ? 11 : 5),
      Math.max(phone.y + 6, Math.min(phone.y + 20, right.wrist.y - 2)));
    right.wrist = blendPoint(right.wrist, shift(touch, rightSide * 10, 2), swipe);
    props.push(box(phone, 16, 25, 'outline'), box(shift(phone, 4, 4), 8, 16, 'slateHighlight'));
    if (swipe > 0) {
      const fingertip = blendPoint(right.wrist, touch, swipe);
      props.push(line(right.wrist, fingertip, 7, 'outline'), line(right.wrist, fingertip, 5, 'skinHighlight'));
    }
  }

  if (equipment === 'medal') {
    const chest = bone(pose.shoulder, 19, pose.torsoAngle + 180);
    const knot = project(shift(chest, 16));
    const mouth = shift(faceOrigin(head), angle === 90 ? 22.5 : 37.5, 36);
    const grab = 0.25;
    const lift = Math.max(0, (medalLift - grab) / (1 - grab));
    const medal = blendPoint(shift(knot, 0, 7), shift(mouth, angle === 90 ? 0 : 5, 6), lift);
    left.wrist = blendPoint(left.wrist, shift(medal, angle === 90 ? 8 : -8, 7), Math.min(1, medalLift / grab));
    const pin = shift(medal, 0, -7);
    for (const collar of [shift(knot, -8, -17), shift(knot, 7, -17)]) {
      ribbon.push(line(collar, pin, 5, 'outline'), line(collar, pin, 3, 'paleNeutral'));
    }
    if (lift >= 0.8) props.push(line(shift(mouth, -4, -2), shift(mouth, 2, -2), 7, 'outline'));
    props.push(circle(medal, 9, 'outline'), circle(medal, 6.5, 'goldAccent'),
      box(shift(medal, -3, -5), 5, 5, 'paleNeutral'));
  }

  const bell = equipment === 'kettlebell';
  if (bell) {
    left.wrist = project(pose.wrist, 7);
    right.wrist = project(farPose.wrist, -7);
    props.push(...drawKettlebell(blendPoint(left.wrist, right.wrist, 0.5),
      motion.bellPitch * Math.cos(angle * Math.PI / 180)));
  }

  const { back, front } = turnedPoseLayers(dipped, 'none', angle, { near: left, far: right }, mirrorLook);
  return [
    box(point(85, floorY - pixelSize), 150, pixelSize, 'ground'),
    ...back,
    ...ribbon,
    ...face(head, angle === 0 ? headPixels : turnedHeads[angle]),
    ...(bell ? [...front.slice(0, -4), ...props, ...front.slice(-4)] : [...front, ...props]),
  ];
}

function turnedPoseLayers(pose: Pose, equipment: Equipment | 'none', angle: ViewAngle, arms?: { near: Arm; far: Arm }, mirrorLook = false) {
  const front = angle === 90;
  const project = projectView(angle);
  const { hip, knee, shoulder, head, prop } = pose;
  const loaded = equipment === 'barbell';
  const kneeSpread = equipment === 'none'
    ? (hip.y - pose.ankle.y + lengths.shin + lengths.thigh) * 0.4
    : 0;
  const drawLeg = mirrorLook ? shortsLeg : leg;
  const legAt = (side: -1 | 1, shaded: boolean): Shape[] => {
    const foot = project(pose.ankle, 18 * side);
    return [
      ...drawLeg(project(hip, 12 * side), project(knee, (18 + kneeSpread) * side), foot, shaded),
      ...(angle <= 30 ? shoe(foot, shaded) : frontShoe(foot, shaded)),
    ];
  };
  const grip = (at: Point, shaded: boolean): Shape[] => [
    circle(at, 5.5, 'outline'),
    circle(at, 3.5, shaded ? 'skinShadow' : 'skinHighlight'),
  ];
  const farArm = arms?.far ?? turnedArm(pose, project, -1, equipment);
  const nearArm = arms?.near ?? turnedArm(pose, project, 1, equipment);
  const barHalfSpan = 76;
  const farPlate = project(prop, -barHalfSpan);
  const nearPlate = project(prop, barHalfSpan);
  const back = [
    ...(equipment === 'none' ? [] : [box(point(85, floorY - pixelSize), 150, pixelSize, 'ground')]),
    ...(loaded ? [
      line(farPlate, nearPlate, 7, 'outline'),
      line(farPlate, nearPlate, 3, 'slateHighlight'),
      ...(!front ? weightPlate(farPlate, 13, true) : []),
    ] : []),
    ...legAt(-1, !front),
    ...legAt(1, false),
    ...(!front ? [...drawArm(farArm, true), ...(loaded ? grip(farArm.wrist, true) : [])] : []),
    line(project(shoulder), project(head), 12, 'skinShadow'),
    ...drawJersey(project(shoulder), project(hip), front),
  ];
  const foreground = [
    ...(front ? drawArm(farArm, false) : []),
    ...drawArm(nearArm, false, mirrorLook),
    ...(loaded
      ? [...(front ? weightPlate(farPlate, 13, false) : []), ...weightPlate(nearPlate, 13, false)]
      : equipment === 'dumbbells' ? [...dumbbell(farArm.wrist, !front, front), ...dumbbell(nearArm.wrist, false, front)] : []),
    ...(front || !loaded ? grip(farArm.wrist, !front) : []),
    ...grip(nearArm.wrist, false),
  ];
  return { back, front: foreground, head: project(head) };
}

export type SpacePoint = Point & { depth: number };
export type SpatialArm = Record<keyof Arm, SpacePoint>;

const benchTilt = -60;
const benchAnkle = point(208, 218);
const benchKnee = bone(benchAnkle, lengths.shin, 0);
const benchHip = bone(benchKnee, lengths.thigh, -90);
const benchShoulder = bone(benchHip, lengths.torso, benchTilt);
const benchHead = bone(benchShoulder, lengths.head, benchTilt);
const seat = shift(benchHip, 4, 15);
const backPad = bone(seat, 87, benchTilt);

function pressArm(side: -1 | 1, pressDeg: number): SpatialArm {
  const elevation = pressDeg * Math.PI / 180;
  const reach = Math.cos(elevation);
  const rise = Math.sin(elevation);
  const shoulder = { ...benchShoulder, depth: 19 * side };
  const elbow = {
    ...shift(shoulder, 21 * reach, -lengths.upperArm * rise),
    depth: shoulder.depth + side * Math.sqrt(lengths.upperArm ** 2 - 21 ** 2) * reach,
  };
  const forearmTilt = Math.max(0, rise) * 5 * Math.PI / 180;
  const wrist = {
    ...shift(elbow, 0, -lengths.forearm * Math.cos(forearmTilt)),
    depth: elbow.depth - side * lengths.forearm * Math.sin(forearmTilt),
  };
  return { shoulder, elbow, wrist };
}

function drawBench(project: ReturnType<typeof projectView>, angle: ViewAngle): Shape[] {
  const rearFoot = point(106, floorY - 5);
  const frontFoot = point(183, floorY - 6);
  const seatEnd = shift(seat, 28);
  const padWidth = angle < 60 ? 15 : 30;
  return [
    line(project(rearFoot), project(frontFoot), 9, 'outline'),
    line(project(rearFoot, -23), project(rearFoot, 23), 8, 'outline'),
    line(project(frontFoot, -23), project(frontFoot, 23), 8, 'outline'),
    line(project(rearFoot), project(shift(seat, -35, -10)), 10, 'outline'),
    line(project(frontFoot), project(seat), 11, 'outline'),
    line(project(frontFoot), project(seat), 5, 'slateHighlight'),
    line(project(backPad), project(seat), padWidth, 'outline'),
    line(project(backPad), project(seat), padWidth - 7, 'slateShadow'),
    line(project(seat), project(seatEnd), 12, 'outline'),
    line(project(seat), project(seatEnd), 5, 'slateHighlight'),
  ];
}

export function inclinePressLayers(pressDeg: number, angle: ViewAngle) {
  const project = projectView(angle);
  const legs = (side: -1 | 1, shaded: boolean): Shape[] => {
    const foot = project(benchAnkle, 22 * side);
    return [
      ...leg(project(benchHip, 12 * side), project(benchKnee, 22 * side), foot, shaded),
      ...(angle < 60 ? shoe(foot, shaded) : frontShoe(foot, shaded)),
    ];
  };
  const far = pressArm(-1, pressDeg);
  const near = pressArm(1, pressDeg);
  const arms = (arm: SpatialArm, shaded: boolean): Shape[] => {
    const shoulder = project(arm.shoulder, arm.shoulder.depth);
    const elbow = project(arm.elbow, arm.elbow.depth);
    const wrist = project(arm.wrist, arm.wrist.depth);
    return [
      ...drawArm({ shoulder, elbow, wrist }, shaded),
      ...dumbbell(wrist, shaded, angle >= 60),
      circle(wrist, 4.5, shaded ? 'skinShadow' : 'skinHighlight'),
    ];
  };
  const hip = project(benchHip);
  const shoulder = project(benchShoulder);
  const head = project(benchHead);
  const front = angle === 90;
  const back = [
    box(point(60, floorY - pixelSize), 190, pixelSize, 'ground'),
    ...drawBench(project, angle),
    ...legs(-1, !front),
    ...legs(1, false),
    ...(angle < 60 ? arms(far, true) : []),
    line(shoulder, head, 14, 'skinShadow'),
    ...(angle === 0 ? [
      line(hip, shoulder, 34, 'outline'),
      line(hip, shoulder, 25, 'jerseyShadow'),
      line(shift(hip, 1, -4), shift(shoulder, 1, -4), 15, 'jerseyBase'),
    ] : drawJersey(shoulder, hip, front)),
  ];
  const frontLayers = [
    ...(angle >= 60 ? arms(far, !front) : []),
    ...arms(near, false),
  ];
  return { back, front: frontLayers, head, hip, far, near, wrists: [project(far.wrist, far.wrist.depth), project(near.wrist, near.wrist.depth)] };
}

export function inclinePressFrame(pressDeg: number, angle: ViewAngle) {
  const { back, front, head, far, near } = inclinePressLayers(pressDeg, angle);
  const shapes = [...back, ...face(head, angle === 0 ? headPixels : turnedHeads[angle]), ...front];
  return { shapes, issues: [...validateDrawing(shapes), ...validateArmLengths(far), ...validateArmLengths(near)] };
}

const flatShoulder = point(115, 156);
const flatHip = shift(flatShoulder, lengths.torso);
const flatHead = shift(flatShoulder, -lengths.head - 5, -1);
const hookedAnkle = point(259, 170);
const bentKnee = point(221, 134);
const pulley = point(27, 48);

function facePullArm(side: -1 | 1, pullDeg: number): SpatialArm {
  const flare = pullDeg * Math.PI / 180;
  const upperReach = Math.sqrt(lengths.upperArm ** 2 - 10 ** 2);
  const forearmReach = Math.sqrt(lengths.forearm ** 2 - 9 ** 2);
  const forearmTilt = (22 + pullDeg * 0.25) * Math.PI / 180;
  const shoulder = { ...flatShoulder, depth: 19 * side };
  const elbow = {
    ...shift(shoulder, -10, -upperReach * Math.cos(flare)),
    depth: shoulder.depth + side * upperReach * Math.sin(flare),
  };
  const wrist = {
    ...shift(elbow, -forearmReach * Math.sin(forearmTilt), -forearmReach * Math.cos(forearmTilt)),
    depth: elbow.depth - side * 9,
  };
  return { shoulder, elbow, wrist };
}

export function flatBench(project: ReturnType<typeof projectView>): Shape[] {
  const pad = (depth: number) => [project(point(58, 177), depth), project(point(253, 177), depth)] as const;
  const [farHead, farFoot] = pad(-23);
  const [nearHead, nearFoot] = pad(23);
  const legs = [80, 231].flatMap(x => {
    const bottom = point(project(point(x, 0)).x, floorY - 5);
    return [
      line(project(point(x, 182)), bottom, 10, 'outline'),
      line(shift(bottom, -17), shift(bottom, 17), 8, 'outline'),
      line(shift(bottom, -13, -1), shift(bottom, 13, -1), 5, 'slateHighlight'),
    ];
  });
  return [
    ...legs,
    polygon([farHead, farFoot, nearFoot, nearHead], 'slateBase'),
    line(farHead, farFoot, 8, 'slateShadow'),
    line(nearHead, nearFoot, 11, 'outline'),
    line(shift(nearHead, 0, -2), shift(nearFoot, 0, -2), 5, 'slateHighlight'),
  ];
}

export function rotateArtwork(shapes: Shape[], around: Point, degrees: number): Shape[] {
  const radians = degrees * Math.PI / 180;
  const cosine = Math.cos(radians);
  const sine = Math.sin(radians);
  return shapes.map(shape => {
    if (shape.kind !== 'polygon') return shape;
    return {
      ...shape,
      points: shape.points.map(p => {
        const x = p.x - around.x;
        const y = p.y - around.y;
        return shift(around, x * cosine - y * sine, x * sine + y * cosine);
      }),
    };
  });
}

export function lyingHead(head: Point, angle: ViewAngle): Shape[] {
  if (angle === 90) return face(head, turnedHeads[90]);
  return rotateArtwork(face(head, angle === 0 ? headPixels : turnedHeads[angle]), head, -90);
}

export function facePullLayers(pullDeg: number, angle: ViewAngle) {
  const sideView = projectView(angle);
  const project = (p: Point, depth = 0) =>
    sideView(shift(p, 0, (p.x - 160) * angle / 360 + depth * (90 - angle) / 600), depth);
  const projectJoint = (p: SpacePoint) => project(p, p.depth);
  const far = facePullArm(-1, pullDeg);
  const near = facePullArm(1, pullDeg);
  const shoulder = project(flatShoulder);
  const hip = project(flatHip);
  const head = project(flatHead);
  const anchor = project(pulley);
  const towerTop = shift(anchor, -29 * angle / 90);
  const towerFoot = point(towerTop.x, floorY - 5);
  const wrist = near.wrist;
  // Project the rope junction from the bisector so both branches keep the same length.
  const ropeReach = Math.sqrt(42 ** 2 - wrist.depth ** 2);
  const junction = project(blendPoint(wrist, pulley, ropeReach / distance(wrist, pulley)));
  const drawLeg = (side: -1 | 1) => {
    const foot = project(hookedAnkle, side * 18);
    const shaded = side === -1;
    return [
      ...shortsLeg(project(flatHip, side * 12), project(bentKnee, side * 19), foot, shaded),
      ...(angle < 60 ? rotateArtwork(shoe(foot, shaded), foot, -18) : frontShoe(foot, shaded)),
    ];
  };
  const drawGrip = (arm: SpatialArm, shaded: boolean): Shape[] => {
    const at = projectJoint(arm.wrist);
    return [
      ...drawArm({ shoulder: projectJoint(arm.shoulder), elbow: projectJoint(arm.elbow), wrist: at }, shaded),
      line(junction, at, 6, 'outline'),
      circle(at, 6, 'outline'),
      circle(at, 4, shaded ? 'skinShadow' : 'skinHighlight'),
    ];
  };
  const body = [
    box(point(12, floorY - 5), 294, 5, 'ground'),
    line(towerTop, towerFoot, 9, 'outline'),
    line(shift(towerTop, 1), shift(towerFoot, 1), 4, 'slateHighlight'),
    line(towerTop, anchor, 8, 'outline'),
    line(shift(towerFoot, -10), shift(towerFoot, 18), 8, 'outline'),
    ...flatBench(project),
    ...drawLeg(-1),
    ...drawLeg(1),
    ...drawGrip(far, angle !== 90),
    line(shoulder, head, 13, 'skinShadow'),
    line(hip, shoulder, 34, 'outline'),
    line(hip, shoulder, 25, 'jerseyShadow'),
    line(shift(hip, 0, -4), shift(shoulder, 0, -4), 15, 'jerseyBase'),
  ];
  const front = [
    ...drawGrip(near, false),
    line(anchor, junction, 5, 'slateHighlight'),
    circle(junction, 4, 'outline'),
    circle(anchor, 9, 'outline'),
    circle(anchor, 5, 'slateHighlight'),
  ];
  return { body, head, front, hip, wrists: [projectJoint(far.wrist), projectJoint(near.wrist)], far, near };
}

export function lyingFacePullFrame(pullDeg: number, angle: ViewAngle) {
  const { body, head, front, far, near } = facePullLayers(pullDeg, angle);
  const shapes = [...body, ...lyingHead(head, angle), ...front];
  return { shapes, issues: [...validateDrawing(shapes), ...validateArmLengths(far), ...validateArmLengths(near)] };
}

export function validateArmLengths({ shoulder, elbow, wrist }: SpatialArm): string[] {
  const upper = Math.hypot(distance(shoulder, elbow), shoulder.depth - elbow.depth);
  const lower = Math.hypot(distance(elbow, wrist), elbow.depth - wrist.depth);
  const issues: string[] = [];
  if (Math.abs(upper - lengths.upperArm) > tolerance) issues.push('upperArm length changed');
  if (Math.abs(lower - lengths.forearm) > tolerance) issues.push('forearm length changed');
  return issues;
}

const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);

export function shapeBounds(shape: Shape): [number, number, number, number] {
  switch (shape.kind) {
    case 'circle':
      return [shape.center.x - shape.radius, shape.center.y - shape.radius,
        shape.center.x + shape.radius, shape.center.y + shape.radius];
    case 'line': {
      const pad = shape.width / 2;
      return [Math.min(shape.a.x, shape.b.x) - pad, Math.min(shape.a.y, shape.b.y) - pad,
        Math.max(shape.a.x, shape.b.x) + pad, Math.max(shape.a.y, shape.b.y) + pad];
    }
    case 'polygon':
      return [Math.min(...shape.points.map(p => p.x)), Math.min(...shape.points.map(p => p.y)),
        Math.max(...shape.points.map(p => p.x)), Math.max(...shape.points.map(p => p.y))];
  }
}

export function validateFrame(pose: Pose, shapes: Shape[], equipment: Equipment | 'none', liftPx = 0): string[] {
  const issues: string[] = [];
  const links = [
    ['shin', pose.ankle, pose.knee],
    ['thigh', pose.knee, pose.hip],
    ['torso', pose.hip, pose.shoulder],
    ['upperArm', pose.shoulder, pose.elbow],
    ['forearm', pose.elbow, pose.wrist],
    ['head', pose.shoulder, pose.head],
  ] as const;
  for (const [name, a, b] of links) {
    if (!(Math.abs(distance(a, b) - lengths[name]) <= tolerance)) issues.push(name + ' length changed');
  }
  if (distance(pose.ankle, shift(ankle, 0, -liftPx * pixelSize)) > tolerance) {
    issues.push(liftPx === 0 ? 'planted ankle moved' : 'airborne ankle moved outside the jump path');
  }
  if (equipment !== 'none' && distance(pose.prop, pose.wrist) > tolerance) issues.push('equipment detached from the grip');
  if (equipment === 'barbell') {
    if (distance(pose.prop, pose.backSupport) > 0.5) issues.push('barbell detached from the upper-back support');
    if (pose.prop.x < ankle.x - 9 || pose.prop.x > ankle.x + 25) issues.push('barbell moved outside the support foot');
  }
  return issues.concat(validateDrawing(shapes));
}

export function validateDrawing(shapes: Shape[]): string[] {
  const issues: string[] = [];
  shapes.forEach((shape, index) => {
    const [left, top, right, bottom] = shapeBounds(shape);
    if (![left, top, right, bottom].every(Number.isFinite) ||
        left < 0 || top < 0 || right > width || bottom > height) {
      issues.push('shape ' + (index + 1) + ' including stroke exceeds the SVG viewport');
    }
    if (bottom > floorY) issues.push('shape ' + (index + 1) + ' penetrates the floor');
  });
  return issues;
}
