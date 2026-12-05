// Today's Plan page, derived: each muscle's sets over the selected Recovery days,
// today and this week, the week's trained and planned days, and the next planned
// sessions. Pure — the repository reads, this decides. Recovery has a
// period of its own ([[comparison.allowed-periods]]); the week is
// [[comparison.window]]'s.

import { sumNumbers } from '../utils/sum.ts';
import type { MuscleDailySets } from '../data/muscle-daily-sets.ts';
import { localDateKey } from '../utils/calendar-weeks.ts';
import { localWeekWindow, startOfLocalDay, type LocalWindow } from '../utils/local-calendar.ts';

/** The most planned sessions the page lists. */
export const NEXT_PLANNED_LIMIT = 3;

export type TodayPlanWindow = {
  /** The three or six local days before today, oldest first (each its 00:00). */
  recoveryDays: Date[];
  /** This calendar week ([[comparison.window]]). */
  week: LocalWindow;
  /** Today's 00:00. */
  today: Date;
  /** What the read covers: the recovery days and this week, until tomorrow's 00:00. */
  read: LocalWindow;
};

export const todayPlanWindow = (now: Date, displayedDays: 4 | 7 = 4): TodayPlanWindow => {
  const today = startOfLocalDay(now);
  const previousDays = displayedDays - 1;
  const recoveryDays = Array.from({ length: previousDays }, (_, index) => startOfLocalDay(now, index - previousDays));
  const week = localWeekWindow(now);
  const start = recoveryDays[0] < week.start ? recoveryDays[0] : week.start;
  return { recoveryDays, week, today, read: { start, end: startOfLocalDay(now, 1) } };
};

export type RecoveryRow = {
  muscleGroupId: string;
  name: string;
  familyName: string;
  /** Sets on each recovery day, oldest first; null for a day without any. */
  days: (number | null)[];
  /** Sets so far today; null for none. Counted in `weekSets`, and so in the order. */
  today: number | null;
  /** Sets this calendar week, today included. */
  weekSets: number;
  /** The muscle's effective weekly target ([[muscle.weekly-targets]]). */
  target: number;
};

/** The default weekly target, and the per-muscle overrides in force, by reported muscle id. */
export type RecoveryTargets = { weeklyTarget: number; overrides: Readonly<Record<string, number>> };

export const recoveryTargetMet = (row: RecoveryRow): boolean => row.weekSets >= row.target;

const sumDays = (byDay: Record<string, number>, keys: string[]) => sumNumbers(keys.map(key => byDay[key] ?? 0));

/**
 * One row per muscle: those still under their weekly target first, then those
 * at or over it. Within each, fewest sets this week first (today's included, so
 * rows move as a workout is logged), then fewest over the recovery days, then
 * the muscles' own order.
 */
export const deriveRecoveryRows = (daily: MuscleDailySets, window: TodayPlanWindow, targets: RecoveryTargets): RecoveryRow[] => {
  const recoveryKeys = window.recoveryDays.map(localDateKey);
  const todayKey = localDateKey(window.today);
  const weekStartKey = localDateKey(window.week.start);
  const rows = daily.muscles.map((muscle, order) => {
    const byDay = daily.sets[muscle.id] ?? {};
    const weekKeys = Object.keys(byDay).filter((key) => key >= weekStartKey);
    return {
      order,
      recent: sumDays(byDay, recoveryKeys),
      row: {
        muscleGroupId: muscle.id,
        name: muscle.displayName,
        familyName: muscle.familyName,
        days: recoveryKeys.map((key) => byDay[key] ?? null),
        today: byDay[todayKey] ?? null,
        weekSets: sumDays(byDay, weekKeys),
        target: Object.hasOwn(targets.overrides, muscle.id) ? targets.overrides[muscle.id] : targets.weeklyTarget,
      },
    };
  });
  const reached = ({ row }: (typeof rows)[number]) => Number(recoveryTargetMet(row));
  rows.sort((left, right) => reached(left) - reached(right) || left.row.weekSets - right.row.weekSets
    || left.recent - right.recent || left.order - right.order);
  return rows.map(({ row }) => row);
};

export type RecoverySection = {
  name: string;
  muscles: RecoveryRow[];
  days: number[];
  today: number;
  creditedWeekSets: number;
  weekTarget: number;
  targetsMet: number;
};

/** Family sections retain recovery order and summarize [[muscle.recovery-target-status]]. */
export const groupRecoveryRows = (rows: RecoveryRow[]): RecoverySection[] => {
  const families = new Map<string, RecoveryRow[]>();
  for (const row of rows) {
    const members = families.get(row.familyName) ?? [];
    members.push(row);
    families.set(row.familyName, members);
  }
  return [...families].map(([name, muscles]) => ({
    name,
    muscles,
    days: muscles[0].days.map((_, index) => sumNumbers(muscles.map(row => row.days[index] ?? 0))),
    today: sumNumbers(muscles.map(row => row.today ?? 0)),
    creditedWeekSets: sumNumbers(muscles.map(row => Math.min(row.weekSets, row.target))),
    weekTarget: sumNumbers(muscles.map(row => row.target)),
    targetsMet: muscles.filter(recoveryTargetMet).length,
  }));
};

/** A plan as the page reads it: its schedule, figures and muscles. */
export type PlannedSessionInput = {
  planId: string;
  title: string;
  scheduledFor: Date;
  completed: boolean;
};

export type PlanWeekDay = {
  date: Date;
  isToday: boolean;
  /** A counted session finished that day. */
  trained: boolean;
  /** Today or later, with a plan still to do. */
  planned: boolean;
};

/**
 * The plans still to do from today's 00:00 to the end of the week, soonest
 * first; one earlier this week that was never done is left out.
 */
export const selectNextPlans = <P extends PlannedSessionInput>(plans: P[], window: TodayPlanWindow): P[] =>
  plans
    .filter((plan) => !plan.completed && plan.scheduledFor >= window.today && plan.scheduledFor < window.week.end)
    .sort((left, right) => left.scheduledFor.getTime() - right.scheduledFor.getTime());

export const derivePlanWeek = (
  window: TodayPlanWindow, sessionDays: string[], plans: PlannedSessionInput[],
): PlanWeekDay[] => {
  const trained = new Set(sessionDays);
  const planned = new Set(selectNextPlans(plans, window).map((plan) => localDateKey(plan.scheduledFor)));
  const todayKey = localDateKey(window.today);
  return Array.from({ length: 7 }, (_, index) => {
    const date = startOfLocalDay(window.week.start, index);
    const key = localDateKey(date);
    return { date, isToday: key === todayKey, trained: trained.has(key), planned: planned.has(key) };
  });
};
