/* eslint-disable import/first */

/**
 * The completed-session screen over real data: the production route and its
 * default data client (session snapshot, insights, historical bests, append,
 * delete) over the migrated in-memory SQLite database, seeded through the
 * Maestro harness with the fixtures `exercise-block-history` and
 * `completion-two-prs` (the latter is also what the `ios-data-smoke` share
 * flow loads). Only the native database open, the router, and the
 * native capture/share modules are replaced.
 *
 * `completed-session-detail-screen.test.tsx` keeps the states real data cannot
 * produce: pending/failed/obsolete insight reads, failed writes and loads,
 * double-taps, share failures, and the hardware back handler.
 */

import * as mockReact from 'react';
import { act, fireEvent, renderHook, screen, waitFor, within } from '@testing-library/react-native';
import { eq, inArray } from 'drizzle-orm';

jest.mock('@/src/data/bootstrap', () =>
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- hoisted mock factory.
  require('./helpers/local-data').localDataBootstrapModule()
);

let mockParams: Record<string, string | undefined> = {};
let mockCanGoBack = true;
const mockStackScreen = jest.fn();
const mockPush = jest.fn();
const mockDismissTo = jest.fn();
const mockReplace = jest.fn();
const mockBack = jest.fn();
const mockFocusEffects = new Map<() => void | (() => void), void | (() => void)>();

jest.mock('expo-router', () => ({
  useLocalSearchParams: () => mockParams,
  useNavigation: () => ({ setOptions: jest.fn() }),
  useRouter: () => ({
    push: mockPush,
    replace: mockReplace,
    back: mockBack,
    dismissTo: mockDismissTo,
    canGoBack: () => mockCanGoBack,
  }),
  useFocusEffect: (callback: () => void | (() => void)) => {
    mockReact.useEffect(() => {
      mockFocusEffects.set(callback, callback());
      return () => {
        mockFocusEffects.get(callback)?.();
        mockFocusEffects.delete(callback);
      };
    }, [callback]);
  },
  Stack: {
    Screen: (props: unknown) => {
      mockStackScreen(props);
      return null;
    },
  },
}));

jest.mock('@/src/utils/isDevMode', () => ({ isDevMode: () => true }));

jest.mock('react-native-view-shot', () => ({
  captureRef: jest.fn().mockResolvedValue('file:///tmp/boga-session.png'),
  releaseCapture: jest.fn(),
}));

jest.mock('expo-sharing', () => ({
  isAvailableAsync: jest.fn().mockResolvedValue(true),
  shareAsync: jest.fn().mockResolvedValue(undefined),
}));

import CompletedSessionDetailRoute from '../app/completed-session/[sessionId]';
import { landSessionFloorMini, requestSessionFloorJump, useSessionFloorMini } from '@/components/session-view/session-floor-jump-request';
import {
  __resetBodyweightCalculationPreferenceForTests,
  setBodyweightCalculationsEnabled,
} from '@/src/bodyweight/calculation-preference';
import { saveBodyWeightReading } from '@/src/data/bodyweight';
import { upsertLocalGym } from '@/src/data/local-gyms';
import { StyleSheet } from 'react-native';
import { uiFonts, uiTypography } from '@/components/ui/tokens';
import { exerciseDefinitions, exerciseSets, muscleGroups, sessions } from '@/src/data/schema';
import { invalidateExerciseCatalogCache } from '@/src/exercise-catalog/invalidation';
import { BROAD_MUSCLE_PRESET } from '@/src/data/muscle-report-presets';
import { completeSessionDraft, persistSessionDraftSnapshot } from '@/src/data/session-drafts';
import type { SessionSetTypeValue } from '@/src/data/set-types';
import { configurePersonalEffortPolicy } from '@/src/config/personal-effort';
import { DEFAULT_PERSONAL_EFFORT_POLICY } from '@/src/exercise-calculations/effort-policy';
import { getAccountLocalPreferenceAccountRevision, setAccountLocalPreferences } from '@/src/preferences/account-local';
import { EXERCISE_BLOCK_HISTORY_FIXTURE } from '@/src/maestro/exercise-block-history-fixture';
import {
  bootLocalApp,
  closeLocalData,
  loadMaestroFixture,
  localDatabase,
  resetLocalData,
} from './helpers/local-data';
import { waitForGone } from './helpers/wait-for-gone';
import { DEFAULT_APPEARANCE } from '@/components/ui/theme-presets';

import { renderWithTheme, rolesFor } from './helpers/theme';

const roles = rolesFor(DEFAULT_APPEARANCE);

const ONE_PR = EXERCISE_BLOCK_HISTORY_FIXTURE.onePrCompletionSessionId;
const NO_PR = EXERCISE_BLOCK_HISTORY_FIXTURE.noPrCompletionSessionId;
const UNMAPPED = EXERCISE_BLOCK_HISTORY_FIXTURE.unmappedCompletionSessionId;
const TWO_PRS = EXERCISE_BLOCK_HISTORY_FIXTURE.twoPrCompletionSessionId;
const ONE_PR_SQUAT = 'maestro_m24_completion_one_pr_squat';
const SQUAT_PR = 'session-completion-pr-seed_barbell_back_squat';

// Let the screen's initial reads (session, insights, bests) land inside act.
const settle = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

const triggerFocus = () => {
  for (const [callback, cleanup] of mockFocusEffects) {
    cleanup?.();
    mockFocusEffects.set(callback, callback());
  }
};

const openSession = async (
  params: Record<string, string>,
  fixture: 'exercise-block-history' | 'completion-two-prs' = 'exercise-block-history',
  afterSeed?: () => void,
  afterBoot?: () => void
) => {
  await loadMaestroFixture(fixture);
  afterSeed?.();
  await bootLocalApp();
  afterBoot?.();
  mockParams = params;
  renderWithTheme(<CompletedSessionDetailRoute />);
  // Loaded: the presentation, the detail summary, or one of the missing-session exits.
  await waitFor(() =>
    expect(
      [
        'session-completion-presentation',
        'session-completion-safe-exit',
        'completed-session-detail-summary',
        'view-session-section-sets',
        'completed-session-detail-empty',
      ].some((id) => screen.queryByTestId(id))
    ).toBe(true)
  );
  await settle();
};

const openSets = async () => {
  fireEvent.press(await screen.findByTestId('view-session-section-sets'));
};

// A completed session written through the app's own draft → complete path:
// Barbell Bench Press (mapped) with a warm-up and three working sets, and an
// unmapped Lat Pulldown with one untyped set, 58 minutes at a named gym.
const DESIGN = {
  sessionId: 'design_session',
  bench: 'design_bench',
  pulldown: 'design_pulldown',
  pulldownExerciseId: 'design_unmapped_pulldown',
  gymId: 'design_gym',
} as const;

type SeedSet = {
  weight: string;
  reps: string;
  type: SessionSetTypeValue | null;
  status?: 'planned' | 'unperformed';
};

const toDraftSets = (prefix: string, sets: SeedSet[]) =>
  sets.map(({ weight, reps, type, status }, index) =>
    status === 'planned'
      ? {
          id: `${prefix}_set_${index + 1}`,
          weightValue: '',
          repsValue: '',
          setType: null,
          plannedWeightValue: weight,
          plannedRepsValue: reps,
          plannedSetType: type,
          performanceStatus: 'planned' as const,
        }
      : {
          id: `${prefix}_set_${index + 1}`,
          weightValue: weight,
          repsValue: reps,
          setType: type,
          performanceStatus: status ?? null,
        }
  );

const BENCH_SETS: SeedSet[] = [
  { weight: '135', reps: '8', type: 'warm_up' },
  { weight: '185', reps: '8', type: 'rir_0' },
  { weight: '185', reps: '6', type: 'rir_1' },
  { weight: '185', reps: '5', type: 'rir_3' },
];
const PULLDOWN_SETS: SeedSet[] = [{ weight: '120', reps: '12', type: null }];

// Bench-only sessions before the design session, one per day, each a
// different volume: enough of them make the bench and chest comparisons
// comparable.
const seedPriorBenchSessions = async (count: number) => {
  for (let index = 0; index < count; index += 1) {
    const completedAt = new Date(Date.now() - (index + 2) * 24 * 60 * 60 * 1000);
    const sessionId = `design_prior_${index}`;
    await persistSessionDraftSnapshot(
      {
        sessionId,
        gymId: DESIGN.gymId,
        startedAt: new Date(completedAt.getTime() - 45 * 60 * 1000),
        exercises: [{
          id: `prior_bench_${index}`,
          exerciseDefinitionId: 'seed_barbell_bench_press',
          name: 'Barbell Bench Press',
          sets: toDraftSets(`prior_bench_${index}`, [{ weight: '185', reps: String(8 + index), type: 'rir_0' }]),
        }],
      },
      { now: completedAt }
    );
    await completeSessionDraft(sessionId, { completedAt, now: completedAt });
  }
};

const seedDesignSession = async ({
  benchSets = BENCH_SETS,
  pulldownSets = PULLDOWN_SETS,
  priorBenchSessions = 0,
}: { benchSets?: SeedSet[]; pulldownSets?: SeedSet[]; priorBenchSessions?: number } = {}) => {
  const completedAt = new Date(Date.now() - 60 * 60 * 1000);
  const startedAt = new Date(completedAt.getTime() - 58 * 60 * 1000);
  await upsertLocalGym({ id: DESIGN.gymId, name: 'Westside Barbell Club', now: startedAt });
  localDatabase()
    .insert(exerciseDefinitions)
    .values({
      id: DESIGN.pulldownExerciseId,
      name: 'Lat Pulldown',
      loadInputMode: 'total_load',
      deletedAt: null,
      localDirty: false,
      localUpdatedAtMs: 0,
      createdAt: startedAt,
      updatedAt: startedAt,
    })
    .run();
  const exercises = [
    benchSets.length > 0 && {
      id: DESIGN.bench,
      exerciseDefinitionId: 'seed_barbell_bench_press',
      name: 'Barbell Bench Press',
      sets: toDraftSets(DESIGN.bench, benchSets),
    },
    pulldownSets.length > 0 && {
      id: DESIGN.pulldown,
      exerciseDefinitionId: DESIGN.pulldownExerciseId,
      name: 'Lat Pulldown',
      sets: toDraftSets(DESIGN.pulldown, pulldownSets),
    },
  ].filter((exercise) => exercise !== false);
  await persistSessionDraftSnapshot(
    { sessionId: DESIGN.sessionId, gymId: DESIGN.gymId, startedAt, exercises },
    { now: completedAt }
  );
  await completeSessionDraft(DESIGN.sessionId, { completedAt, now: completedAt });
  await seedPriorBenchSessions(priorBenchSessions);
};

// A completed session the day before the design session, with its exercises.
const seedEarlierDesignSession = async ({ benchSets, pulldownSets }: { benchSets: SeedSet[]; pulldownSets: SeedSet[] }) => {
  const completedAt = new Date(Date.now() - 25 * 60 * 60 * 1000);
  await persistSessionDraftSnapshot(
    {
      sessionId: 'design_earlier',
      gymId: DESIGN.gymId,
      startedAt: new Date(completedAt.getTime() - 45 * 60 * 1000),
      exercises: [
        { id: 'earlier_bench', exerciseDefinitionId: 'seed_barbell_bench_press', name: 'Barbell Bench Press', sets: toDraftSets('earlier_bench', benchSets) },
        { id: 'earlier_pulldown', exerciseDefinitionId: DESIGN.pulldownExerciseId, name: 'Lat Pulldown', sets: toDraftSets('earlier_pulldown', pulldownSets) },
      ],
    },
    { now: completedAt }
  );
  await completeSessionDraft('design_earlier', { completedAt, now: completedAt });
};

const openDesignSession = async (
  params: Record<string, string> = {},
  seed?: Parameters<typeof seedDesignSession>[0]
) => {
  await seedDesignSession(seed);
  await bootLocalApp();
  mockParams = { sessionId: DESIGN.sessionId, ...params };
  renderWithTheme(<CompletedSessionDetailRoute />);
  await waitFor(() =>
    expect(
      ['session-completion-presentation', 'view-session-section-sets', 'completed-session-detail-empty'].some(
        (id) => screen.queryByTestId(id)
      )
    ).toBe(true)
  );
  await settle();
};

const markOnePrDeleted = () => {
  localDatabase().update(sessions).set({ deletedAt: new Date() }).where(eq(sessions.id, ONE_PR)).run();
};

const label = (testID: string) => screen.getByTestId(testID).props.accessibilityLabel;

beforeEach(() => {
  resetLocalData();
  __resetBodyweightCalculationPreferenceForTests();
  mockParams = {};
  mockCanGoBack = true;
  mockStackScreen.mockReset();
  mockPush.mockReset();
  mockDismissTo.mockReset();
  mockReplace.mockReset();
  mockBack.mockReset();
  mockFocusEffects.clear();
});

afterEach(() => {
  closeLocalData();
});

describe('resuming completed sessions over real data', () => {
  it.each(['summary', 'sets'])('resumes from %s through the production data client and opens Train', async (section) => {
    await openDesignSession();
    const account = getAccountLocalPreferenceAccountRevision();
    const request = requestSessionFloorJump(DESIGN.sessionId, account, 'previous-floor')!;
    expect(landSessionFloorMini(request, 0)).toBe(true);
    const before = localDatabase().select().from(sessions).where(eq(sessions.id, DESIGN.sessionId)).get()!;
    if (section === 'sets') await openSets();
    fireEvent.press(screen.getByTestId('completed-session-detail-options-button'));
    expect(screen.getByTestId('completed-session-detail-resume-button')).toBeTruthy();
    fireEvent.press(screen.getByTestId('completed-session-detail-resume-button'));
    await waitFor(() => expect(mockDismissTo).toHaveBeenCalledWith('/train'));
    expect(renderHook(useSessionFloorMini).result.current.parked).toBeNull();
    expect(localDatabase().select().from(sessions).where(eq(sessions.id, DESIGN.sessionId)).get()).toMatchObject({
      id: before.id, startedAt: before.startedAt, gymId: before.gymId, status: 'active', completedAt: null, durationSec: null,
    });
    expect(mockPush).not.toHaveBeenCalled();
  });

  it('hides Resume on deleted sessions and leaves Edit as a completed-history action', async () => {
    await openDesignSession();
    fireEvent.press(screen.getByTestId('completed-session-detail-edit-button'));
    expect(mockPush).toHaveBeenCalledWith(`/session/${DESIGN.sessionId}`);
    expect(localDatabase().select().from(sessions).where(eq(sessions.id, DESIGN.sessionId)).get()?.status).toBe('completed');
    fireEvent.press(screen.getByTestId('completed-session-detail-options-button'));
    fireEvent.press(screen.getByTestId('completed-session-detail-delete-button'));
    await screen.findByTestId('completed-session-detail-deleted-band');
    fireEvent.press(screen.getByTestId('completed-session-detail-options-button'));
    expect(screen.queryByTestId('completed-session-detail-resume-button')).toBeNull();
    expect(screen.getByText('Undelete session')).toBeTruthy();
  });
});

describe('completion presentation over real data', () => {
  it.each(['completion', 'summary'])('refreshes the %s and share comparison when the saved window changes', async presentation => {
    await openSession({ sessionId: ONE_PR, presentation });
    const card = `session-completion-exercise-${ONE_PR_SQUAT}`;
    expect(await screen.findByTestId(`${card}-distribution`)).toBeTruthy();
    act(() => setAccountLocalPreferences({ historyLookbackWeeks: 1 }));
    // The window leaves too few observations: no card at all, the name pooled.
    await waitFor(() =>
      expect(screen.getByTestId('session-completion-comparison-unavailable-exercise')).toHaveTextContent(/Barbell Back Squat/)
    );
    expect(screen.queryByTestId(card)).toBeNull();
    fireEvent.press(screen.getByTestId('session-completion-share-session'));
    expect(screen.queryByTestId(`session-share-exercise-${ONE_PR_SQUAT}`)).toBeNull();
    expect(screen.queryByTestId('session-share-card-exercises')).toBeNull();
  });

  it('shows the one-PR session: its record, sets and muscle row, with no pager', async () => {
    await openSession({ sessionId: ONE_PR, presentation: 'completion' });

    expect(await screen.findByTestId(SQUAT_PR)).toBeTruthy();
    expect(screen.getByTestId('session-completion-presentation')).toBeTruthy();
    expect(screen.getByText('Session summary')).toBeTruthy();
    expect(screen.getByText('Personal records')).toBeTruthy();
    expect(screen.queryByTestId('session-completion-pr-pager')).toBeNull();
    expect(screen.getByTestId('session-completion-sets')).toBeTruthy();
    expect(screen.getByTestId('session-completion-breakdown-muscle-quads')).toBeTruthy();
    expect(screen.getByTestId(`session-completion-exercise-${ONE_PR_SQUAT}`)).toBeTruthy();
  });

  it('shows the two-PR session side by side, with exercise volume and its untagged sets as working sets', async () => {
    await openSession({ sessionId: TWO_PRS, presentation: 'completion' }, 'completion-two-prs');

    expect(await screen.findByTestId(SQUAT_PR)).toBeTruthy();
    expect(screen.getByTestId('session-completion-pr-seed_barbell_bench_press')).toBeTruthy();
    expect(screen.queryByTestId('session-completion-pr-pager')).toBeNull();
    // One fixed heading above the grouping; no subtitle. Scoped: the summary
    // card's `Volume` fact carries the same word.
    expect(within(screen.getByTestId('session-insight-presentation')).getByText('Volume')).toBeTruthy();
    expect(screen.queryByText('Session vs history')).toBeNull();
    // Squat has at least six prior observations; the bench history is shorter.
    expect(screen.getByTestId('session-completion-exercise-maestro_m24_completion_two_prs_squat')).toHaveTextContent(
      /Vol1500/
    );
    expect(screen.getByTestId('session-completion-exercise-maestro_m24_completion_two_prs_squat-distribution')).toBeTruthy();
    expect(screen.queryByTestId('session-completion-exercise-maestro_m24_completion_two_prs_bench-distribution')).toBeNull();
    expect(screen.queryByText(/prior sessions/)).toBeNull();
    // Neither set has an effort; untagged sets are working sets.
    expect(label('session-completion-breakdown-muscle-quads'))
      .toBe('Quads, 1 primary, 0 secondary; volume 750; 2 records');
    expect(screen.queryByText('No mapped working sets for this session.')).toBeNull();
    expect(screen.queryByTestId('session-completion-view-muscle-load')).toBeNull();
  });

  it('keeps a no-PR session informational when the catalog read fails, and Done closes onto Progress', async () => {
    await openSession({ sessionId: NO_PR, presentation: 'completion', maestroCatalog: 'fail-once' });

    expect(await screen.findByText('Muscle breakdown unavailable.')).toBeTruthy();
    expect(screen.getByText('Session summary')).toBeTruthy();
    expect(screen.queryByText('Personal records')).toBeNull();
    expect(screen.getByTestId('session-completion-breakdown-muscle-empty')).toBeTruthy();
    expect(screen.queryByText('Retry session muscle load')).toBeNull();
    expect(screen.queryByTestId('session-completion-view-muscle-load')).toBeNull();

    fireEvent.press(screen.getByTestId('session-completion-done'));
    expect(mockDismissTo).toHaveBeenCalledWith('/progress');
  });

  it('says so when no completed set maps to a muscle', async () => {
    await openSession({ sessionId: UNMAPPED, presentation: 'completion' });

    expect(await screen.findByText('No mapped working sets for this session.')).toBeTruthy();
    expect(screen.getByText('Session summary')).toBeTruthy();
    expect(screen.queryByText('Personal records')).toBeNull();
    expect(screen.queryByTestId('session-completion-view-muscle-load')).toBeNull();
  });

  it('offers one safe exit when the session does not exist', async () => {
    await openSession({ sessionId: 'maestro_missing_session', presentation: 'completion' });

    expect(await screen.findByTestId('session-completion-safe-exit')).toBeTruthy();
    expect(screen.queryByTestId('session-completion-done')).toBeNull();
  });
});

describe('completed-session detail over real data', () => {
  it('reports the user\'s muscles under Broad, in the breakdown and the comparison', async () => {
    await openSession({ sessionId: ONE_PR, presentation: 'summary' }, 'exercise-block-history', undefined, () => {
      for (const muscle of BROAD_MUSCLE_PRESET.muscles) {
        localDatabase().update(muscleGroups).set({ reportGroup: muscle.key }).where(inArray(muscleGroups.id, [...muscle.entries])).run();
      }
      localDatabase().update(muscleGroups).set({ tracked: 0 }).where(eq(muscleGroups.id, 'spinal_erectors')).run();
      invalidateExerciseCatalogCache();
    });

    // Legacy Broad keys with no stored definitions read as the Broad template's combined muscles.
    // Glute Max gets ½ as a Secondary; hidden Spinal Erectors keeps its own ½.
    const glutes = await screen.findByTestId('session-completion-muscle-cm_glutes_hams');
    expect(glutes).toHaveTextContent('Glutes & Hams——0');
    expect(glutes).toHaveProp('accessibilityLabel', 'Glutes & Hams, 0 sets: 0 primary, 0 secondary');
    expect(screen.getByTestId('session-completion-muscle-cm_quads')).toBeTruthy();
    expect(screen.queryByTestId('session-completion-muscle-adductors')).toBeNull();
    expect(screen.queryByTestId('session-completion-muscle-spinal_erectors')).toBeNull();

    fireEvent.press(screen.getByTestId('session-insight-mode-muscle'));
    expect(await screen.findByTestId('session-completion-muscle-comparison-cm_quads')).toBeTruthy();
    expect(screen.queryByTestId('session-completion-muscle-comparison-cm_glutes_hams')).toBeNull();
  });

  it('opens the Summary with the record, switches grouping locally, and lists the sets', async () => {
    await openSession({ sessionId: ONE_PR, presentation: 'summary' });

    expect(await screen.findByTestId(SQUAT_PR)).toBeTruthy();
    expect(screen.getByTestId('view-session-section-summary')).toHaveProp('accessibilityState', {
      selected: true,
    });

    fireEvent.press(screen.getByTestId('session-insight-mode-muscle'));
    expect(await screen.findByTestId('session-completion-muscle-comparison-quads')).toBeTruthy();
    expect(screen.queryByText('Muscle volume')).toBeNull();
    // The share image compares exercises whatever the on-screen grouping.
    fireEvent.press(screen.getByTestId('session-completion-share-session'));
    expect(screen.getByTestId(`session-share-exercise-${ONE_PR_SQUAT}`)).toBeTruthy();
    expect(screen.queryByTestId('session-share-exercise-quads')).toBeNull();
    fireEvent(screen.getByTestId('session-share-preview'), 'accessibilityEscape');
    fireEvent.press(screen.getByTestId('session-insight-mode-exercise'));
    expect(screen.getByTestId(`session-completion-exercise-${ONE_PR_SQUAT}`)).toBeTruthy();

    fireEvent.press(screen.getByTestId('view-session-section-sets'));
    expect(screen.getByTestId(`completed-session-detail-exercise-${ONE_PR_SQUAT}`)).toBeTruthy();
    expect(screen.getByTestId(`completed-session-detail-exercise-${ONE_PR_SQUAT}-record`)).toBeTruthy();
    expect(screen.queryByTestId('session-summary-edit')).toBeNull();
    expect(screen.queryByTestId('session-summary-view-sets')).toBeNull();
    expect(mockPush).not.toHaveBeenCalled();
  });

  it('shows current volume and the unmapped state without a history subtitle', async () => {
    await openSession({ sessionId: UNMAPPED });

    expect(await screen.findByText('No mapped working sets for this session.')).toBeTruthy();
    expect(screen.queryByTestId('session-completion-exercise-maestro_m24_completion_unmapped_exercise')).toBeNull();
    const pooled = screen.getByTestId('session-completion-comparison-unavailable-exercise');
    expect(pooled).toHaveTextContent(/^Comparison unavailable — needs at least 7 sessions/);
    expect(within(pooled).queryByText(/No comparison history yet|Vol|500/)).toBeNull();
    expect(label('completed-session-detail-volume')).toBe('Volume 500');

    fireEvent.press(screen.getByTestId('session-insight-mode-muscle'));
    expect(await screen.findByTestId('session-insight-empty')).toHaveTextContent('No mapped working sets for this session.');
  });

  it('renders the empty state, with a way back, when the session does not exist', async () => {
    await openSession({ sessionId: 'maestro_missing_session' });

    expect(await screen.findByTestId('completed-session-detail-empty')).toBeTruthy();
    expect(screen.getByTestId('completed-session-detail-back')).toBeTruthy();
  });

  it('deletes and undeletes the session in the database, hiding Edit while deleted', async () => {
    await openSession({ sessionId: ONE_PR });
    await screen.findByTestId('completed-session-detail-edit-button');
    const deletedAt = () =>
      localDatabase()
        .select({ deletedAt: sessions.deletedAt })
        .from(sessions)
        .where(eq(sessions.id, ONE_PR))
        .get()?.deletedAt ?? null;

    fireEvent.press(screen.getByTestId('completed-session-detail-options-button'));
    await act(async () => {
      fireEvent.press(screen.getByTestId('completed-session-detail-delete-button'));
    });

    expect(await screen.findByTestId('completed-session-detail-deleted-band')).toBeTruthy();
    expect(screen.queryByTestId('completed-session-detail-edit-button')).toBeNull();
    expect(deletedAt()).not.toBeNull();

    fireEvent.press(screen.getByTestId('completed-session-detail-options-button'));
    expect(screen.getByText('Undelete session')).toBeTruthy();
    await act(async () => {
      fireEvent.press(screen.getByTestId('completed-session-detail-delete-button'));
    });

    await waitForGone(() => screen.queryByTestId('completed-session-detail-deleted-band'));
    expect(screen.getByTestId('completed-session-detail-edit-button')).toBeTruthy();
    expect(deletedAt()).toBeNull();
  });

  it('reads edits back from the database when the screen regains focus', async () => {
    await openSession({ sessionId: ONE_PR });
    await openSets();
    const exerciseCard = await screen.findByTestId(`completed-session-detail-exercise-${ONE_PR_SQUAT}`);
    expect(exerciseCard).toHaveTextContent(/275/);
    expect(exerciseCard).not.toHaveTextContent(/280/);

    localDatabase()
      .update(exerciseSets)
      .set({ weightValue: '280', repsValue: '6' })
      .where(eq(exerciseSets.id, `${ONE_PR_SQUAT}_set`))
      .run();
    act(() => {
      triggerFocus();
    });

    await waitFor(() =>
      expect(screen.getByTestId(`completed-session-detail-exercise-${ONE_PR_SQUAT}`)).toHaveTextContent(
        /280/
      )
    );
  });
});

describe('a session written through the app', () => {
  it('renders loading, then the facts and every performed set in the design language', async () => {
    await seedDesignSession();
    await bootLocalApp();
    mockParams = { sessionId: DESIGN.sessionId };
    renderWithTheme(<CompletedSessionDetailRoute />);

    expect(screen.getByTestId('completed-session-detail-loading')).toBeTruthy();
    await screen.findByTestId('view-session-section-sets');
    // The detail draws its own top bar: no native header.
    expect(mockStackScreen).toHaveBeenLastCalledWith({
      options: { title: 'View Session', headerShown: false },
    });
    // The bar names the session by when it started.
    expect(screen.getByTestId('completed-session-detail-title'))
      .toHaveTextContent(/^(Morning|Afternoon|Evening|Night) training · \d{2}-\d{2}-\d{4}$/);
    expect(screen.getByTestId('completed-session-detail-edit-button')).toBeTruthy();
    expect(label('completed-session-detail-times-start')).toMatch(/^Start \d{2}-\d{2}-\d{4} \d{2}:\d{2}$/);
    expect(label('completed-session-detail-times-duration')).toBe('Duration 58m');
    expect(screen.queryByTestId('completed-session-detail-times-end')).toBeNull();
    expect(label('completed-session-detail-gym')).toBe('Gym Westside Barbell Club');
    expect(label('completed-session-detail-exercises')).toBe('Exercises 2');
    // Working sets only: 185×8 + 185×6 + 185×5 + 120×12, no thousands
    // separator; the 135×8 warm-up is neither a set nor volume.
    expect(label('completed-session-detail-sets')).toBe('Sets 4');
    expect(label('completed-session-detail-volume')).toBe('Volume 4955');
    // Neither exercise can be compared yet, so both are pooled by name.
    expect(await screen.findByTestId('session-completion-comparison-unavailable-exercise')).toHaveTextContent(
      /Barbell Bench PressLat Pulldown/
    );
    expect(screen.queryByTestId(`session-completion-exercise-${DESIGN.bench}`)).toBeNull();

    fireEvent.press(screen.getByTestId('view-session-section-sets'));
    const bench = within(screen.getByTestId(`completed-session-detail-exercise-${DESIGN.bench}`));
    expect(bench.getByText('Barbell Bench Press')).toBeTruthy();
    // Three working sets; the warm-up keeps its row.
    expect(bench.getByTestId(`completed-session-detail-exercise-${DESIGN.bench}-count`)).toHaveTextContent('3 sets');
    for (const type of ['W-Up', 'RIR 0', 'RIR 1', 'RIR 3']) {
      expect(bench.getByText(type)).toBeTruthy();
    }
    expect(
      bench.getByTestId(`completed-session-detail-exercise-${DESIGN.bench}-set-1-values`)
    ).toHaveTextContent('135.0 × 8');
    expect(label(`completed-session-detail-exercise-${DESIGN.bench}-set-2-vol`)).toBe('Vol 1480');
    // The warm-up row keeps its own volume, though the summary leaves it out.
    expect(label(`completed-session-detail-exercise-${DESIGN.bench}-set-1-vol`)).toBe('Vol 1080');
    const pulldown = within(screen.getByTestId(`completed-session-detail-exercise-${DESIGN.pulldown}`));
    expect(pulldown.getByTestId(`completed-session-detail-exercise-${DESIGN.pulldown}-count`)).toHaveTextContent(
      '1 set'
    );
    // No effort reads as an em dash, not `-`.
    expect(pulldown.getByText('—')).toBeTruthy();
    // No collapse, no set table, no tags, and no Append.
    expect(screen.queryByText('Weight')).toBeNull();
    expect(screen.queryByText('Append')).toBeNull();
    expect(screen.queryByTestId('completed-session-detail-deleted-band')).toBeNull();
  });

  // A session restored from the server has no stored weight; the private
  // reading that applies to it stays off the screen in either preference.
  it.each([false, true])(
    'shows no body-weight UI when a reading applies (calculations %s)',
    async (calculations) => {
      await seedDesignSession();
      await act(async () => {
        await setBodyweightCalculationsEnabled(calculations);
        await saveBodyWeightReading({ weightValue: '82', measuredAt: new Date(Date.now() - 3 * 60 * 60 * 1000) });
      });
      await bootLocalApp();
      mockParams = { sessionId: DESIGN.sessionId };
      renderWithTheme(<CompletedSessionDetailRoute />);
      await screen.findByTestId('completed-session-detail-summary');
      await settle();
      expect(screen.queryByText(/Body weight|BW \+|82(\.0)? ?kg/i)).toBeNull();

      fireEvent.press(screen.getByTestId('view-session-section-sets'));
      await screen.findByTestId(`completed-session-detail-exercise-${DESIGN.bench}`);
      expect(screen.queryByText(/Body weight|BW \+|82(\.0)? ?kg/i)).toBeNull();
    }
  );

  it('shows confirmed sets, blank weight as zero, and leaves out exercises with none', async () => {
    await openDesignSession(
      {},
      {
        benchSets: [
          ...BENCH_SETS,
          { weight: '', reps: '5', type: 'rir_0' },
          { weight: '-1', reps: '5', type: 'rir_0' },
          { weight: '500', reps: '10', type: 'rir_0', status: 'unperformed' },
        ],
        pulldownSets: [{ weight: '120', reps: '12', type: null, status: 'planned' }],
      }
    );
    fireEvent.press(screen.getByTestId('view-session-section-sets'));

    // The warm-up keeps its row but is no set.
    expect(screen.getByTestId(`completed-session-detail-exercise-${DESIGN.bench}-count`)).toHaveTextContent(
      '4 sets'
    );
    expect(screen.getByText('0.0 × 5')).toBeTruthy();
    expect(screen.queryByText('-1.0 × 5')).toBeNull();
    expect(screen.queryByText('500.0 × 10')).toBeNull();
    expect(screen.queryByTestId(`completed-session-detail-exercise-${DESIGN.pulldown}`)).toBeNull();
    expect(label('completed-session-detail-sets')).toBe('Sets 4');
  });

  it("counts Sets under the account's effort policy, not the fixed group rule", async () => {
    // By default the technique set is no working set (`Sets 4`); this account counts it.
    configurePersonalEffortPolicy({
      workingSetEfforts: [...DEFAULT_PERSONAL_EFFORT_POLICY.workingSetEfforts, 'technique'],
      volumeEfforts: DEFAULT_PERSONAL_EFFORT_POLICY.volumeEfforts,
    });
    try {
      await openDesignSession(
        { presentation: 'completion' },
        { benchSets: [...BENCH_SETS, { weight: '100', reps: '5', type: 'technique' }] }
      );
      expect(label('session-completion-sets')).toBe('Sets 5');
    } finally {
      configurePersonalEffortPolicy(DEFAULT_PERSONAL_EFFORT_POLICY);
    }
  });

  it('renders the no-PR completion hierarchy and hides ordinary detail actions', async () => {
    await openDesignSession({ presentation: 'completion' });

    // Its own top bar, `Session summary` · Done, and no back gesture.
    expect(mockStackScreen).toHaveBeenLastCalledWith({
      options: { title: 'Session summary', headerShown: false, gestureEnabled: false },
    });
    expect(within(screen.getByTestId('session-completion-top-bar')).getByText('Session summary')).toBeTruthy();
    // The card leads with the session's results and drops gym and duration to
    // a context row, so the gym no longer takes a row of its own.
    expect(screen.getByTestId('session-completion-context'))
      .toHaveTextContent(/Records0Ex2Sets4Volume4955GymWestside Barbell ClubDuration58m/);
    // No record in this session is a valid zero, not a dash.
    expect(label('session-completion-records')).toBe('Records 0');
    expect(label('session-completion-duration')).toBe('Duration 58m');
    // `Ex` is abbreviated on the card and spoken in full.
    expect(label('session-completion-exercises')).toBe('Exercises 2');
    // One set count, the working sets: no separate `Working` fact.
    expect(label('session-completion-sets')).toBe('Sets 4');
    // The same figure View Session shows for this session, from one helper.
    expect(label('session-completion-volume')).toBe('Volume 4955');
    expect(screen.queryByTestId('session-completion-working-sets')).toBeNull();
    expect(label('session-completion-gym')).toBe('Gym Westside Barbell Club');
    expect(screen.queryByTestId('session-completion-personal-records')).toBeNull();
    expect(label('session-completion-breakdown-muscle-chest'))
      .toBe('Pectoralis, 3 primary, 0 secondary; volume 1758; 0 records');
    // Primary-only Sets omit secondary credit; inclusive Volume shares the secondary pool.
    expect(label('session-completion-breakdown-muscle-triceps'))
      .toBe('Triceps, 0 primary, 0 secondary; volume 439; 0 records');
    // The row carries the roles as counted, then the muscle's weighted volume
    // and its record count; a zero is a dash, as the role columns have drawn.
    expect(screen.getByTestId('session-completion-breakdown-muscle-triceps'))
      .toHaveTextContent('Triceps——439—');
    // The page's title is a header; the table carries no formula footnote.
    expect(screen.getByRole('header', { name: 'By muscle' })).toBeTruthy();
    expect(screen.queryByText('Sets = primary + ½ secondary')).toBeNull();
    // No comparison card is drawn: both names sit in one secondary card.
    expect(screen.getByTestId('session-completion-comparison-unavailable-exercise')).toHaveTextContent(
      /Barbell Bench PressLat Pulldown/
    );
    expect(screen.queryByText(/· \d+ working/)).toBeNull();
    expect(screen.queryByText('Numbers in brackets are working sets.')).toBeNull();
    expect(screen.queryByTestId('session-completion-view-muscle-load')).toBeNull();
    expect(screen.queryByTestId('completed-session-detail-action-bar')).toBeNull();
    expect(screen.queryByText('Append')).toBeNull();

    fireEvent.press(screen.getByTestId('session-completion-done'));
    expect(mockDismissTo).toHaveBeenCalledWith('/progress');

    // The share image shows one set count, the working sets.
    fireEvent.press(screen.getByTestId('session-completion-share-session'));
    const shareCard = within(screen.getByTestId('session-share-card'));
    expect(shareCard.getByText('58m · 2 exercises · 4 sets')).toBeTruthy();
    expect(shareCard.queryByText(/working/)).toBeNull();
  });

  it('restores section and grouping on return from editing, re-reading facts, sets and comparisons', async () => {
    // Six bench sessions before this one make the chest comparison comparable,
    // so an edited set changes a card that is actually drawn.
    await openDesignSession({}, { priorBenchSessions: 6 });
    fireEvent.press(screen.getByTestId('session-insight-mode-muscle'));
    const chestBefore = (await screen.findByLabelText(/^Pectoralis,.*Session volume \d+/)).props.accessibilityLabel;
    fireEvent.press(screen.getByTestId('view-session-section-sets'));
    fireEvent.press(screen.getByTestId('completed-session-detail-edit-button'));
    expect(mockPush).toHaveBeenCalledWith(`/session/${DESIGN.sessionId}`);

    await upsertLocalGym({ id: DESIGN.gymId, name: 'Edited gym' });
    localDatabase()
      .update(exerciseSets)
      .set({ weightValue: '200', repsValue: '10' })
      .where(eq(exerciseSets.id, `${DESIGN.bench}_set_2`))
      .run();
    act(() => {
      triggerFocus();
    });

    expect(await screen.findByText('Edited gym')).toBeTruthy();
    expect(screen.getByTestId('view-session-section-sets')).toHaveProp('accessibilityState', { selected: true });
    expect(
      screen.getByTestId(`completed-session-detail-exercise-${DESIGN.bench}-set-2-values`)
    ).toHaveTextContent('200.0 × 10');
    // 200×10 + 185×6 + 185×5 + 120×12.
    expect(label('completed-session-detail-volume')).toBe('Volume 5475');
    fireEvent.press(screen.getByTestId('view-session-section-summary'));
    expect(screen.getByTestId('session-insight-mode-muscle')).toHaveProp('accessibilityState', { selected: true });
    await waitFor(() =>
      expect(screen.getByLabelText(/^Pectoralis,.*Session volume \d+/).props.accessibilityLabel).not.toBe(chestBefore)
    );
  });

  it('draws a card only for the comparison with enough history, and pools the rest by name', async () => {
    await openDesignSession({ presentation: 'completion' }, { priorBenchSessions: 6 });

    // The bench comparison reads the same working sets: 185×8 + 185×6 + 185×5.
    const bench = await screen.findByTestId(`session-completion-exercise-${DESIGN.bench}`);
    expect(bench.findByProps({ accessible: true }).props.accessibilityLabel).toMatch(
      /Barbell Bench Press, 3 sets\. Session volume 3515\..*above median.*twenty-fifth to seventy-fifth percentile/
    );
    expect(screen.getByTestId(`session-completion-exercise-${DESIGN.bench}-distribution`)).toBeTruthy();

    // The pulldown has no history: one secondary card, its name only.
    const pooled = screen.getByTestId('session-completion-comparison-unavailable-exercise');
    expect(pooled).toHaveTextContent(/needs at least 7 sessionsLat Pulldown$/);
    expect(within(pooled).queryByText(/Vol|120|1 set/)).toBeNull();
    expect(screen.queryByTestId(`session-completion-exercise-${DESIGN.pulldown}`)).toBeNull();

    // The muscle tab pools its own shortfalls: chest is comparable, triceps too.
    fireEvent.press(screen.getByTestId('session-insight-mode-muscle'));
    expect(await screen.findByTestId('session-completion-muscle-comparison-chest')).toBeTruthy();
    expect(screen.queryByTestId('session-completion-comparison-unavailable-exercise')).toBeNull();

    // The image carries the drawn card only, never the shortfall card.
    fireEvent.press(screen.getByTestId('session-completion-share-session'));
    expect(screen.getByTestId(`session-share-exercise-${DESIGN.bench}`)).toBeTruthy();
    expect(screen.queryByTestId(`session-share-exercise-${DESIGN.pulldown}`)).toBeNull();
    expect(within(screen.getByTestId('session-share-card')).queryByText(/Building history/)).toBeNull();
  });

  it('resets section and grouping when a different session opens', async () => {
    await openDesignSession();
    fireEvent.press(screen.getByTestId('session-insight-mode-muscle'));
    fireEvent.press(screen.getByTestId('view-session-section-sets'));

    await loadMaestroFixture('exercise-block-history');
    mockParams = { sessionId: ONE_PR };
    screen.rerender(<CompletedSessionDetailRoute />);

    await screen.findByTestId(`session-completion-exercise-${ONE_PR_SQUAT}`);
    expect(screen.getByTestId('view-session-section-summary')).toHaveProp('accessibilityState', { selected: true });
    expect(screen.getByTestId('session-insight-mode-exercise')).toHaveProp('accessibilityState', { selected: true });
  });

  it('pages the summary card breakdown from muscle to exercise, by tap as well as swipe', async () => {
    await openDesignSession({ presentation: 'completion' });

    // Page one is by muscle, and its tab is the selected one.
    expect(screen.getByTestId('session-completion-breakdown-title')).toHaveTextContent('By muscle');
    expect(screen.getByTestId('session-completion-breakdown-dots-muscle').props.accessibilityState)
      .toMatchObject({ selected: true });
    expect(screen.getByTestId('session-completion-breakdown-dots-exercise').props.accessibilityState)
      .toMatchObject({ selected: false });

    // The dots are a tablist, so the swipe is never the only way through.
    fireEvent.press(screen.getByTestId('session-completion-breakdown-dots-exercise'));
    expect(screen.getByTestId('session-completion-breakdown-title')).toHaveTextContent('By exercise');
    expect(screen.getByTestId('session-completion-breakdown-dots-exercise').props.accessibilityState)
      .toMatchObject({ selected: true });

    // The exercise page's four figures: working sets, volume, top weight and
    // records. Its sets and volume are the comparison cards' own figures.
    expect(label(`session-completion-breakdown-exercise-${DESIGN.bench}`))
      .toBe('Barbell Bench Press, 3 sets; volume 3515; top weight 185.0; 0 records');
    // 120 × 12 once: the pulldown's only working set is also its top weight.
    expect(label(`session-completion-breakdown-exercise-${DESIGN.pulldown}`))
      .toBe('Lat Pulldown, 1 set; volume 1440; top weight 120.0; 0 records');
    // Those volumes are the session's 4955 on the card above.
    expect(label('session-completion-volume')).toBe('Volume 4955');
  });

  it('says so when a completed session has no exercises, in completion and in detail', async () => {
    await openDesignSession({ presentation: 'completion' }, { benchSets: [], pulldownSets: [] });

    expect(label('session-completion-sets')).toBe('Sets 0');
    expect(screen.queryByTestId('session-completion-breakdown')).toBeNull();
    expect(screen.queryByTestId('session-completion-view-muscle-load')).toBeNull();
    expect(screen.getByTestId('session-completion-done')).toBeTruthy();

    screen.unmount();
    mockParams = { sessionId: DESIGN.sessionId };
    renderWithTheme(<CompletedSessionDetailRoute />);
    expect(await screen.findByText('No working sets to compare.')).toBeTruthy();
    expect(label('completed-session-detail-sets')).toBe('Sets 0');
    fireEvent.press(screen.getByTestId('view-session-section-sets'));
    expect(screen.getByTestId('completed-session-detail-no-exercises')).toHaveTextContent(
      'No exercises logged in this session.'
    );
    expect(StyleSheet.flatten(screen.getByTestId('completed-session-detail-no-exercises').props.style)).toMatchObject({
      fontFamily: uiFonts.body.family, fontWeight: '400', fontSize: uiTypography.size.base, color: roles.inkMuted,
    });
  });

  it('Edit opens the session view; back returns, or goes to Progress when there is nowhere to return', async () => {
    await openDesignSession();

    fireEvent.press(screen.getByTestId('completed-session-detail-edit-button'));
    expect(mockPush).toHaveBeenCalledWith(`/session/${DESIGN.sessionId}`);
    fireEvent.press(screen.getByTestId('completed-session-detail-back'));
    expect(mockBack).toHaveBeenCalledTimes(1);
    mockCanGoBack = false;
    fireEvent.press(screen.getByTestId('completed-session-detail-back'));
    expect(mockReplace).toHaveBeenCalledWith('/progress');
  });
});

describe('records, sharing and deleted sessions over real data', () => {
  it.each(['completion', 'summary'] as const)(
    'shows both PRs at once and previews the whole session image in %s',
    async (presentation) => {
      await openSession({ sessionId: TWO_PRS, presentation }, 'completion-two-prs');

      const squat = await screen.findByTestId(SQUAT_PR);
      expect(screen.getByTestId('session-completion-pr-seed_barbell_bench_press')).toBeTruthy();
      expect(screen.queryByTestId('session-completion-pr-pager')).toBeNull();
      expect(screen.queryByText('Share PR')).toBeNull();
      // The same band words and record styling as the exercise cards.
      expect(
        within(squat).getByLabelText(/^Barbell Back Squat, 2 records: new 1RM \d+\.\d and top weight \d+\.\d × \d+$/)
      ).toBeTruthy();
      expect(within(squat).getByTestId(`${SQUAT_PR}-record`)).toHaveStyle({ backgroundColor: roles.recordWash });
      expect(within(squat).getByTestId(`${SQUAT_PR}-record-1`)).toHaveTextContent(/^New 1RM · \d+\.\d \+ top weight\d+\.\d × \d+$/);

      fireEvent.press(screen.getByTestId('session-completion-share-session'));
      expect(screen.getByTestId('session-share-preview')).toBeTruthy();
      expect(screen.getByTestId('session-share-card-pr-seed_barbell_back_squat')).toBeTruthy();
      expect(screen.getByTestId('session-share-card-pr-seed_barbell_bench_press')).toBeTruthy();
      expect(screen.getAllByTestId(/^session-share-exercise-/).length).toBeGreaterThan(0);
      // The gym stays private.
      expect(within(screen.getByTestId('session-share-card')).queryByText('Maestro Block History Gym')).toBeNull();
      expect(screen.getByText('Nothing is shared until you choose an app.')).toBeTruthy();
    }
  );

  it('bands the set whose 1RM and Weight beat every earlier session on one line', async () => {
    await openSession({ sessionId: ONE_PR });
    await openSets();

    const band = await screen.findByTestId(`completed-session-detail-exercise-${ONE_PR_SQUAT}-record`);
    expect(band).toHaveTextContent(/^New 1RM · \d+\.\d \+ top weight275\.0 × 5$/);
    expect(label(`completed-session-detail-exercise-${ONE_PR_SQUAT}`)).toMatch(
      /^Barbell Back Squat, 1 set, new 1RM \d+\.\d and top weight 275\.0 × 5$/
    );
  });

  it('compares a split exercise with its own gym only, and shares its plain name', async () => {
    await seedDesignSession();
    // The day before, same gym: Bench 180 × 12 is this gym's bar to beat.
    await seedEarlierDesignSession({
      benchSets: [{ weight: '180', reps: '12', type: 'rir_0' }],
      pulldownSets: [{ weight: '100', reps: '12', type: null }],
    });
    // Another gym, earlier still: far heavier, and pooled it would deny every
    // bench record below ([[gym.split]]).
    const otherGymAt = new Date(Date.now() - 49 * 60 * 60 * 1000);
    await upsertLocalGym({ id: 'design_other_gym', name: 'Iron Temple', now: otherGymAt });
    await persistSessionDraftSnapshot(
      {
        sessionId: 'design_other_gym_session',
        gymId: 'design_other_gym',
        startedAt: new Date(otherGymAt.getTime() - 45 * 60 * 1000),
        exercises: [{
          id: 'other_gym_bench',
          exerciseDefinitionId: 'seed_barbell_bench_press',
          name: 'Barbell Bench Press',
          sets: toDraftSets('other_gym_bench', [{ weight: '250', reps: '10', type: 'rir_0' }]),
        }],
      },
      { now: otherGymAt }
    );
    await completeSessionDraft('design_other_gym_session', { completedAt: otherGymAt, now: otherGymAt });
    localDatabase().update(exerciseDefinitions).set({ splitByGym: true })
      .where(eq(exerciseDefinitions.id, 'seed_barbell_bench_press')).run();
    await bootLocalApp();
    mockParams = { sessionId: DESIGN.sessionId, presentation: 'completion' };
    renderWithTheme(<CompletedSessionDetailRoute />);

    const bench = await screen.findByTestId('session-completion-pr-seed_barbell_bench_press');
    // Exactly the records of the unpooled test below: the Iron Temple session
    // is in another bucket, so it neither sets nor raises this gym's bar.
    expect(within(bench).getByLabelText('Barbell Bench Press, 2 records: new top weight 185.0 × 8; new volume record 3515')).toBeTruthy();
    expect(label('session-completion-records')).toBe('Records 5');

    fireEvent.press(screen.getByTestId('session-completion-share-session'));
    // The share image never names a gym, split exercise or not.
    const shared = screen.getByTestId('session-share-card-pr-seed_barbell_bench_press');
    expect(shared).toHaveTextContent('Barbell Bench PressTop weight185.0 × 8  1RM 236.2');
    for (const gymName of ['Westside Barbell Club', 'Iron Temple']) {
      expect(screen.getByTestId('session-share-preview')).not.toHaveTextContent(gymName);
    }
  });

  it('shows a Weight record beside a 1RM record on completion, the share image and the set cards', async () => {
    await seedDesignSession();
    // The day before: Bench 180 × 12 (a higher 1RM, a lighter Weight), Pulldown 100 × 12.
    await seedEarlierDesignSession({
      benchSets: [{ weight: '180', reps: '12', type: 'rir_0' }],
      pulldownSets: [{ weight: '100', reps: '12', type: null }],
    });
    await bootLocalApp();
    mockParams = { sessionId: DESIGN.sessionId, presentation: 'completion' };
    renderWithTheme(<CompletedSessionDetailRoute />);

    const bench = await screen.findByTestId('session-completion-pr-seed_barbell_bench_press');
    const pulldown = screen.getByTestId(`session-completion-pr-${DESIGN.pulldownExerciseId}`);
    // The card's `Records` counts every record of the session, not the
    // exercises holding them: bench 2 (Top weight, Volume) + pulldown 3.
    expect(label('session-completion-records')).toBe('Records 5');
    // Its 185 × 8 is heavier than 180 × 12 but its 1RM 236.2 is below 254.7: a
    // Weight record; its 3515 volume beats 2160 too.
    expect(within(bench).getByLabelText('Barbell Bench Press, 2 records: new top weight 185.0 × 8; new volume record 3515')).toBeTruthy();
    expect(within(bench).getByTestId('session-completion-pr-seed_barbell_bench_press-record-1')).toHaveTextContent('New top weight185.0 × 8');
    expect(within(bench).getByTestId('session-completion-pr-seed_barbell_bench_press-record-2')).toHaveTextContent('New volume record · 3515');
    expect(within(bench).getByText('185.0 × 8')).toHaveStyle({ color: roles.record });
    expect(within(pulldown).getByLabelText(/^Lat Pulldown, 3 records: new 1RM \d+\.\d and top weight 120\.0 × 12; new volume record 1440$/)).toBeTruthy();

    fireEvent.press(screen.getByTestId('session-completion-share-session'));
    expect(within(screen.getByTestId('session-share-card-personal-records')).getByText('2 new records')).toBeTruthy();
    expect(screen.getByTestId('session-share-card-pr-seed_barbell_bench_press')).toHaveTextContent(
      'Barbell Bench PressTop weight185.0 × 8  1RM 236.2'
    );
    expect(screen.getByTestId(`session-share-card-pr-${DESIGN.pulldownExerciseId}-kind`)).toHaveTextContent('1RM');

    // The detail's set cards band the same records, a line each.
    screen.unmount();
    mockParams = { sessionId: DESIGN.sessionId };
    renderWithTheme(<CompletedSessionDetailRoute />);
    await openSets();
    expect(await screen.findByTestId(`completed-session-detail-exercise-${DESIGN.bench}-record-1`))
      .toHaveTextContent('New top weight185.0 × 8');
    expect(screen.getByTestId(`completed-session-detail-exercise-${DESIGN.bench}-record-2`))
      .toHaveTextContent('New volume record · 3515');
    expect(label(`completed-session-detail-exercise-${DESIGN.bench}`)).toBe(
      'Barbell Bench Press, 3 sets, new top weight 185.0 × 8, new volume record 3515'
    );
    expect(screen.getByTestId(`completed-session-detail-exercise-${DESIGN.pulldown}-record-1`))
      .toHaveTextContent(/^New 1RM · \d+\.\d \+ top weight120\.0 × 12$/);
  });

  it('keeps different record sets separate and a long-name, six-digit Volume-only card compact', async () => {
    await seedDesignSession({
      benchSets: [{ weight: '175', reps: '15', type: 'rir_0' }, { weight: '185', reps: '4', type: 'rir_0' }],
      pulldownSets: [{ weight: '120', reps: '999', type: null }],
    });
    await seedEarlierDesignSession({
      benchSets: [{ weight: '180', reps: '12', type: 'rir_0' }],
      pulldownSets: [{ weight: '150', reps: '50', type: null }],
    });
    localDatabase().update(exerciseDefinitions).set({ name: 'Dumbbell Bulgarian Split Squat' })
      .where(eq(exerciseDefinitions.id, DESIGN.pulldownExerciseId)).run();
    await bootLocalApp();
    mockParams = { sessionId: DESIGN.sessionId, presentation: 'completion' };
    renderWithTheme(<CompletedSessionDetailRoute />);

    const bench = await screen.findByTestId('session-completion-pr-seed_barbell_bench_press');
    expect(within(bench).getByTestId('session-completion-pr-seed_barbell_bench_press-count')).toHaveTextContent('3 records');
    expect(within(bench).getByTestId('session-completion-pr-seed_barbell_bench_press-record-1'))
      .toHaveTextContent(/^New 1RM record · \d+\.\d175\.0 × 15$/);
    expect(within(bench).getByTestId('session-completion-pr-seed_barbell_bench_press-record-2'))
      .toHaveTextContent('New top weight185.0 × 4');
    expect(within(bench).getByTestId('session-completion-pr-seed_barbell_bench_press-record-3'))
      .toHaveTextContent('New volume record · 3365');

    const volumeOnly = screen.getByTestId(`session-completion-pr-${DESIGN.pulldownExerciseId}`);
    expect(within(volumeOnly).getByLabelText('Dumbbell Bulgarian Split Squat, 1 record: new volume record 119880')).toBeTruthy();
    expect(within(volumeOnly).getByText('New volume record · 119880')).toHaveStyle({ color: roles.record });
    expect(within(volumeOnly).queryByText('120.0 × 999')).toBeNull();
    expect(within(volumeOnly).getAllByTestId(/-record-\d+$/)).toHaveLength(1);
  });

  it('opens a deleted session with its band, in Summary, and restores Edit and comparisons on undelete', async () => {
    await openSession({ sessionId: ONE_PR, presentation: 'summary' }, 'exercise-block-history', markOnePrDeleted);

    expect(await screen.findByTestId('completed-session-detail-deleted-band')).toBeTruthy();
    // A deleted session shows no comparisons; they come back with a re-read on undelete.
    expect(screen.queryByTestId(`session-completion-exercise-${ONE_PR_SQUAT}`)).toBeNull();
    expect(screen.getByTestId('view-session-section-summary')).toHaveProp('accessibilityState', { selected: true });
    expect(screen.queryByTestId('completed-session-detail-edit-button')).toBeNull();

    fireEvent.press(screen.getByTestId('completed-session-detail-options-button'));
    expect(screen.getByText('Undelete session')).toBeTruthy();
    await act(async () => {
      fireEvent.press(screen.getByTestId('completed-session-detail-delete-button'));
    });

    expect(await screen.findByTestId('completed-session-detail-edit-button')).toBeTruthy();
    expect(screen.queryByTestId('completed-session-detail-deleted-band')).toBeNull();
    expect(await screen.findByTestId(`session-completion-exercise-${ONE_PR_SQUAT}`)).toBeTruthy();
  });

  it('offers one safe exit to Progress when a completion target was deleted', async () => {
    await openSession({ sessionId: ONE_PR, presentation: 'completion' }, 'exercise-block-history', markOnePrDeleted);

    expect(screen.getByTestId('completed-session-detail-empty')).toBeTruthy();
    expect(screen.queryByTestId('session-completion-presentation')).toBeNull();
    fireEvent.press(screen.getByTestId('session-completion-safe-exit'));
    expect(mockDismissTo).toHaveBeenCalledWith('/progress');
  });
});
