import { pickFloorJumpVariant } from './floor-jump';

export type PlatformMotion = {
  ids: readonly string[];
  from: number;
  to: number;
  goal: string | null;
  variant: number;
  step: number;
  phase: 'ready' | 'jump' | 'reps';
};

/** The gym box starts the first jump. Every subsequent landing is an exercise card. */
export function startPlatformMotion(ids: readonly string[]): PlatformMotion {
  return {
    ids, from: 0, to: ids.length ? 1 : 0,
    goal: ids.at(-1) ?? null, variant: 0, step: 0, phase: ids.length ? 'jump' : 'ready',
  };
}

function adjacentLevel(from: number, top: number, toward: number, random: () => number) {
  if (toward > 0 && toward !== from) return from + Math.sign(toward - from);
  if (top === 1) return 1;
  if (from <= 1) return from + 1;
  if (from === top) return top - 1;
  return from + (random() < 0.5 ? -1 : 1);
}

export function advancePlatformMotion(motion: PlatformMotion, random = Math.random): PlatformMotion {
  if (motion.phase === 'ready') return motion;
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
  if (motion.phase === 'ready') return { ...startPlatformMotion(ids), step: motion.step };
  if (ids.length === 0) return { ...startPlatformMotion(ids), step: motion.step + 1 };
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
