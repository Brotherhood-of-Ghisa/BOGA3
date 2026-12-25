import type { StatsAggregationInput } from '@/src/data/stats';
import { deriveYearInReview, type YearInReviewRecordFact } from '@/src/year-in-review';

const baseTaxonomy = {
  exerciseDefinitions: [
    { id: 'squat', name: 'Back Squat', loadInputMode: 'total_load' as const, bodyweightContribution: 0 },
    { id: 'bench', name: 'Bench Press', loadInputMode: 'total_load' as const, bodyweightContribution: 0 },
  ],
  muscleMappings: [
    { exerciseDefinitionId: 'squat', muscleGroupId: 'quads', role: 'primary' as const },
    { exerciseDefinitionId: 'squat', muscleGroupId: 'glutes', role: 'secondary' as const },
    { exerciseDefinitionId: 'bench', muscleGroupId: 'chest', role: 'primary' as const },
  ],
  muscleGroups: [
    { id: 'quads', displayName: 'Quads', familyName: 'Legs', sortOrder: 1 },
    { id: 'glutes', displayName: 'Glutes', familyName: 'Legs', sortOrder: 2 },
    { id: 'chest', displayName: 'Chest', familyName: 'Chest', sortOrder: 3 },
  ],
};

const emptyInput: StatsAggregationInput = {
  ...baseTaxonomy,
  sessions: [],
  sessionExercises: [],
  exerciseSets: [],
};

describe('deriveYearInReview', () => {
  it('returns empty when no counted sessions exist (including warmup-only sessions)', () => {
    const warmupOnly: StatsAggregationInput = {
      ...baseTaxonomy,
      sessions: [{ id: 's1', completedAt: new Date(2026, 2, 10, 10, 0) }],
      sessionExercises: [{ id: 'se1', sessionId: 's1', exerciseDefinitionId: 'squat' }],
      exerciseSets: [
        {
          id: 'set1',
          sessionExerciseId: 'se1',
          setType: 'warm_up',
          weightValue: '60',
          repsValue: '5',
        },
      ],
    };

    const result = deriveYearInReview({
      reviewYear: 2026,
      isPartial: true,
      current: warmupOnly,
      previous: null,
      durationsBySessionId: new Map([['s1', 1800]]),
      recordFacts: [],
    });

    expect(result).toEqual({ status: 'empty', reviewYear: 2026, isPartial: true });
  });

  it('derives totals, consistency, streaks, top exercises, top muscles, PRs and YoY deltas', () => {
    const current: StatsAggregationInput = {
      ...baseTaxonomy,
      sessions: [
        // Week 1 (Mon Jan 5, 2026)
        { id: 's1', completedAt: new Date(2026, 0, 5, 10, 0) },
        // Week 2 (Mon Jan 12, 2026)
        { id: 's2', completedAt: new Date(2026, 0, 12, 10, 0) },
        // Week 3 (Wed Jan 21, 2026) -> 3-week streak
        { id: 's3', completedAt: new Date(2026, 0, 21, 10, 0) },
        // Gap, then Mon Mar 2, 2026
        { id: 's4', completedAt: new Date(2026, 2, 2, 10, 0) },
      ],
      sessionExercises: [
        { id: 'se1', sessionId: 's1', exerciseDefinitionId: 'squat' },
        { id: 'se2', sessionId: 's2', exerciseDefinitionId: 'squat' },
        { id: 'se3', sessionId: 's2', exerciseDefinitionId: 'bench' },
        { id: 'se4', sessionId: 's3', exerciseDefinitionId: 'squat' },
        { id: 'se5', sessionId: 's4', exerciseDefinitionId: 'bench' },
      ],
      exerciseSets: [
        { id: 'st1', sessionExerciseId: 'se1', setType: 'working', weightValue: '100', repsValue: '5' },
        { id: 'st2', sessionExerciseId: 'se1', setType: 'working', weightValue: '100', repsValue: '5' },
        { id: 'st3', sessionExerciseId: 'se2', setType: 'working', weightValue: '110', repsValue: '5' },
        { id: 'st4', sessionExerciseId: 'se3', setType: 'working', weightValue: '80', repsValue: '8' },
        { id: 'st5', sessionExerciseId: 'se4', setType: 'working', weightValue: '115', repsValue: '5' },
        { id: 'st6', sessionExerciseId: 'se5', setType: 'working', weightValue: '85', repsValue: '5' },
      ],
    };

    const previous: StatsAggregationInput = {
      ...baseTaxonomy,
      sessions: [{ id: 'p1', completedAt: new Date(2025, 4, 5, 10, 0) }],
      sessionExercises: [{ id: 'pse1', sessionId: 'p1', exerciseDefinitionId: 'squat' }],
      exerciseSets: [
        { id: 'pst1', sessionExerciseId: 'pse1', setType: 'working', weightValue: '100', repsValue: '5' },
      ],
    };

    const recordFacts: YearInReviewRecordFact[] = [
      {
        sessionId: 's4',
        exerciseDefinitionId: 'bench',
        exerciseName: 'Bench Press',
        achievedAt: new Date(2026, 2, 2, 10, 0),
        kind: 'weight',
        value: 85,
        reps: 5,
      },
      {
        sessionId: 's3',
        exerciseDefinitionId: 'squat',
        exerciseName: 'Back Squat',
        achievedAt: new Date(2026, 0, 21, 10, 0),
        kind: 'oneRepMax',
        value: 133.2,
        reps: null,
      },
      {
        sessionId: 's3',
        exerciseDefinitionId: 'squat',
        exerciseName: 'Back Squat',
        achievedAt: new Date(2026, 0, 21, 10, 0),
        kind: 'volume',
        value: 575,
        reps: null,
      },
    ];

    const result = deriveYearInReview({
      reviewYear: 2026,
      isPartial: false,
      current,
      previous,
      durationsBySessionId: new Map([
        ['s1', 3600],
        ['s2', 2400],
        ['s3', 3000],
        ['s4', null],
      ]),
      recordFacts,
      exerciseAnimationsById: new Map([
        ['squat', 'squat'],
        ['bench', null],
      ]),
    });

    expect(result.status).toBe('ready');
    if (result.status !== 'ready') return;

    expect(result.totals).toEqual({
      sessionCount: 4,
      workingSetCount: 6,
      totalVolume: 3190,
      totalDurationSec: 9000,
      prCount: 3,
      uniqueExerciseCount: 2,
    });

    expect(result.previousYear).toEqual({
      year: 2025,
      sessionCount: 1,
      workingSetCount: 1,
      totalVolume: 500,
    });

    expect(result.consistency.activeWeeks).toBe(4);
    expect(result.consistency.longestWeeklyStreak).toBe(3);
    expect(result.consistency.busiestMonth).toEqual({ monthIndex: 0, sessionCount: 3 });
    expect(result.consistency.favouriteWeekday).toEqual({ weekdayIndex: 0, sessionCount: 3 });
    expect(result.consistency.monthlySessions[0]).toBe(3);
    expect(result.consistency.monthlySessions[2]).toBe(1);

    expect(result.topExercises[0]).toMatchObject({
      exerciseDefinitionId: 'squat',
      name: 'Back Squat',
      sessionCount: 3,
      workingSetCount: 4,
      animation: 'squat',
    });
    expect(result.topMuscles[0]).toMatchObject({
      muscleGroupId: 'quads',
      displayName: 'Quads',
      workingSetCount: 4,
    });

    expect(result.records.totalCount).toBe(3);
    expect(result.records.e1rmCount).toBe(1);
    expect(result.records.weightCount).toBe(1);
    expect(result.records.volumeCount).toBe(1);
    expect(result.records.highlights).toHaveLength(2);
    expect(result.records.highlights[0].kind).toBe('oneRepMax');
  });

  it('omits previousYear when the prior year has no counted sessions', () => {
    const current: StatsAggregationInput = {
      ...baseTaxonomy,
      sessions: [{ id: 's1', completedAt: new Date(2026, 11, 10, 10, 0) }],
      sessionExercises: [{ id: 'se1', sessionId: 's1', exerciseDefinitionId: 'squat' }],
      exerciseSets: [
        { id: 'st1', sessionExerciseId: 'se1', setType: 'working', weightValue: '100', repsValue: '5' },
      ],
    };

    const result = deriveYearInReview({
      reviewYear: 2026,
      isPartial: true,
      current,
      previous: emptyInput,
      durationsBySessionId: new Map(),
      recordFacts: [],
    });

    expect(result.status).toBe('ready');
    if (result.status !== 'ready') return;
    expect(result.previousYear).toBeNull();
  });

  it('reports null Volume for hold-only years, exercises and muscles', () => {
    const holdOnly: StatsAggregationInput = {
      ...baseTaxonomy,
      sessions: [{ id: 's1', completedAt: new Date(2026, 3, 1, 10, 0) }],
      sessionExercises: [{ id: 'se1', sessionId: 's1', exerciseDefinitionId: 'squat' }],
      exerciseSets: [
        {
          id: 'st1',
          sessionExerciseId: 'se1',
          setType: 'working',
          recordingMode: 'hold',
          durationSec: 60,
          weightValue: '0',
          repsValue: '',
        },
      ],
    };

    const result = deriveYearInReview({
      reviewYear: 2026,
      isPartial: false,
      current: holdOnly,
      previous: null,
      durationsBySessionId: new Map(),
      recordFacts: [],
    });

    expect(result.status).toBe('ready');
    if (result.status !== 'ready') return;
    expect(result.totals.totalVolume).toBeNull();
    expect(result.topExercises[0].totalVolume).toBeNull();
    expect(result.topMuscles[0].totalVolume).toBeNull();
  });

  it('skips an uncalculable set without poisoning the year or exercise Volume', () => {
    const mixed: StatsAggregationInput = {
      ...baseTaxonomy,
      sessions: [{ id: 's1', completedAt: new Date(2026, 3, 1, 10, 0) }],
      sessionExercises: [{ id: 'se1', sessionId: 's1', exerciseDefinitionId: 'squat' }],
      exerciseSets: [
        { id: 'st1', sessionExerciseId: 'se1', setType: 'working', weightValue: '100', repsValue: '5' },
        { id: 'st2', sessionExerciseId: 'se1', setType: 'working', weightValue: 'bad', repsValue: '5' },
      ],
    };

    const result = deriveYearInReview({
      reviewYear: 2026,
      isPartial: false,
      current: mixed,
      previous: null,
      durationsBySessionId: new Map(),
      recordFacts: [],
    });

    expect(result.status).toBe('ready');
    if (result.status !== 'ready') return;
    expect(result.totals.totalVolume).toBe(500);
    expect(result.topExercises[0].totalVolume).toBe(500);
  });
});
