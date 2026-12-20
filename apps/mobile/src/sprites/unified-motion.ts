import { isSpriteAnimation, type SpriteAnimation } from './animations';
import { cardClipId, clipById } from './clips';
import type { UnifiedLook } from './character';
import { DL_LOCKOUT, DL_OVER, DL_SETUP } from './clips-deadlift';
import { LEG_EXTENSION_LIFT } from './clips-leg-machines';
import { PU_HANG, PU_TOP } from './clips-pullup';
import { lerp, MAX_STEP_PX, mixPose, poseStep, type Keyframe, type Pose } from './rig';
import { routine, type Routine, type Segment } from './routine';
import { solveSkeleton } from './unified-skeleton';
import { viewWeight } from './view-angle';

export const UNIFIED_FPS = 24;
export const SPATIAL_LIFTS = ['deadlift', 'pullup', 'seated-leg-extension-machine'] as const;
export type SpatialLift = typeof SPATIAL_LIFTS[number];

export function clipLift(clip: string) {
  const id = clip.split('/')[0];
  return isSpriteAnimation(id) ? id : null;
}

// These are control poses in the routine's own joint space. The grip, neck height
// or shin angle drives the spatial solver, including when interrupted mid-rep.
// Both endpoints match the authored equipment exits exactly.
const lifts: Record<SpatialLift, { up: number; hold: number; down: number; from: Pose; to: Pose; scene?: 'pullup' | 'leg-extension' }> = {
  deadlift: { up: 22, hold: 1, down: 23, from: DL_SETUP, to: DL_LOCKOUT },
  pullup: { up: 21, hold: 1, down: 22, from: PU_HANG, to: PU_TOP, scene: 'pullup' },
  'seated-leg-extension-machine': {
    up: 26, hold: 5, down: 29, from: LEG_EXTENSION_LIFT.start, to: LEG_EXTENSION_LIFT.peak, scene: 'leg-extension',
  },
};

function smooth(value: number) {
  return value * value * (3 - 2 * value);
}

const cache = new Map<SpriteAnimation, Keyframe[]>();

export function unifiedRep(lift: SpriteAnimation): Keyframe[] {
  const existing = cache.get(lift);
  if (existing) return existing;
  if (!Object.hasOwn(lifts, lift)) {
    const source = clipById(cardClipId(lift, 'rep')).keyframes;
    const frames = source.flatMap((key, i) => {
      const next = source[i + 1] ?? key;
      return [key, { ...key, pose: mixPose(key.pose, next.pose, 0.5) }];
    });
    cache.set(lift, frames);
    return frames;
  }
  const { up, hold, down, from, to, scene } = lifts[lift as SpatialLift];
  const last = up + hold + down;
  const frames = Array.from({ length: last + 1 }, (_, tick) => {
    const phase = smooth(Math.min(1, tick / up, (last - tick) / down));
    return { pose: mixPose(from, to, phase), fx: { scene, tick } };
  });
  cache.set(lift, frames);
  return frames;
}

// Moving between the floor and the bar, visit the standing pose with the
// bar parked before changing scenes. An interrupted pull lowers it first.
function approach(from: Keyframe, to: Keyframe): Segment[] {
  const held = !!from.pose.plate;
  if (held === !!to.pose.plate) return [];
  const poses = held && from.pose.plate![1] < 26 ? [DL_SETUP, DL_OVER] : [DL_OVER];
  return poses.map(pose => ({ clip: 'deadlift/waiting', keyframes: [{ pose, fx: { tick: 0 } }], loop: false, still: 0 }));
}

// A transition without a machine can lose the prop partway through.
// Turn over the whole bridge, independently of the prop appearing or
// disappearing. Machines already have their own entry and exit progress.
function turnBridge(from: Keyframe, plan: Routine) {
  const count = plan.starts[0];
  const to = plan.frames[count];
  // A default view can be front-facing too (Lu raise). Always blend
  // the turn weight and let solveSkeleton choose the exercise camera.
  if (from.fx.scene || to.fx.scene || !count) return;
  const start = viewWeight(from);
  const end = viewWeight(to);
  if (start === end) return;
  for (let i = 0; i < count; i++) {
    plan.frames[i] = { ...plan.frames[i], viewWeight: lerp(start, end, (i + 1) / count) };
  }
}

// A short step in the side-view control poses can cover more ground after
// projection (notably a hand reaching out to the pull-up bar). Subdivide
// those steps in joint space. Retain the authored clip and loop indices.
function sampleBridge(lift: SpriteAnimation | null, look: UnifiedLook, from: Keyframe, plan: Routine, reps: boolean): Routine {
  const start = plan.starts[plan.starts.length - 1];
  const frames: Keyframe[] = [];
  const indices: number[] = [];
  const projected = (key: Keyframe) => solveSkeleton(lift, key, look).pose;
  const add = (a: Keyframe, b: Keyframe, depth: number) => {
    if (depth < 4 && ((reps && depth === 0) || poseStep(projected(a), projected(b)) > MAX_STEP_PX)) {
      const mid = { ...b, pose: mixPose(a.pose, b.pose, 0.5) };
      if (b.viewWeight !== undefined) mid.viewWeight = lerp(viewWeight(a), b.viewWeight, 0.5);
      add(a, mid, depth + 1);
      add(mid, b, depth + 1);
    } else frames.push(b);
  };
  for (let i = 0; i < start; i++) {
    add(plan.frames[i - 1] ?? from, plan.frames[i], 0);
    indices.push(frames.length - 1);
  }
  // Identical side poses (such as a squat ending in a standing breath)
  // need no authored bridge, but can still turn in the projected view.
  if (start === 0) {
    const to = plan.frames[0];
    add(from, { ...to, viewWeight: viewWeight(to) }, 1);
    frames.pop(); // The destination is already the first frame of the clip.
  }
  indices.push(frames.length);
  const extra = frames.length - start;
  return {
    frames: [...frames, ...plan.frames.slice(start)], starts: plan.starts.map(i => indices[i]),
    loopFrom: plan.loopFrom === null ? null : plan.loopFrom + extra, still: plan.still + extra,
  };
}

export function unifiedRoutine(lift: SpriteAnimation | null, look: UnifiedLook, from: Keyframe | null, segments: Segment[], reps: boolean) {
  if (!from) return routine(null, segments);
  const before = lift === 'deadlift' ? approach(from, segments[0].keyframes[0]) : [];
  const plan = routine(from, [...before, ...segments]);
  turnBridge(from, plan);
  return sampleBridge(lift, look, from, plan, reps);
}
