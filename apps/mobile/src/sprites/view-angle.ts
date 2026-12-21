import type { SpriteAnimation } from './animations';
import { DIP_GRIP } from './clips-dips';
import { WP_HANG } from './clips-weighted-pullup';
import { along } from './raster-body';
import {
  ARNOLD_DUMBBELL_REST, FLOOR_DUMBBELL_REST, PREACHER_LEDGE, REST_STAND,
  farPoint, mixPose, type Keyframe, type Point, type Pose,
} from './rig';

const flat = new Set<SpriteAnimation>(['bench', 'dumbbell-bench-press', 'lying-face-pull']);
const presses = new Set<SpriteAnimation>(['dumbbell-bench-press', 'incline-dumbbell-bench-press', 'dumbbell-arnold-press']);
const bars = new Set<SpriteAnimation>(['squat', 'bench', 'smith-incline-bench-press-60', 'curl', 'preacher-curl']);

// Positive depth is the side nearest the camera in the right-facing profile.
// Turning towards us takes that side to screen left. Look down on horizontal lifts
// so the head, trunk and feet still separate in an end-on view.
export function viewpoint(lift: SpriteAnimation, angle: number) {
  const radians = angle * Math.PI / 180;
  const c = Math.cos(radians);
  const s = Math.sin(radians);
  const plank = lift === 'plank' || lift === 'side-plank';
  const slope = plank ? 0.95 : flat.has(lift) ? 0.3 : 0;
  const origin = plank ? 27 : 24;
  const project = ([x, y]: Point, depth = 0): Point => [
    15.5 + (x - 15.5) * c - depth * s,
    y + slope * s * ((x - origin) * s + depth * c),
  ];
  return { lift, angle, c, s, project, slope };
}
export type Viewpoint = ReturnType<typeof viewpoint>;

// The far dip rail sits two units higher in profile, level with the near one head-on.
export const dipRise = (camera: Viewpoint) => 2 * (1 - camera.s);

// Each pair has its own stance and grip. A bench press flares the elbows
// at the chest, a hanging pull spreads the hands along the bar, and both
// hands converge on the same kettlebell handle.
function breadth(lift: SpriteAnimation, pose: Pose) {
  const low = Math.max(0, Math.min(1, (pose.hand[1] - pose.neck[1] + 10) / 7));
  switch (lift) {
    case 'squat': return [4.7, 5.5, 3.4];
    case 'bench': case 'smith-incline-bench-press-60': return [5.6 + low * 2, 5.3, 3.8];
    case 'dumbbell-bench-press': case 'incline-dumbbell-bench-press': return [4 + low * 3.5, 4 + low * 2, 3.8];
    case 'dumbbell-arnold-press': return [5, 5 - low * 2, 2.8];
    case 'weighted-pullup': return [6.2, 5.4, 1.5];
    case 'parallel-dips': return [5.2, 4.8, 1.6];
    case 'kettlebell-swing': return [2.8, 0.7, 3.6];
    case 'lying-face-pull': return [4.5 + low * 2, 1 + low * 3.5, 2.5];
    case 'triceps-pushdown-v-bar': return [3.8, 1.6, 2.3];
    case 'seated-leg-extension-machine': case 'seated-leg-curl-machine': return [3.8, 4.4, 2.1];
    case 'plank': return [3, 2.4, 1.4];
    case 'side-plank': return [1.8, 1.5, 0.6];
    default: return [3.8, 3.6, 2.6];
  }
}

// Lu raises are authored in the coronal plane. Their lateral excursion
// supplies depth, while the hands travel just forward of the shoulders.
function projectedArm(camera: Viewpoint, p: Pose, far: boolean, widths: number[]) {
  const { lift, project } = camera;
  const sign = far ? -1 : 1;
  const joint = (key: 'elb' | 'hand', width: number) => {
    const point = far ? p.far?.[key] ?? p[key] : p[key];
    if (lift === 'lu-raise') {
      const reach = point[0] - p.neck[0];
      return project([p.neck[0] + Math.abs(reach) * 0.3, point[1]], reach);
    }
    // The authored far dumbbell is displaced for readability in profile.
    // Unwind that displacement as actual depth separates the hands.
    const stagger = far && presses.has(lift) ? (key === 'hand' ? 6 : 5) : 0;
    const profile = Math.max(0, 1 - 3 * camera.s);
    const rise = far && lift === 'parallel-dips' && key === 'hand' ? dipRise(camera) : 0;
    const x = far && lift === 'dumbbell-biceps-curl'
      ? p[key][0] + (point[0] - p[key][0]) * profile
      : point[0] - stagger * profile;
    return project([x, point[1] - rise - (stagger ? camera.c : 0)], sign * width);
  };
  return { elb: joint('elb', widths[0]), hand: joint('hand', widths[1]) };
}

export function projectedLeg(camera: Viewpoint, p: Pose, far: boolean, stance = breadth(camera.lift, p)[2]) {
  const sign = far ? -1 : 1;
  const joint = (key: 'knee' | 'ankle' | 'toe', depth: number) =>
    camera.project(far ? farPoint(p, key) : p[key], sign * depth);
  return {
    knee: joint('knee', stance * 0.94),
    ankle: joint('ankle', stance),
    toe: joint('toe', stance + 0.8),
  };
}

// In profile the resting arm hides behind the working side. As the
// view turns, reveal the empty hand braced at the waist or on the pad.
function farArm(camera: Viewpoint, p: Pose, widths: number[]) {
  const arm = projectedArm(camera, p, true, widths);
  const preacher = camera.lift === 'dumbbell-preacher-curl';
  if (!preacher && camera.lift !== 'landmine-press') return arm;
  const [x, y] = p.hip;
  const elbow: Point = [x - 1, y - 2.5];
  const hand: Point = preacher ? [14, 16] : [x + 2, y + 1.5];
  return {
    elb: along(arm.elb, camera.project(elbow, -4.5), camera.s),
    hand: along(arm.hand, camera.project(hand, -3.6), camera.s),
  };
}

export function viewWeight({ fx, pose, off, viewWeight }: Keyframe) {
  if (viewWeight !== undefined) return viewWeight;
  return fx.scene || fx.prop || pose.plate || pose.handle || pose.support ? 1 - (off ?? 0) : 0;
}

export function dumbbellRest(lift: SpriteAnimation, down?: boolean) {
  if (lift === 'dumbbell-preacher-curl') return down ? FLOOR_DUMBBELL_REST : PREACHER_LEDGE;
  if (lift === 'dumbbell-arnold-press') return ARNOLD_DUMBBELL_REST;
  if (presses.has(lift)) return FLOOR_DUMBBELL_REST;
}

// Parked dumbbells and the hands setting them down share the same projection,
// including the stagger of the far dumbbell and the tilt of the bench view.
export function gripsAt(camera: Viewpoint, hand: Point) {
  const pose = { ...REST_STAND, hand };
  const widths = breadth(camera.lift, pose);
  return {
    near: projectedArm(camera, pose, false, widths).hand,
    far: projectedArm(camera, pose, true, widths).hand,
  };
}

// The torso can turn away before the hands release. Use the authored
// distance from contact to blend the wrists independently of that turn.
function holdContact(camera: Viewpoint, frame: Keyframe, pose: Pose) {
  if (frame.off === 1 || !frame.fx.scene) return;
  const { lift } = camera;
  const anchor = lift === 'parallel-dips' ? DIP_GRIP.hand : lift === 'weighted-pullup' ? WP_HANG.hand
    : dumbbellRest(lift, frame.fx.dumbbellsDown);
  if (!anchor) return;
  const hand = frame.pose.hand;
  const grip = 1 - Math.hypot(hand[0] - anchor[0], hand[1] - anchor[1]) / 6;
  if (grip <= 0) return;
  const { near, far } = gripsAt(camera, hand);
  pose.hand = along(pose.hand, near, grip);
  if (lift !== 'dumbbell-preacher-curl') {
    pose.far = { ...pose.far, hand: along(farPoint(pose, 'hand'), far, grip) };
  }
}

export function turnPose(camera: Viewpoint, p: Pose, frame: Keyframe) {
  const { lift, project, s, angle } = camera;
  const weight = viewWeight(frame);
  const widths = breadth(lift, p);
  const near = projectedArm(camera, p, false, widths);
  const turned: Pose = {
    ...p, neck: project(p.neck), hip: project(p.hip), head: project(p.head),
    ...near, ...projectedLeg(camera, p, false, widths[2]),
    far: { ...projectedLeg(camera, p, true, widths[2]), ...farArm(camera, p, widths) },
  };
  if (p.handle) turned.handle = project(p.handle);
  if (p.plate) {
    const [x, y, r] = p.plate;
    turned.plate = [...project([x, y]), r];
  }
  if (angle > 60 && p.face) delete turned.face;
  const pose = weight === 1 ? turned : mixPose(p, turned, weight);
  holdContact(camera, frame, pose);
  // As the lifter turns away, parked equipment stays in the rack's view.
  if (frame.fx.scene && turned.plate) pose.plate = turned.plate;
  if (frame.fx.scene && turned.handle) pose.handle = turned.handle;
  const bar = pose.plate && bars.has(lift) ? {
    centre: [pose.plate[0], pose.plate[1]] as Point,
    span: 9.2 * s, radius: pose.plate[2], tilt: -9.2 * s * camera.c * camera.slope,
  } : undefined;
  return { pose, bar, camera, shoulder: -2.6 * s * weight, pelvis: -1.5 * s * weight, turn: angle * weight };
}
