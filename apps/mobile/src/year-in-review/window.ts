import type { LocalWindow } from '@/src/utils/local-calendar';

/**
 * The active Year in Review calendar window (local time):
 * - December (month 11) of year Y reviews year Y (year-to-date).
 * - January (month 0) of year Y reviews the completed year Y - 1.
 * - February through November: inactive (`null`).
 */
export type YearInReviewWindow = {
  reviewYear: number;
  start: Date;
  end: Date;
  /** True during December while the reviewed year is still in progress. */
  isPartial: boolean;
};

const MIN_REVIEW_YEAR = 2000;
const MAX_REVIEW_YEAR = 2100;

const ensureValidDate = (value: Date): Date => {
  if (Number.isNaN(value.getTime())) throw new Error('date must be a valid Date');
  return value;
};

/** Half-open local calendar bounds `[Jan 1 year 00:00, Jan 1 (year + 1) 00:00)`. */
export const yearBounds = (year: number): LocalWindow => {
  if (!Number.isInteger(year) || year < MIN_REVIEW_YEAR || year > MAX_REVIEW_YEAR) {
    throw new Error('year must be a valid calendar year');
  }
  return {
    start: new Date(year, 0, 1),
    end: new Date(year + 1, 0, 1),
  };
};

/** Returns the active review window for `now`, or `null` outside December and January. */
export const resolveYearInReviewWindow = (now: Date = new Date()): YearInReviewWindow | null => {
  ensureValidDate(now);
  const month = now.getMonth();
  const year = now.getFullYear();
  if (month === 11) {
    return { reviewYear: year, ...yearBounds(year), isPartial: true };
  }
  if (month === 0) {
    return { reviewYear: year - 1, ...yearBounds(year - 1), isPartial: false };
  }
  return null;
};

export const isYearInReviewActive = (now: Date = new Date()): boolean =>
  resolveYearInReviewWindow(now) !== null;

/** Parses an optional `?year=YYYY` query param (used for dev previews). */
export const parseReviewYearParam = (raw: unknown): number | null => {
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (typeof value !== 'string' || !/^\d{4}$/.test(value.trim())) return null;
  const parsed = Number(value.trim());
  return parsed >= MIN_REVIEW_YEAR && parsed <= MAX_REVIEW_YEAR ? parsed : null;
};
