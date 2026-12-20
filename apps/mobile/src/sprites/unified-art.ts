import { angledEquipment, hangingRack, hangingSpan } from './angled-equipment';
import { LANDMINE_PIVOT } from './clips-free';
import { PROPORTIONS, rigResolution, type SpriteCharacter, type UnifiedLook } from './character';
import { buildRamps, type Material, type Ramps } from './palette';
import { headwear, portraitRows } from './portraits';
import { drawSunk, finishPose, SPRITE_GRID, type SpriteFrame, type SpriteLook } from './raster';
import { along, shifted } from './raster-body';
import { Canvas, paint, type Cell } from './raster-canvas';
import { bolts, CHROME, drawEquipment, NOTHING, part, STEEL, type Equipment } from './raster-equipment';
import { headOf, paintPixelHead } from './raster-head';
import { dumbbell, equipmentOf, farWrist } from './raster-held';
import { legRoller, machineLeg } from './raster-scenery';
import { capsule, disc, flat, paintLayer, type Shape, type Tone } from './raster-shapes';
import { farPoint, type Keyframe, type Point } from './rig';
import type { SpriteAnimation } from './animations';
import { solveSkeleton, type Skeleton } from './unified-skeleton';

type Look = SpriteLook & UnifiedLook;

export function unifiedRamps(character: SpriteCharacter): Ramps {
  const ramps = buildRamps(character);
  return {
    ...ramps,
    bar: ['#bec7da', '#7986ab', '#555b84', '#242337'],
    plate: ['#7986ab', '#555b84', '#383856', '#242337'],
    bench: ['#e58d66', '#d36850', '#843f4c', '#242337'],
    shoe: ['#f1e0ba', '#555b84', '#383856', '#242337'],
    floor: ['#bfc9c1', '#bfc9c1', '#bfc9c1', '#bfc9c1'],
  };
}

const ink = flat('plate', 3);
const material = (m: Material, far = false): Tone => far ? flat(m, 2) : { m, lit: 0, core: 1, shade: 2 };
const layer = (canvas: Canvas, tone: Tone, ...shapes: Shape[]) => paintLayer(canvas, { shapes, tone });
const offset = ([x, y]: Point, dx: number, dy: number): Point => [x + dx, y + dy];

// The final pass outlines the whole silhouette. Leave internal joints clear
// on the smallest grid, where a second outline can hide most of a limb.
function contour(canvas: Canvas, ...shapes: Shape[]) {
  if (canvas.scale > 1) layer(canvas, ink, ...shapes);
}

function leg(canvas: Canvas, body: Skeleton, look: Look, far: boolean) {
  const { pose, pelvis } = body;
  const compact = look.build === 'boga';
  const hip = shifted(pose.hip, far ? -pelvis : pelvis);
  const knee = far ? farPoint(pose, 'knee') : pose.knee;
  const ankle = far ? farPoint(pose, 'ankle') : pose.ankle;
  const toe = far ? farPoint(pose, 'toe') : pose.toe;
  const hem = along(hip, knee, compact ? 0.94 : 0.54);
  const sock = along(knee, ankle, 0.78);
  const width = (compact ? 3.2 : 2.4) * ((look.proportions?.legWidth ?? 100) / 100);
  contour(canvas, capsule(hip, knee, width + 0.8), capsule(knee, ankle, width + 0.15));
  layer(canvas, material('skin', far), capsule(hem, knee, width), capsule(knee, ankle, width - 0.65));
  layer(canvas, material('bottoms', far), capsule(hip, hem, width + 0.1));
  if (!compact) layer(canvas, flat('shoe', far ? 1 : 0), capsule(sock, ankle, width - 0.6));
  layer(canvas, ink, capsule(ankle, toe, 2.3));
  layer(canvas, material('shoe', far), capsule(ankle, toe, 1.4));
  if (!compact) layer(canvas, flat('shoe', far ? 1 : 0), capsule(offset(ankle, 0, 0.5), offset(toe, 0, 0.5), 0.55));
}

function arm(canvas: Canvas, body: Skeleton, look: Look, far: boolean) {
  const { pose, shoulder, turn } = body;
  if (far && !pose.far?.hand && !pose.far?.elb) return;
  const joint = shifted(pose.neck, far ? -shoulder : shoulder);
  const elbow = far ? farPoint(pose, 'elb') : pose.elb;
  const hand = far ? farPoint(pose, 'hand') : pose.hand;
  // At 32px give the skin a share of the former outline so a bent arm
  // still reads as a continuous shape below the sleeve.
  const small = canvas.scale === 1;
  const sleeve = along(joint, elbow, small ? 0.2 : 0.36);
  const shaded = far && turn < 70;
  const width = (look.build === 'boga' ? 2.35 : 1.45) * ((look.proportions?.armWidth ?? 100) / 100);
  contour(canvas, capsule(joint, elbow, width + 0.9), capsule(elbow, hand, width + 0.8));
  const armWidth = small ? width + 0.45 : width;
  layer(canvas, material('skin', shaded), capsule(sleeve, elbow, armWidth), capsule(elbow, hand, armWidth - 0.2));
  layer(canvas, material('top', shaded), capsule(joint, sleeve, width + 0.45));
  if (far && look.accessory === 'wraps') layer(canvas, material('acc'), capsule(along(elbow, hand, 0.75), hand, width));
  layer(canvas, material('skin', shaded), disc(hand, 0.82));
}

function torso(canvas: Canvas, body: Skeleton, look: Look) {
  const { neck, hip, head } = body.pose;
  const width = (look.build === 'boga' ? 4.8 : 3.6) * ((look.proportions?.torsoWidth ?? 100) / 100) + Math.abs(body.shoulder) * 0.6;
  layer(canvas, flat('skin', 2), capsule(neck, head, 1.65));
  const seam = along(hip, neck, 0.18);
  contour(canvas, capsule(seam, neck, width + 0.95));
  layer(canvas, material('top'), capsule(seam, neck, width));
  const span = width * 0.36;
  const angle = Math.atan2(neck[0] - hip[0], hip[1] - neck[1]);
  const across = (at: Point, t: number) => offset(at, t * Math.cos(angle), t * Math.sin(angle));
  layer(canvas, material('bottoms'), capsule(across(hip, -span), across(hip, span), 2.1));
  if (look.accessory === 'belt') {
    const waist = along(hip, neck, 0.19);
    layer(canvas, material('acc'), capsule(across(waist, -span), across(waist, span), 1.65));
    layer(canvas, flat('bar', 0), disc(across(waist, span * 0.65), 0.57));
  }
}

const marks: Record<string, Cell> = {
  '#': paint('plate', 3, true), h: paint('hair', 1, true), H: paint('hair', 0, true),
  b: paint('acc', 2, true), B: paint('acc', 1, true),
  L: paint('skin', 0, true), S: paint('skin', 1, true), s: paint('skin', 2, true),
};

// If the outer eye would have zero width, move both eyes one column inward.
function eyeRow(turn: number, detail: number, closed: boolean, normal: string) {
  if (turn > 65 && Math.round(2 * detail) === Math.round(3 * detail)) {
    return closed ? '#ss###ss#' : '#ss#L#ss#';
  }
  if (!closed) return normal;
  return turn > 65 ? '#s##L##s#' : turn > 20 ? '#h##L####' : '#hSs###L#';
}

function portrait(canvas: Canvas, body: Skeleton, look: Look, fx: Keyframe['fx']) {
  const head = headOf(canvas, body.pose);
  head.size = (look.proportions?.head ?? 100) / 100;
  if (look.build === 'boga' && body.turn < 20) {
    paintPixelHead(canvas, head, fx, look);
    return false;
  }
  const rows = portraitRows(look.hairStyle, body.turn > 65 ? 90 : body.turn > 45 ? 60 : body.turn > 20 ? 30 : 0);
  const hat = look.accessory === 'cap' || look.accessory === 'headband' ? headwear[look.accessory] : [];
  const step = (look.build === 'boga' ? 1.55 : 1.23) * head.size;
  const stamp = (pixels: readonly string[], dx: number, dy: number) => pixels.forEach((row, y) => {
    [...row].forEach((key, x) => {
      let cell = marks[key];
      if (!cell) return;
      if (fx.red && cell.m === 'skin') cell = paint('flush', cell.l, true);
      const [hx, hy] = head.at;
      const dot = (col: number, line: number) => head.turn([hx + (col + dx) * step / 2, hy + (line + dy) * step / 2]);
      const a = dot(x, y);
      const b = dot(x + 1, y + 1);
      for (let j = Math.round(Math.min(a[1], b[1]) * canvas.scale); j < Math.round(Math.max(a[1], b[1]) * canvas.scale); j++) {
        for (let i = Math.round(Math.min(a[0], b[0]) * canvas.scale); i < Math.round(Math.max(a[0], b[0]) * canvas.scale); i++) canvas.dot(i, j, cell);
      }
    });
  });
  if (look.hairStyle === 'ponytail') stamp(['..###', '.#Hh#', '#Hhh#', '#hh#.', '.##..'], -7, -1);
  const closed = fx.eyes === 'closed' || fx.eyes === 'flat';
  const detail = step * canvas.scale / 2;
  rows[5] = eyeRow(body.turn, detail, closed, rows[5]);
  stamp(rows, -4, -4);
  stamp(hat, -4, -4);
  // Below three quarters of a pixel per detail the eye row rounds away.
  // Leave a skin pixel between the open eye and the outline in profile.
  if (detail < 0.75) {
    const [hx, hy] = head.at;
    const eyes = body.turn > 65 ? [-1, 1] : [0];
    for (const dx of eyes) canvas.set(...head.turn([hx + dx, hy]), marks['#']);
    if (closed) canvas.set(...head.turn([hx + (body.turn > 65 ? 0 : 1), hy]), marks['#']);
  }
  return true;
}

function pullupRack(view: UnifiedLook['view']): Equipment {
  const posts = view === 'auto' ? [4, 27] : [25];
  const beam = view === 'auto' ? posts[0] : 15.5;
  return {
    parts: [
      ...posts.map(x => part('upright', STEEL, [capsule([x, 6], [x, 29], 1.35), capsule([x - 2, 29], [x + 2, 29], 1.4)],
        bolts([x, 27.5]))),
      part('pullup-bar', CHROME, [capsule([beam, 6], [posts.at(-1)!, 6], 1.15)], bolts(...posts.map((x): Point => [x, 6]))),
    ],
  };
}

// The side-view machine uses a pivoting arm and a pad above the shoe.
// Keep the same knee, release and parked positions as the BoGa exit.
function extensionMachine(body: Skeleton, fx: Keyframe['fx'], legLength: number, scale: number): Equipment {
  const legs = machineLeg(body.pose, fx, 'leg-extension', legLength);
  const ankle = along(legs.knee, legs.ankle, 0.77);
  const roller = legRoller({ ...legs, ankle }, 'leg-extension');
  const stack = 22 - (20 + 7 * legLength - legs.ankle[1]) * 0.85;
  const frame = material('plate');
  const pad = scale === 1 ? flat('bench', 2) : frame;
  const supports = scale === 1 ? [capsule([13, 22], [13, 29], 1.5)]
    : [capsule([8, 29], [17, 22], 1.25), capsule([17, 29], [10, 22], 1.25)];
  return {
    parts: [
      part('upright', STEEL, [capsule([4, 12], [4, 29], 1.6), capsule([4, 12], [8, 12], 1.3)], bolts([4, 12])),
      part('guide-rod', CHROME, [capsule([6, 13], [6, 28], 0.85)]),
      ...Array.from({ length: 5 }, (_, i) => part('stack-plate', frame,
        [capsule([4.5, stack + i * 1.25], [7.5, stack + i * 1.25], 1.1)])),
      part('rail', STEEL, [capsule([4, 29], [20, 29], 1.2)]),
      part('bench-leg', STEEL, supports, bolts([13, 25])),
      part('bench-pad', pad, [capsule([8, 12], [9, 22], 2.1), capsule([9, 22], [18, 22], 2.1)]),
      part('machine-arm', STEEL, [capsule(legs.knee, roller, 1.5)], bolts(legs.knee)),
      part('roller', material(fx.gold ? 'gold' : 'plate'), [disc(roller, 1.35)], bolts(roller)),
    ],
  };
}

function hangingGrip(canvas: Canvas, body: Skeleton, fx: Keyframe['fx'], angle: number) {
  if (!body.turn || (fx.scene !== 'pullup' && fx.scene !== 'weighted-pullup')) return;
  const { left, right } = hangingSpan(angle);
  const from: Point = [left, 6];
  const to: Point = [right, 6];
  layer(canvas, ink, capsule(from, to, 1.9));
  layer(canvas, CHROME, capsule(from, to, 1.15));
  for (const hand of [farPoint(body.pose, 'hand'), body.pose.hand]) {
    if (Math.abs(hand[1] - 6) > 0.5) continue;
    contour(canvas, disc(hand, 1.2));
    layer(canvas, material('skin'), disc(hand, 0.92));
  }
}

function barbell(canvas: Canvas, bar: NonNullable<Skeleton['bar']>, gold: boolean, angle = 0, nearOnly = false) {
  const { centre, radius, span, tilt = 0 } = bar;
  const left = offset(centre, -span, -tilt);
  const right = offset(centre, span, tilt);
  if (!nearOnly) {
    layer(canvas, ink, capsule(left, right, 1.5));
    layer(canvas, CHROME, capsule(left, right, 0.7));
  }
  const ends = nearOnly ? [left] : [right, left];
  // As the bar turns across the screen the two plates become edge-on.
  if (angle > 30) {
    const width = Math.max(1.15, radius * Math.cos(angle * Math.PI / 180));
    for (const end of ends) {
      const top = offset(end, 0, width - radius);
      const bottom = offset(end, 0, radius - width);
      layer(canvas, ink, capsule(top, bottom, width * 2));
      layer(canvas, material(gold ? 'gold' : 'plate'), capsule(top, bottom, width * 2 - 1.25));
      layer(canvas, CHROME, disc(end, 0.55));
    }
    return;
  }
  if (canvas.scale < 2) {
    // The two hubs overlap in profile. Show the plate face once at the grip.
    for (const end of span < radius ? [centre] : ends) {
      layer(canvas, ink, disc(end, radius));
      layer(canvas, material(gold ? 'gold' : 'plate'), disc(end, radius - 0.75 / canvas.scale));
      layer(canvas, flat('bar', 0), disc(end, 0.55));
    }
    return;
  }
  for (const end of ends) {
    const m = gold ? 'gold' : end === left ? 'bench' : 'plate';
    layer(canvas, ink, disc(end, radius));
    layer(canvas, material(m), disc(end, radius - 0.55));
    layer(canvas, flat(m, 2), disc(end, radius - 1.3));
    layer(canvas, flat(m, 1), disc(end, radius - 1.75));
    layer(canvas, flat('gold', 0), disc(end, 0.55));
  }
}

function handProp(canvas: Canvas, body: Skeleton, fx: Keyframe['fx'], far: boolean) {
  const { pose } = body;
  const hand = far ? farPoint(pose, 'hand') : pose.hand;
  const metal = fx.gold ? 'gold' : 'plate';
  if (fx.prop === 'dumbbells') drawEquipment(canvas, dumbbell(hand, metal, false));
  if (fx.prop === 'plates') {
    layer(canvas, ink, disc(hand, 1.8));
    layer(canvas, material(metal, far), disc(hand, 1.35));
    layer(canvas, CHROME, disc(hand, 0.45));
  }
  if (far) return;
  if (fx.prop === 'bell') {
    const { centre, grips } = body.bell!;
    for (const grip of grips) layer(canvas, ink, capsule(hand, grip, 1), capsule(grip, centre, 1));
    layer(canvas, ink, disc(centre, 2.1));
    layer(canvas, material(metal), disc(centre, 1.7));
  }
  // A bridge can carry the prop effect after the hand has let go.
  if (fx.prop === 'landmine' && (pose.support ?? 0) >= 0.5) {
    const pivot = body.camera?.project(LANDMINE_PIVOT, 4.5) ?? LANDMINE_PIVOT;
    layer(canvas, ink, capsule(pivot, hand, 1.6), disc(pivot, 1.8));
    layer(canvas, CHROME, capsule(pivot, hand, 0.8));
    const point = along(pivot, hand, 0.87);
    layer(canvas, ink, disc(point, 2.5));
    layer(canvas, material(metal), disc(point, 2));
    layer(canvas, CHROME, disc(point, 0.6));
  }
  if (fx.prop === 'rope') {
    const pulley: Point = body.camera?.project([21, 5], -6) ?? [21, 5];
    const anchor = body.camera ? along(hand, farPoint(pose, 'hand'), 0.5) : hand;
    if (body.camera) layer(canvas, ink, capsule(hand, farPoint(pose, 'hand'), 0.75));
    layer(canvas, STEEL, capsule([28, 5], [28, 29], 1.5), capsule(pulley, [28, 5], 1.3));
    layer(canvas, ink, capsule(pulley, anchor, body.camera ? 1 : 0.55), disc(pulley, 1.25));
    layer(canvas, CHROME, disc(pulley, 0.7), capsule(hand, offset(hand, -1.3, 0.8), 1.1));
  }
}

function accessories(canvas: Canvas, body: Skeleton, fx: Keyframe['fx']) {
  if (fx.medal) {
    const { neck, hip } = body.pose;
    const centre = along(neck, hip, 0.46);
    layer(canvas, material('acc'), capsule(shifted(neck, -1.6), centre, 0.85), capsule(shifted(neck, 1.6), centre, 0.85));
    layer(canvas, ink, disc(centre, 1.55));
    layer(canvas, material('gold'), disc(centre, 1.15));
  }
}

// Use the live character as the reflection, including the current pose and outfit.
function mirror(canvas: Canvas) {
  const surface = new Canvas(canvas.scale);
  layer(surface, STEEL, capsule([26, 5], [26, 26], 9), capsule([26, 24], [26, 29], 1.25), capsule([22, 29], [30, 29], 1.25));
  layer(surface, flat('floor', 0), capsule([26, 5], [26, 26], 7.5));
  for (let y = Math.round(3 * canvas.scale); y < 27 * canvas.scale; y++) {
    for (let x = Math.ceil(22.5 * canvas.scale); x < 29.5 * canvas.scale; x++) {
      const dot = canvas.grid[y][Math.round(14 * canvas.scale + (26 * canvas.scale - x) * 1.6)];
      if (dot) surface.dot(x, y, dot);
    }
  }
  surface.grid.forEach((row, y) => row.forEach((dot, x) => {
    if (dot && !canvas.grid[y][x]) canvas.dot(x, y, dot);
  }));
}

function stageEquipment(body: Skeleton, fx: Keyframe['fx'], look: Look, scale: number) {
  const { pose } = body;
  const legLength = (look.proportions?.legLength ?? 100) / 100;
  // BoGa's original frame, weight stack and foreground ankle pad are
  // already drawn by equipmentOf from the live leg pose at 1×.
  const original = fx.scene === 'leg-extension' && look.build === 'boga' && scale === 1;
  const gear = equipmentOf(pose, fx, original ? legLength : 1);
  if (body.camera) return angledEquipment(body.camera, pose, fx, gear, legLength);
  if (fx.scene === 'leg-extension' && !original) return { ...gear, scene: extensionMachine(body, fx, legLength, scale), held: [] };
  if (fx.scene === 'pullup') {
    const scene = look.angle === undefined ? pullupRack(look.view) : hangingRack(look.angle, false);
    return { ...gear, scene };
  }
  return gear;
}

export function paintRig(lift: SpriteAnimation | null, key: Keyframe, look: Look, scale = rigResolution(look) / SPRITE_GRID): SpriteFrame {
  const body = solveSkeleton(lift, key, look);
  const { pose, bar } = body;
  const { fx } = key;
  const canvas = new Canvas(scale);
  const equipment = stageEquipment(body, fx, look, scale);
  const { betweenLegs, between, farHand, held, scene } = equipment;
  const drawHeld = (target: Canvas) => {
    if (bar) barbell(target, bar, !!fx.gold, look.angle);
    else held.forEach(item => drawEquipment(target, item));
  };
  const sunk = fx.sink !== undefined;
  const span = fx.sink === undefined ? null : drawSunk(canvas,
    [scene, betweenLegs ?? NOTHING, between ?? NOTHING, farHand ?? NOTHING], fx.sink, drawHeld);
  if (!sunk) drawEquipment(canvas, scene);
  leg(canvas, body, look, true);
  if (!sunk && betweenLegs) drawEquipment(canvas, betweenLegs);
  leg(canvas, body, look, false);
  const farArm = farHand && !fx.dumbbellsDown && !body.camera
    ? { ...body, pose: { ...pose, far: { ...pose.far, hand: farWrist(pose.hand), elb: shifted(pose.elb, -5) } } }
    : body;
  arm(canvas, farArm, look, true);
  if (!sunk && farHand) drawEquipment(canvas, farHand);
  handProp(canvas, body, fx, true);
  // The squat shaft sits across the back. Only the near plate can
  // obscure the lifter. Front-loaded gear passes in front of the face.
  const backRack = bar && body.camera?.lift === 'squat';
  if (!sunk && backRack) drawHeld(canvas);
  torso(canvas, body, look);
  accessories(canvas, body, fx);
  if (!sunk && between) drawEquipment(canvas, between);
  arm(canvas, body, look, false);
  if (!sunk && !body.turn) drawHeld(canvas);
  const face = portrait(canvas, body, look, fx);
  if (!sunk && body.turn) {
    if (backRack) barbell(canvas, bar, !!fx.gold, look.angle, true);
    else drawHeld(canvas);
    hangingGrip(canvas, body, fx, look.angle ?? 90);
  }
  handProp(canvas, body, fx, false);
  if (fx.mirror) mirror(canvas);
  return finishPose(canvas, pose, fx, look, { span, balls: equipment.balls, portrait: face, headSize: (look.proportions?.head ?? 100) / 100 });
}

const cache = new WeakMap<Keyframe, Map<string, SpriteFrame>>();

/** Colour-independent frames, shared across cards. Transient bridges can be collected. */
export function unifiedFrame(lift: SpriteAnimation | null, frame: Keyframe, character: SpriteCharacter, rig: UnifiedLook, floor = false): SpriteFrame {
  const { hairStyle, accessory } = character;
  const sizes = PROPORTIONS.map(key => rig.proportions?.[key] ?? 100);
  const key = [lift, hairStyle, accessory, rig.view, rig.angle, rig.build, rigResolution(rig), floor, ...sizes].join('/');
  const looks = cache.get(frame) ?? new Map<string, SpriteFrame>();
  if (!looks.has(key)) {
    // Settings can try every combination in one session. Keep recent looks only.
    if (looks.size >= 4) looks.delete(looks.keys().next().value!);
    looks.set(key, paintRig(lift, frame, { ...rig, hairStyle, accessory, floor }));
    cache.set(frame, looks);
  }
  return looks.get(key)!;
}
