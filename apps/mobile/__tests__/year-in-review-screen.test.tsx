import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';

jest.mock('expo-router', () => ({
  Stack: { Screen: () => null },
  useLocalSearchParams: () => ({}),
}));

import { YearInReviewScreenShell } from '@/app/year-in-review';
import {
  YearInReviewBanner,
  YearInReviewShareSheet,
  formatSignedCountDelta,
  formatTotalDuration,
  formatVolumeDelta,
} from '@/components/year-in-review';
import { updatePreferences } from '@/src/preferences/hooks';
import { DEFAULT_SPRITE_CHARACTER } from '@/src/sprites/character';
import type { YearInReviewSummary } from '@/src/year-in-review';

import { renderWithTheme } from './helpers/theme';

const readySummary: Extract<YearInReviewSummary, { status: 'ready' }> = {
  status: 'ready',
  reviewYear: 2026,
  isPartial: true,
  totals: {
    sessionCount: 92,
    workingSetCount: 1480,
    totalVolume: 245600,
    totalDurationSec: 3600 * 78 + 60 * 15,
    prCount: 14,
    uniqueExerciseCount: 28,
  },
  previousYear: {
    year: 2025,
    sessionCount: 80,
    workingSetCount: 1500,
    totalVolume: 0,
  },
  consistency: {
    activeWeeks: 46,
    longestWeeklyStreak: 18,
    busiestMonth: { monthIndex: 9, sessionCount: 12 },
    favouriteWeekday: { weekdayIndex: 0, sessionCount: 28 },
    monthlySessions: [6, 7, 8, 7, 8, 9, 6, 7, 8, 12, 8, 6],
  },
  topExercises: [
    {
      exerciseDefinitionId: 'squat',
      name: 'Back Squat',
      sessionCount: 42,
      workingSetCount: 180,
      totalVolume: 96000,
      animation: 'squat',
    },
  ],
  topMuscles: [
    {
      muscleGroupId: 'quads',
      displayName: 'Quads',
      workingSetCount: 1,
      totalVolume: 112000,
    },
  ],
  records: {
    totalCount: 14,
    e1rmCount: 6,
    weightCount: 5,
    volumeCount: 3,
    highlights: [
      {
        sessionId: 's1',
        exerciseDefinitionId: 'squat',
        exerciseName: 'Back Squat',
        achievedAt: new Date(2026, 9, 12),
        kind: 'oneRepMax',
        value: 162.5,
        reps: null,
      },
    ],
  },
};

afterEach(async () => {
  await act(async () => {
    await updatePreferences({ spritesEnabled: false });
  });
});

describe('YearInReviewScreenShell', () => {
  it('renders unavailable state outside December and January when dev override is off', () => {
    renderWithTheme(
      <YearInReviewScreenShell
        allowDevOverride={false}
        now={() => new Date(2026, 5, 15, 12, 0)}
      />,
    );

    expect(screen.getByTestId('year-in-review-unavailable')).toBeTruthy();
  });

  it('hides sprites when spritesEnabled is off and renders Sets, deltas, and accessible months', async () => {
    const load = jest.fn().mockResolvedValue(readySummary);

    renderWithTheme(
      <YearInReviewScreenShell
        allowDevOverride={false}
        load={load}
        now={() => new Date(2026, 11, 25, 12, 0)}
      />,
    );

    await waitFor(() => {
      expect(screen.getByTestId('year-in-review-hero-card')).toBeTruthy();
    });

    expect(load).toHaveBeenCalledWith(2026, true);
    expect(screen.queryByTestId('year-in-review-hero-sprite', { includeHiddenElements: true })).toBeNull();
    expect(screen.queryByTestId('year-in-review-top-exercise-sprite', { includeHiddenElements: true })).toBeNull();
    expect(screen.queryByTestId('year-in-review-records-sprite', { includeHiddenElements: true })).toBeNull();
    expect(screen.getByText('Sets')).toBeTruthy();
    expect(screen.getByText('So far')).toBeTruthy();
    expect(screen.getByText('+12 vs 2025')).toBeTruthy();
    expect(screen.getByText('\u221220 vs 2025')).toBeTruthy();
    expect(screen.getByText('new vs 2025')).toBeTruthy();
    expect(screen.getByText('245.6 t')).toBeTruthy();
    expect(screen.getByText('78h 15m')).toBeTruthy();
    expect(screen.getByText('1 set · 112 t')).toBeTruthy();
    expect(screen.getByLabelText('October: 12 sessions')).toBeTruthy();
  });

  it('renders sprites when spritesEnabled is on', async () => {
    await act(async () => {
      await updatePreferences({ spritesEnabled: true });
    });
    const load = jest.fn().mockResolvedValue(readySummary);

    renderWithTheme(
      <YearInReviewScreenShell
        allowDevOverride={false}
        load={load}
        now={() => new Date(2026, 11, 25, 12, 0)}
      />,
    );

    await waitFor(() => {
      expect(screen.getByTestId('year-in-review-hero-card')).toBeTruthy();
    });

    expect(screen.getByTestId('year-in-review-hero-sprite', { includeHiddenElements: true })).toBeTruthy();
    expect(screen.getByTestId('year-in-review-top-exercise-sprite', { includeHiddenElements: true })).toBeTruthy();
    expect(screen.getByTestId('year-in-review-records-sprite', { includeHiddenElements: true })).toBeTruthy();
  });

  it('allows dev preview of a past or current year outside December and January', async () => {
    const load = jest.fn().mockResolvedValue({ ...readySummary, reviewYear: 2026, isPartial: true });

    renderWithTheme(
      <YearInReviewScreenShell
        allowDevOverride
        load={load}
        now={() => new Date(2026, 5, 15, 12, 0)}
        yearParam="2026"
      />,
    );

    await waitFor(() => {
      expect(screen.getByTestId('year-in-review-hero-card')).toBeTruthy();
    });
    expect(load).toHaveBeenCalledWith(2026, true);
  });

  it('renders empty state when the year has no workouts and error retry on failure', async () => {
    const load = jest
      .fn()
      .mockRejectedValueOnce(new Error('SQLite busy'))
      .mockResolvedValueOnce({ status: 'empty', reviewYear: 2026, isPartial: false });

    renderWithTheme(
      <YearInReviewScreenShell
        allowDevOverride={false}
        load={load}
        now={() => new Date(2027, 0, 5, 12, 0)}
      />,
    );

    await waitFor(() => {
      expect(screen.getByTestId('year-in-review-error')).toBeTruthy();
    });

    fireEvent.press(screen.getByTestId('year-in-review-retry'));

    await waitFor(() => {
      expect(screen.getByTestId('year-in-review-empty')).toBeTruthy();
    });
  });
});

describe('YearInReviewBanner, formatters and YearInReviewShareSheet', () => {
  it('formats negative deltas with minus sign, zero duration as em-dash, and volume deltas', () => {
    expect(formatSignedCountDelta(10, 14)).toEqual({ text: '\u22124', tone: 'negative' });
    expect(formatSignedCountDelta(10, 10)).toEqual({ text: '0', tone: 'neutral' });
    expect(formatVolumeDelta(1200, 1000)).toEqual({ text: '+20%', tone: 'positive' });
    expect(formatVolumeDelta(800, 1000)).toEqual({ text: '\u221220%', tone: 'negative' });
    expect(formatVolumeDelta(500, 0)).toEqual({ text: 'new', tone: 'new' });
    expect(formatVolumeDelta(0, 0)).toBeNull();
    expect(formatTotalDuration(0)).toBe('—');
  });

  it('honours spritesEnabled on the Today banner and fires open/dismiss callbacks', async () => {
    const onOpen = jest.fn();
    const onDismiss = jest.fn();

    renderWithTheme(
      <YearInReviewBanner
        isPartial
        onDismiss={onDismiss}
        onOpen={onOpen}
        reviewYear={2026}
      />,
    );

    expect(screen.queryByTestId('year-in-review-banner-sprite', { includeHiddenElements: true })).toBeNull();
    fireEvent.press(screen.getByTestId('year-in-review-banner-open'));
    fireEvent.press(screen.getByTestId('year-in-review-banner-dismiss'));
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(onDismiss).toHaveBeenCalledTimes(1);

    await act(async () => {
      await updatePreferences({ spritesEnabled: true });
    });
    expect(screen.getByTestId('year-in-review-banner-sprite', { includeHiddenElements: true })).toBeTruthy();
  });

  it('captures, shares, tolerates release failure, and shows inline error on share failure', async () => {
    const captureImageAction = jest.fn().mockResolvedValue('file:///tmp/year-2026.png');
    const shareImageAction = jest
      .fn()
      .mockRejectedValueOnce(new Error('Share unavailable'))
      .mockResolvedValueOnce(undefined);
    const releaseImageAction = jest.fn().mockImplementation(() => {
      throw new Error('cleanup failed');
    });

    renderWithTheme(
      <YearInReviewShareSheet
        captureImageAction={captureImageAction}
        character={DEFAULT_SPRITE_CHARACTER}
        onClose={jest.fn()}
        releaseImageAction={releaseImageAction}
        shareImageAction={shareImageAction}
        showSprites
        summary={readySummary}
        visible
      />,
    );

    expect(screen.getByTestId('year-in-review-share-sprite', { includeHiddenElements: true })).toBeTruthy();

    fireEvent(screen.getByTestId('year-in-review-share-card').parent!, 'layout', {
      nativeEvent: { layout: { width: 320, height: 480 } },
    });

    fireEvent.press(screen.getByTestId('year-in-review-share-submit'));

    await waitFor(() => {
      expect(screen.getByTestId('year-in-review-share-error')).toBeTruthy();
    });
    expect(releaseImageAction).toHaveBeenCalledWith('file:///tmp/year-2026.png');

    fireEvent.press(screen.getByTestId('year-in-review-share-submit'));
    await waitFor(() => {
      expect(shareImageAction).toHaveBeenCalledTimes(2);
    });
  });
});
