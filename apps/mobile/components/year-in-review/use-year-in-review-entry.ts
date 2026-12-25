import { useCallback, useEffect, useState } from 'react';
import { AppState } from 'react-native';

import { updatePreferences, useAccountLocalPreferenceState } from '@/src/preferences/hooks';
import { startOfLocalDay } from '@/src/utils/local-calendar';
import { hasYearInReviewData, resolveYearInReviewWindow } from '@/src/year-in-review';

export type YearInReviewAvailability = {
  /** True when the current local date is in Dec/Jan and the user has counted sessions in the reviewed year. */
  available: boolean;
  reviewYear: number | null;
  isPartial: boolean;
};

export type YearInReviewEntryState = YearInReviewAvailability & {
  /** True when the user dismissed the Today banner for this review year. */
  dismissed: boolean;
  dismiss: () => void;
};

type UseYearInReviewOptions = {
  isFocused?: boolean;
  now?: () => Date;
  checkHasData?: (year: number) => Promise<boolean>;
};

const systemNow = () => new Date();

/**
 * Tracks whether Year in Review is active (Dec–Jan) and has data for the target year.
 * Re-evaluates on focus, at local midnight, and on app foreground return.
 */
export function useYearInReviewAvailability({
  isFocused = true,
  now = systemNow,
  checkHasData = hasYearInReviewData,
}: UseYearInReviewOptions = {}): YearInReviewAvailability {
  const [, setTick] = useState(0);
  const [dataCheck, setDataCheck] = useState<{ year: number; hasData: boolean } | null>(null);

  const activeWindow = resolveYearInReviewWindow(now());
  const reviewYear = activeWindow?.reviewYear ?? null;
  const isPartial = activeWindow?.isPartial ?? false;

  useEffect(() => {
    if (!isFocused) return;
    let midnight: ReturnType<typeof setTimeout> | undefined;
    const scheduleNext = () => {
      clearTimeout(midnight);
      const current = now();
      const delay = Math.max(1000, startOfLocalDay(current, 1).getTime() - current.getTime());
      midnight = setTimeout(() => {
        setTick((n) => n + 1);
        scheduleNext();
      }, delay);
    };
    scheduleNext();
    const sub = AppState.addEventListener('change', (state) => {
      if (state !== 'active') return;
      setTick((n) => n + 1);
      scheduleNext();
    });
    return () => {
      sub.remove();
      clearTimeout(midnight);
    };
  }, [isFocused, now]);

  useEffect(() => {
    if (!isFocused || reviewYear === null) return;
    let cancelled = false;
    void checkHasData(reviewYear)
      .then((exists) => {
        if (!cancelled) {
          setDataCheck((prev) =>
            prev?.year === reviewYear && prev.hasData === exists
              ? prev
              : !exists && prev === null
                ? prev
                : { year: reviewYear, hasData: exists },
          );
        }
      })
      .catch(() => {
        if (!cancelled) {
          setDataCheck((prev) => (prev === null ? prev : { year: reviewYear, hasData: false }));
        }
      });
    return () => {
      cancelled = true;
    };
  }, [isFocused, reviewYear, checkHasData]);

  const hasData = reviewYear !== null && dataCheck?.year === reviewYear && dataCheck.hasData;

  return {
    available: hasData,
    reviewYear,
    isPartial,
  };
}

/** Availability plus Today's per-year dismissal state. */
export function useYearInReviewEntry(options: UseYearInReviewOptions = {}): YearInReviewEntryState {
  const { values } = useAccountLocalPreferenceState();
  const availability = useYearInReviewAvailability(options);
  const { reviewYear } = availability;

  const dismiss = useCallback(() => {
    if (reviewYear === null) return;
    void updatePreferences({ yearInReviewDismissedYear: reviewYear });
  }, [reviewYear]);

  return {
    ...availability,
    dismissed: reviewYear !== null && values.yearInReviewDismissedYear === reviewYear,
    dismiss,
  };
}
