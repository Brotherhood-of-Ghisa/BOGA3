import { defaultAngle, type SpriteAnimation } from './animations';
import type { UnifiedLook } from './character';
import { landmineGrip } from './clips-free';
import { DL_SETUP } from './clips-deadlift';
import { LEG_EXTENSION_LIFT } from './clips-leg-machines';
import { PU_HANG } from './clips-pullup';
import { deadliftBody, pullUpBody, type Point as Joint, type SpacePoint } from './lift-geometry';
import { along, drawnPose } from './raster-body';
import { farPoint, mixPose, type Keyframe, type Point, type Pose } from './rig';
import { boneScales, cartwheelPose, freePose, hangingPose, liftingPose, seatedPose } from './unified-proportions';
import { turnPose, viewpoint, viewWeight, type Viewpoint } from './view-angle';

export type Skeleton = {
  pose: Pose;
  // Horizontal offsets from spine centre to the near shoulder and hip.
  shoulder: number;
  pelvis: number;
  turn: number;
  camera?: Viewpoint;
  bell?: { centre: Point; grips: Point[] };
  bar?: { centre: Point; span: number; radius: number; tilt?: number };
};

const unit = (x: number) => Math.max(0, Math.min(1, x));
const distance = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const shift = ([x, y]: Point, dx: number, dy = 0): Point => [x + dx, y + dy];

// Exercise artwork is designed in 320 × 260 world coordinates. Place the
// soles on BoGa's floor, allowing a little extra clearance for the larger head.
function camera(lift: 'deadlift' | 'pullup', look: UnifiedLook) {
  const pull = lift === 'pullup';
  const angle = look.angle ?? defaultAngle(lift, look.view);
  const depth = angle === 30 ? 0.5 : Math.sin(angle * Math.PI / 180);
  // Retain the small separation authored in profile, on the same side
  // of the spine throughout the turn.
  const across = pull ? -(depth + 0.12 * (1 - depth)) : -Math.max(0.12, depth);
  const forward = Math.cos(angle * Math.PI / 180);
  const compact = look.build === 'boga';
  const scale = pull ? (compact ? 0.121 : 0.125) : (compact ? 0.136 : 0.132);
  const x = pull ? 15.5 : 14;
  const y = pull ? 6 - 47 * scale : 28.3 - 218 * scale;
  const project = (p: Joint, z = 0): Point => [x + ((p.x - 160) * forward + z * across) * scale, y + p.y * scale];
  return { project, across, scale, angle };
}

function spatial(lift: 'deadlift' | 'pullup', progress: number, look: UnifiedLook): Skeleton {
  const { figure, arm } = lift === 'pullup' ? pullUpBody(progress) : deadliftBody(progress);
  const { project, scale, angle, across } = camera(lift, look);
  const joint = (p: SpacePoint) => project(p, p.depth);
  const near = arm(1);
  const far = arm(-1);
  const leg = (depth: number) => {
    const ankle = project(figure.ankle, depth);
    const toe = along(shift(ankle, lift === 'pullup' ? -2 : 2.15, 0.7),
      shift(ankle, -Math.sign(depth) * 0.65, 0.75), unit((angle - 30) / 60));
    return { knee: project(figure.knee, depth), ankle, toe };
  };
  const head = project(figure.head);
  // In profile the gripping hand must clear the face.
  const clearance = lift === 'pullup' ? Math.max(0, 1 - angle / 45) : 0;
  const wrist = (p: SpacePoint) => shift(joint(p), 1.6 * clearance);
  const pose: Pose = {
    head: [head[0] - 0.8 * clearance, Math.max(look.build === 'boga' ? 4 : 3, head[1])],
    neck: project(figure.shoulder), hip: project(figure.hip), ...leg(17),
    elb: joint(near.elbow), hand: wrist(near.wrist),
    far: { ...leg(-17), elb: joint(far.elbow), hand: wrist(far.wrist) },
  };
  return { pose, shoulder: near.shoulder.depth * across * scale, pelvis: 12 * across * scale, turn: angle };
}

// Blend back to the live gesture as the hands leave their grip. The extra
// joints collapse at the shoulder, rather than jumping across the torso.
function attach(source: Pose, target: Skeleton, grip: number): Skeleton {
  if (grip === 1) return target;
  if (!grip) return { pose: source, shoulder: 0, pelvis: 0, turn: 0 };
  const pose = mixPose(source, target.pose, grip);
  return { pose, shoulder: target.shoulder * grip, pelvis: target.pelvis * grip, turn: target.turn * grip };
}

function deadlift(pose: Pose, look: UnifiedLook): Skeleton {
  const progress = unit((26 - (pose.plate?.[1] ?? 26)) / 7);
  const grip = unit(1 - distance(pose.hand, shift(DL_SETUP.hand, -2 * progress, -6 * progress)) / 6);
  const target = spatial('deadlift', progress, look);
  const setup = spatial('deadlift', 0, look).pose;
  const scale = boneScales(look);
  if (scale) target.pose = liftingPose(target.pose, setup, scale, progress);
  const body = attach(scale ? freePose(pose, scale) : pose, target, grip);
  if (!pose.plate) return body;
  const centre = along(target.pose.hand, farPoint(target.pose, 'hand'), 0.5);
  const span = look.angle === undefined ? (look.view === 'auto' ? 4.6 : 0.95)
    : Math.max(0.95, 9.2 * Math.sin(look.angle * Math.PI / 180));
  // Park the bar on the floor when released. A failed attempt can roll it away.
  const radius = 29.5 - setup.hand[1];
  body.bar = { centre: shift(centre, (pose.plate[0] - 18) * (1 - grip)), span, radius };
  return body;
}

function pullup(pose: Pose, look: UnifiedLook): Skeleton {
  const progress = unit((PU_HANG.neck[1] - pose.neck[1]) / 6);
  const grip = unit(1 - distance(pose.hand, PU_HANG.hand) / 9);
  const target = spatial('pullup', progress, look);
  const scale = boneScales(look);
  if (scale) target.pose = hangingPose(target.pose, spatial('pullup', 0, look).pose, scale);
  return attach(scale ? freePose(pose, scale) : pose, target, grip);
}

// The old seated reference has pixels only. Swing a constant length shin
// around the fixed axle, with the toe and roller turning with the lower leg.
function extension(pose: Pose): Skeleton {
  const { start, peak } = LEG_EXTENSION_LIFT;
  const t = unit((pose.ankle[0] - start.ankle[0]) / (peak.ankle[0] - start.ankle[0]));
  const angle = 0.14 + t * 1.32;
  const x = Math.sin(angle);
  const y = Math.cos(angle);
  const ankle = shift(pose.knee, x * Math.sqrt(50), y * Math.sqrt(50));
  const raised = { ...pose, ankle, toe: shift(ankle, 2.1 * y + 0.6 * x, -2.1 * x + 0.6 * y) };
  return { pose: raised, shoulder: 0, pelvis: 0, turn: 0 };
}

// At contact the prop follows the wrist. As the hand withdraws, blend
// its displacement out so the weight settles on its original rest.
function followGrip(point: Point, hand: Point, wrist: Point): Point {
  const grip = unit(1 - distance(point, hand) / 4);
  return shift(point, (wrist[0] - hand[0]) * grip, (wrist[1] - hand[1]) * grip);
}

// The squat bar rests on the shoulders, even while the lifter uses a free
// hand. Keep the authored offset until the bar is released in a reaction.
function attachBar(lift: SpriteAnimation | null, pose: Pose, moved: Pose, scene: Keyframe['fx']['scene']) {
  if (!pose.plate) return;
  const [x, y, radius] = pose.plate;
  if (lift === 'squat' && distance([x, y], pose.neck) < 4) {
    moved.plate = [x + moved.neck[0] - pose.neck[0], y + moved.neck[1] - pose.neck[1], radius];
  } else if (scene !== 'weighted-pullup') {
    if (scene === 'smith-incline') moved.hand = [pose.hand[0], Math.max(3, moved.hand[1])];
    moved.plate = [...followGrip([x, y], pose.hand, moved.hand), radius];
  }
}

// Adjust held gear with the wrist. Parked gear remains fixed when stepping away.
function retarget(lift: SpriteAnimation | null, frame: Keyframe, pose: Pose, look: UnifiedLook): Pose {
  const scale = boneScales(look);
  if (!scale) return pose;
  if (frame.fx.cartwheel) return cartwheelPose(pose, scale);
  const { scene } = frame.fx;
  const moved = freePose(pose, scale);
  if (scene === 'leg-curl' && !frame.fx.parked) return seatedPose(pose, scale);
  if (frame.off === 1) return moved;
  if (pose.handle) moved.handle = followGrip(pose.handle, pose.hand, moved.hand);
  if (scene === 'weighted-pullup' || scene === 'dip-bars') {
    const grip = look.angle === undefined ? 1 : unit((1 - (frame.off ?? 0)) * 5);
    moved.hand = along(moved.hand, pose.hand, grip);
  }
  if (scene === 'bench' || scene === 'dumbbell-bench' || scene === 'incline-dumbbells' || scene === 'smith-incline') {
    const shiftY = pose.hip[1] - moved.hip[1];
    const pin = (q: Point) => shift(q, 0, shiftY);
    moved.hip = pose.hip;
    moved.neck = pin(moved.neck);
    moved.head = pin(moved.head);
    moved.elb = pin(moved.elb);
    moved.hand = pin(moved.hand);
  }
  attachBar(lift, pose, moved, scene);
  return moved;
}

function project(lift: SpriteAnimation | null, frame: Keyframe, look: UnifiedLook): Skeleton {
  const pose = drawnPose(frame.pose, frame.fx);
  if (lift === 'deadlift' && pose.plate) return deadlift(pose, look);
  if (frame.fx.scene === 'pullup' && frame.off !== 1) return pullup(pose, look);
  const scale = boneScales(look);
  if (frame.fx.scene === 'leg-extension' && frame.off !== 1) {
    const body = frame.fx.parked ? { pose, shoulder: 0, pelvis: 0, turn: 0 } : extension(pose);
    if (scale) {
      const seated = seatedPose(body.pose, scale);
      body.pose = frame.off ? mixPose(seated, freePose(pose, scale), frame.off) : seated;
    }
    return body;
  }
  return { pose: retarget(lift, frame, pose, look), shoulder: 0, pelvis: 0, turn: 0 };
}

function supported(lift: SpriteAnimation | null, pose: Pose, contact: number): Pose {
  if (lift === 'landmine-press') {
    const hand = along(pose.hand, landmineGrip(pose.hand[0]), unit(2 * contact));
    return { ...pose, hand, elb: shift(pose.elb, 0, (hand[1] - pose.hand[1]) / 2) };
  }
  const pin = (joint: Point): Point => along(joint, [joint[0], 28], contact);
  if (lift === 'side-plank') {
    return { ...pose, far: { ...pose.far, elb: pin(farPoint(pose, 'elb')), hand: pin(farPoint(pose, 'hand')) } };
  }
  return { ...pose, elb: pin(pose.elb), hand: pin(pose.hand) };
}

// The bell swings in the sagittal plane, centred between both hands.
function kettlebell({ hand, elb }: Pose, camera?: Viewpoint) {
  const angle = Math.atan2(hand[1] - elb[1], hand[0] - elb[0]);
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const tip = shift(hand, 3 * c, 3 * s);
  const centre = camera?.project(tip) ?? tip;
  const grips = [-1, 1].map(side => {
    const grip = shift(hand, side * s, -side * c);
    return camera?.project(grip, side * 0.7) ?? grip;
  });
  return { centre, grips };
}

export function solveSkeleton(lift: SpriteAnimation | null, frame: Keyframe, look: UnifiedLook): Skeleton {
  let body = project(lift, frame, look);
  if (body.pose.support) body.pose = supported(lift, body.pose, body.pose.support);
  const { pose } = body;
  const exercising = frame.fx.scene || viewWeight(frame) > 0;
  if (exercising && lift && lift !== 'deadlift' && lift !== 'pullup') {
    const angle = look.angle ?? defaultAngle(lift, look.view);
    if (angle > 0 || lift === 'lu-raise' || lift === 'side-plank') {
      body = turnPose(viewpoint(lift, angle), pose, frame);
    }
  }
  if (frame.fx.prop === 'bell') body.bell = kettlebell(pose, body.camera);
  const size = (look.proportions?.head ?? 100) / 100;
  if (size === 1 && !boneScales(look)) return body;
  // Leave room for the crown at lockout and for the turned head on the floor.
  const head = body.pose.head;
  const margin = (look.build === 'boga' ? 3.5 : 3) * size;
  body.pose = { ...body.pose, head: [
    Math.max(margin, Math.min(31 - margin, head[0])),
    Math.max(margin, Math.min(29.5 - margin, head[1])),
  ] };
  return body;
}
