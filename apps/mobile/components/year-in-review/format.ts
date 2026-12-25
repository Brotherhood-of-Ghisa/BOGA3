import type { ChangeTone } from '@/components/ui/change-tone';
import {
  formatOneRepMax,
  formatVolume,
  formatWeight,
  formatWorkingSetCount,
} from '@/src/exercise-calculations/format';
import type { YearInReviewRecordFact } from '@/src/year-in-review';

export { formatWorkingSetCount };

export const SHORT_MONTHS = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
] as const;

export const FULL_MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
] as const;

export const FULL_WEEKDAYS = [
  'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday',
] as const;

const MINUS = '\u2212';

export type YearDeltaDisplay = {
  text: string;
  tone: ChangeTone;
};

/** Formats total volume in metric tonnes (`t`, 1 decimal, trailing `.0` stripped) per [[copy.no-weight-unit]]. */
export function formatTonnes(volumeKgReps: number | null): string {
  if (volumeKgReps === null || !Number.isFinite(volumeKgReps)) return '—';
  const rounded = Math.round((volumeKgReps / 1000) * 10) / 10;
  return `${String(rounded + 0)} t`;
}

/** Formats total training duration (seconds) as `Xh Ym`, `Ym`, or `—` when unavailable. */
export function formatTotalDuration(totalSec: number): string {
  if (!Number.isFinite(totalSec) || totalSec <= 0) return '—';
  const totalMinutes = Math.round(totalSec / 60);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours === 0) return `${minutes}m`;
  if (minutes === 0) return `${hours}h`;
  return `${hours}h ${minutes}m`;
}

/** Formats a signed count delta per [[comparison.change-display]] (`+12`, `−4`, `0`). */
export function formatSignedCountDelta(current: number, previous: number): YearDeltaDisplay {
  const diff = current - previous;
  if (diff > 0) return { text: `+${diff}`, tone: 'positive' };
  if (diff < 0) return { text: `${MINUS}${Math.abs(diff)}`, tone: 'negative' };
  return { text: '0', tone: 'neutral' };
}

/** Formats a Volume delta per [[comparison.change-display]] (`+14%`, `−6%`, `0%`, `new`). */
export function formatVolumeDelta(current: number | null, previous: number | null): YearDeltaDisplay | null {
  if (current === null || previous === null || !Number.isFinite(current) || !Number.isFinite(previous)) {
    return null;
  }
  if (previous <= 0) {
    return current > 0 ? { text: 'new', tone: 'new' } : null;
  }
  const pct = Math.round(((current - previous) / previous) * 100);
  if (!Number.isFinite(pct)) return null;
  if (pct > 0) return { text: `+${pct}%`, tone: 'positive' };
  if (pct < 0) return { text: `${MINUS}${Math.abs(pct)}%`, tone: 'negative' };
  return { text: '0%', tone: 'neutral' };
}

export function formatRecordFactLabel(fact: YearInReviewRecordFact): { kindLabel: string; valueLabel: string } {
  if (fact.kind === 'oneRepMax') {
    return { kindLabel: '1RM', valueLabel: formatOneRepMax(fact.value) };
  }
  if (fact.kind === 'weight') {
    const weight = formatWeight(fact.value);
    return {
      kindLabel: 'Top weight',
      valueLabel: fact.reps !== null ? `${weight} × ${fact.reps}` : weight,
    };
  }
  return { kindLabel: 'Volume', valueLabel: formatVolume(fact.value) };
}

export function formatCount(count: number, singular: string, plural = `${singular}s`): string {
  return `${count} ${count === 1 ? singular : plural}`;
}

export function formatMuscleSetLabel(count: number): string {
  return `${formatWorkingSetCount(count)} ${count === 1 ? 'set' : 'sets'}`;
}
