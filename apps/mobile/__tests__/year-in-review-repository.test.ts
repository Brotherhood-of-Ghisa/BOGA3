/* eslint-disable import/first */

jest.mock('@/src/data/bootstrap', () =>
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- hoisted mock factory.
  require('./helpers/local-data').localDataBootstrapModule()
);

import { bootLocalApp, closeLocalData, resetLocalData } from './helpers/local-data';
import { bootstrapLocalDataLayer } from '@/src/data/bootstrap';
import { exerciseDefinitions } from '@/src/data/schema';
import { completeSessionDraft, persistSessionDraftSnapshot } from '@/src/data/session-drafts';
import {
  captureYearShareImage,
  hasYearInReviewData,
  loadYearInReview,
  shareYearImage,
} from '@/src/year-in-review';

beforeEach(async () => {
  resetLocalData();
  await bootLocalApp();
  const db = await bootstrapLocalDataLayer();
  db.insert(exerciseDefinitions)
    .values({ id: 'def-squat', name: 'Back Squat', spriteAnimation: 'squat' })
    .onConflictDoNothing()
    .run();
});

afterEach(() => {
  closeLocalData();
});

async function logCompletedSession({
  id,
  at,
  durationSec,
  setType = null,
  weight = '100',
  reps = '5',
}: {
  id: string;
  at: Date;
  durationSec: number;
  setType?: 'warm_up' | 'rir_2' | null;
  weight?: string;
  reps?: string;
}) {
  const startedAt = new Date(at.getTime() - durationSec * 1000);
  await persistSessionDraftSnapshot({
    sessionId: id,
    gymId: null,
    startedAt,
    exercises: [
      {
        id: `${id}-se1`,
        exerciseDefinitionId: 'def-squat',
        name: 'Back Squat',
        sets: [
          {
            id: `${id}-set1`,
            setType,
            weightValue: weight,
            repsValue: reps,
            performanceStatus: null,
          },
        ],
      },
    ],
  }, { now: at });
  await completeSessionDraft(id, { completedAt: at, now: at });
}

describe('year-in-review repository (real SQLite)', () => {
  it('treats warmup-only completed sessions as uncounted for hasYearInReviewData', async () => {
    await logCompletedSession({
      id: 'sess-warmup',
      at: new Date(2026, 5, 10, 12, 0),
      durationSec: 1200,
      setType: 'warm_up',
      weight: '40',
      reps: '5',
    });

    expect(await hasYearInReviewData(2026)).toBe(false);

    await logCompletedSession({
      id: 'sess-work',
      at: new Date(2026, 5, 12, 12, 0),
      durationSec: 2400,
      setType: 'rir_2',
      weight: '100',
      reps: '5',
    });

    expect(await hasYearInReviewData(2026)).toBe(true);
  });

  it('loads current and previous year summaries, durations and PRs consistently', async () => {
    await logCompletedSession({
      id: 'sess-2025',
      at: new Date(2025, 8, 10, 12, 0),
      durationSec: 1800,
      weight: '90',
      reps: '5',
    });
    await logCompletedSession({
      id: 'sess-2026-1',
      at: new Date(2026, 2, 10, 12, 0),
      durationSec: 3600,
      weight: '110',
      reps: '5',
    });

    const summary = await loadYearInReview({ year: 2026, isPartial: false });
    expect(summary.status).toBe('ready');
    if (summary.status !== 'ready') return;

    expect(summary.totals.sessionCount).toBe(1);
    expect(summary.totals.workingSetCount).toBe(1);
    expect(summary.totals.totalVolume).toBe(550);
    expect(summary.totals.totalDurationSec).toBe(3600);
    expect(summary.totals.prCount).toBeGreaterThanOrEqual(1);
    expect(summary.previousYear).toEqual({
      year: 2025,
      sessionCount: 1,
      workingSetCount: 1,
      totalVolume: 450,
    });
  });

  it('handles year 2000 without throwing on prior-year bounds', async () => {
    const summary = await loadYearInReview({ year: 2000, isPartial: false });
    expect(summary).toEqual({ status: 'empty', reviewYear: 2000, isPartial: false });
  });
});

describe('year-in-review sharing helpers', () => {
  it('rejects invalid capture dimensions and unavailable sharing clients', async () => {
    await expect(captureYearShareImage({} as never, { width: 0, height: 100 })).rejects.toThrow();
    await expect(captureYearShareImage({} as never, { width: 100, height: 0 })).rejects.toThrow();
    await expect(
      shareYearImage('file:///tmp/y.png', 2026, {
        isAvailableAsync: async () => false,
        shareAsync: jest.fn(),
      }),
    ).rejects.toThrow('Image sharing is unavailable on this device.');
  });
});
