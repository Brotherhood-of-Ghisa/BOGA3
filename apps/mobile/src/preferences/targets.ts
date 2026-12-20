export type MuscleSetTargets = {
  readonly weeklyTarget: number;
  readonly weeks: number;
  readonly weeklyTargets?: Readonly<Record<string, number>>;
};

/** The shared denominator for Progress figures and shading ([[comparison.window]]). */
export function musclePeriodTarget(id: string, { weeklyTargets = {}, weeklyTarget, weeks }: MuscleSetTargets): number {
  const weekly = Object.hasOwn(weeklyTargets, id) ? weeklyTargets[id] : weeklyTarget;
  return weekly > 0 && weeks > 0 ? weekly * weeks : NaN;
}

export const muscleTargetAttainment = (count: number, weeklyTarget: number, weeks = 1): number =>
  Math.min(1, Math.max(0, count / weeklyTarget / weeks));

/** Each muscle is capped before averaging; muscles with no sets still count. */
export const groupedTargetAttainment = (
  muscleIds: readonly string[], counts: Readonly<Record<string, number>>, weeklyTarget: number, weeks = 1,
  weeklyTargets: Readonly<Record<string, number>> = {},
): number => muscleIds.length === 0 ? 0 : muscleIds.reduce((total, id) =>
  total + muscleTargetAttainment(counts[id] ?? 0, Object.hasOwn(weeklyTargets, id) ? weeklyTargets[id] : weeklyTarget, weeks), 0) / muscleIds.length;
