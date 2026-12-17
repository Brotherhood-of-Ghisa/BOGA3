export const angleLimits = {
  shin: [-15, 45],
  knee: [-135, 0],
  hip: [0, 150],
  upperArm: [-25, 35],
  elbow: [0, 155],
  press: [-10, 82],
  pull: [0, 110],
  lift: [0, 100],
} as const;

export type Joint = keyof typeof angleLimits;
export type PoseAngles = Partial<Record<Joint, number>>;

const reactionUpperArmLimits = [-35, 150] as const;
export const motionLimits = {
  farUpperArm: reactionUpperArmLimits,
  farElbow: angleLimits.elbow,
  headDropPx: [0, 3],
  liftPx: [0, 8],
  swipe: [0, 1],
  medalLift: [0, 1],
  bellPitch: [-90, 45],
} as const;

export type Motion = keyof typeof motionLimits;
const reactionEquipment = ['none', 'phone', 'medal', 'kettlebell'] as const;
export type ReactionEquipment = typeof reactionEquipment[number];

const exerciseEquipment = [
  'deadlift-barbell', 'flat-dumbbell-bench', 'preacher-dumbbell', 'smith-incline-bench', 'pull-up-bar', 'v-bar-cable',
  'lu-raise-dumbbells', 'forearm-plank', 'side-plank', 'landmine-barbell',
] as const;
export type ExerciseEquipment = typeof exerciseEquipment[number];
const equipmentKinds = ['barbell', 'dumbbells', 'incline-bench', 'bench-rope-cable', ...reactionEquipment, ...exerciseEquipment] as const;

export function isExerciseEquipment(equipment: unknown): equipment is ExerciseEquipment {
  return (exerciseEquipment as readonly unknown[]).includes(equipment);
}

export type ClipSource = {
  id: string;
  title: string;
  description: string;
  equipment: typeof equipmentKinds[number];
  loop?: boolean;
  poses: readonly {
    atMs: number;
    label: string;
    angles: PoseAngles;
    motion?: Partial<Record<Motion, number>>;
  }[];
};

const clipKeys = ['id', 'title', 'description', 'equipment', 'loop', 'poses'];
const poseKeys = ['atMs', 'label', 'angles', 'motion'];
const motionEquipment: Partial<Record<Motion, ReactionEquipment>> = { swipe: 'phone', medalLift: 'medal', bellPitch: 'kettlebell' };

export function isReactionEquipment(equipment: unknown): equipment is ReactionEquipment {
  return (reactionEquipment as readonly unknown[]).includes(equipment);
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && Object.getPrototypeOf(value) === Object.prototype;
}

function keys(value: Record<string, unknown>, allowed: readonly string[], path: string): string[] {
  return Object.keys(value).filter(key => !allowed.includes(key)).map(key => path + '.' + key + ' is unknown');
}

function text(value: unknown, maxLength: number): value is string {
  return typeof value === 'string' && value.length <= maxLength && value.trim().length > 0 &&
    !/[\u0000-\u001f\ufffe\uffff]/u.test(value);
}

function inRange(value: unknown, min: number, max: number): boolean {
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;
}

function lintAngles(value: unknown, equipment: unknown, path: string): string[] {
  if (!record(value)) return [path + ' must be an object of joint angles'];
  const issues: string[] = [];
  for (const [joint, angle] of Object.entries(value)) {
    if (!Object.hasOwn(angleLimits, joint)) {
      issues.push(path + '.' + joint + ' is an unknown joint');
      continue;
    }
    if (isExerciseEquipment(equipment) !== (joint === 'lift')) {
      issues.push(path + '.' + joint + (joint === 'lift' ? ' requires an exercise rig' : ' is fixed by the exercise rig'));
      continue;
    }
    if (equipment === 'incline-bench' && joint !== 'press') {
      issues.push(path + '.' + joint + ' is fixed by the incline press rig');
      continue;
    }
    if (equipment !== 'incline-bench' && joint === 'press') {
      issues.push(path + '.press requires incline-bench equipment');
      continue;
    }
    if (equipment === 'bench-rope-cable' && joint !== 'pull') {
      issues.push(path + '.' + joint + ' is fixed by the lying face pull rig');
      continue;
    }
    if (equipment !== 'bench-rope-cable' && joint === 'pull') {
      issues.push(path + '.pull requires bench-rope-cable equipment');
      continue;
    }
    if (equipment === 'barbell' && (joint === 'upperArm' || joint === 'elbow')) {
      issues.push(path + '.' + joint + ' is fixed by the barbell grip');
      continue;
    }
    const [min, max] = joint === 'upperArm' && isReactionEquipment(equipment)
      ? reactionUpperArmLimits
      : angleLimits[joint as Joint];
    if (!inRange(angle, min, max)) {
      issues.push(path + '.' + joint + ' must be between ' + min + ' and ' + max + ' degrees');
    }
  }
  return issues;
}

function lintMotion(value: unknown, equipment: unknown, path: string): string[] {
  if (value === undefined) return [];
  if (!isReactionEquipment(equipment)) return [path + ' requires a reaction rig'];
  if (!record(value)) return [path + ' must be an object of motion values'];
  const issues = keys(value, Object.keys(motionLimits), path);
  for (const channel of Object.keys(motionLimits) as Motion[]) {
    if (!Object.hasOwn(value, channel)) continue;
    const requiredEquipment = motionEquipment[channel];
    if (requiredEquipment && equipment !== requiredEquipment) {
      issues.push(path + '.' + channel + ' requires ' + requiredEquipment + ' equipment');
      continue;
    }
    const [min, max] = motionLimits[channel];
    if (!inRange(value[channel], min, max)) {
      issues.push(path + '.' + channel + ' must be between ' + min + ' and ' + max);
    }
  }
  return issues;
}

function lintPoses(value: unknown, equipment: unknown): string[] {
  const limit = equipment === 'kettlebell' ? 64 : 16;
  if (!Array.isArray(value) || value.length < 2 || value.length > limit) return ['poses must contain 2–' + limit + ' key poses'];
  let previous = -1;
  return Array.from(value, (pose: unknown, index) => {
    const path = 'poses[' + index + ']';
    if (!record(pose)) return [path + ' must be an object'];
    const issues = keys(pose, poseKeys, path);
    const { atMs, label, angles, motion } = pose;
    if (typeof atMs !== 'number' || !Number.isInteger(atMs) || atMs > 10_000 ||
        (index === 0 ? atMs !== 0 : atMs <= previous)) {
      issues.push(path + '.atMs must start at 0 and then increase in whole milliseconds up to 10000');
    } else {
      previous = atMs;
    }
    if (!text(label, 60)) issues.push(path + '.label must be 1–60 characters');
    return issues.concat(lintAngles(angles, equipment, path + '.angles'), lintMotion(motion, equipment, path + '.motion'));
  }).flat();
}

export function lintClip(value: unknown): string[] {
  if (!record(value)) return ['source must be a clip object'];
  const issues = keys(value, clipKeys, 'clip');
  const { id, title, description, equipment, loop, poses } = value;
  if (typeof id !== 'string' || id.length > 64 || !/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(id)) {
    issues.push('id must be a lowercase slug of at most 64 characters');
  }
  if (!text(title, 80)) issues.push('title must be 1–80 characters');
  if (!text(description, 300)) issues.push('description must be 1–300 characters');
  if (!(equipmentKinds as readonly unknown[]).includes(equipment)) {
    issues.push('equipment must be one of: ' + equipmentKinds.join(', '));
  }
  if (loop !== undefined && typeof loop !== 'boolean') issues.push('loop must be a boolean');
  return issues.concat(lintPoses(poses, equipment));
}
