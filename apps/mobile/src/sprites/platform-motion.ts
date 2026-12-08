import { pickFloorJumpVariant } from './floor-jump';

export type PlatformMotion = {
  ids: readonly string[];
  from: number;
  to: number;
  goal: string | null;
  variant: number;
  step: number;
  phase: 'jump' | 'reps';
};

/** Ground is level 0. Exercise instances occupy levels 1 through the last card. */
export function startPlatformMotion(ids: readonly string[]): PlatformMotion {
  return {
    ids, from: Math.max(0, ids.length - 1), to: ids.length,
    goal: null, variant: 0, step: 0, phase: 'jump',
  };
}

function adjacentLevel(from: number, top: number, toward: number, random: () => number) {
  if (top === 0) return 0;
  if (toward > 0 && toward !== from) return from + Math.sign(toward - from);
  if (from === 0) return 1;
  if (from === top) return top - 1;
  return from + (random() < 0.5 ? -1 : 1);
}

export function advancePlatformMotion(motion: PlatformMotion, random = Math.random): PlatformMotion {
  if (motion.phase === 'jump' && motion.to > 0) return { ...motion, phase: 'reps' };
  const from = motion.to;
  const toward = motion.goal === null ? 0 : motion.ids.indexOf(motion.goal) + 1;
  return {
    ...motion, from, to: adjacentLevel(from, motion.ids.length, toward, random),
    goal: toward === from ? null : motion.goal,
    variant: pickFloorJumpVariant(motion.variant, random()), step: motion.step + 1, phase: 'jump',
  };
}

export function reconcilePlatformMotion(motion: PlatformMotion, ids: readonly string[]): PlatformMotion {
  if (motion.ids === ids) return motion;
  const previous = new Set(motion.ids);
  const added = ids.filter(id => !previous.has(id)).at(-1);
  const goal = added ?? (motion.goal !== null && ids.includes(motion.goal) ? motion.goal : null);
  const locate = (level: number) => level === 0 ? 0 : ids.indexOf(motion.ids[level - 1]) + 1;
  const from = locate(motion.from);
  const to = locate(motion.to);
  if (from === motion.from && to === motion.to) return { ...motion, ids, goal };

  // If a card disappears mid-flight, start on the closest remaining ledge.
  const floor = to || from || Math.min(motion.to, ids.length);
  return advancePlatformMotion({ ...motion, ids, to: floor, goal, phase: 'reps' }, () => 0.5);
}
