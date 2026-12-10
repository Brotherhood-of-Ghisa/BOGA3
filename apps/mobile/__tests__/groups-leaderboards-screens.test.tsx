import { setExerciseListPreferences } from '@/src/exercise-catalog/list-preferences';
/* eslint-disable import/first */

/**
 * Leaderboards screens (E1.1–E1.3; groups contract): the
 * group screen's Leaderboards segment (podium cards, cache-first under `boards:<groupId>`), the full board route (toggles,
 * empty Certified, paging, lost access, exercise missing, offline), and the
 * history route. The group RPCs are mocked; `group_cache` is the real table on
 * the in-memory SQLite fixture.
 */

import * as mockReact from 'react';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react-native';
import { RefreshControl, StyleSheet, type ViewStyle } from 'react-native';

import { createInMemoryDatabase, type InMemoryDatabaseFixture } from './helpers/in-memory-db';
import { waitForGone } from './helpers/wait-for-gone';

let fixture: InMemoryDatabaseFixture;
const mockCurrentDatabase = () => fixture.database;

jest.mock('@/src/data/bootstrap', () => ({
  bootstrapLocalDataLayer: () => Promise.resolve(mockCurrentDatabase()),
}));

type MockNetInfoListener = (state: { isConnected: boolean | null }) => void;
const mockNetInfoListeners = new Set<MockNetInfoListener>();
jest.mock('@react-native-community/netinfo', () => ({
  __esModule: true,
  default: {
    addEventListener: (listener: MockNetInfoListener) => {
      mockNetInfoListeners.add(listener);
      // Tests that need "offline" from the first render set it before rendering.
      if (mockInitialOnline !== null) listener({ isConnected: mockInitialOnline });
      return () => {
        mockNetInfoListeners.delete(listener);
      };
    },
  },
}));
let mockInitialOnline: boolean | null = null;

const mockRouter = { push: jest.fn(), replace: jest.fn(), back: jest.fn(), dismissTo: jest.fn(),setParams: jest.fn() };
let mockParams: Record<string, string> = {};
jest.mock('expo-router', () => ({
  useRouter: () => mockRouter,
  useLocalSearchParams: () => mockParams,
  useFocusEffect: (callback: () => void | (() => void)) => {
    mockReact.useEffect(() => callback(), [callback]);
  },
  Stack: {
    Screen: ({ options }: { options?: { title?: string; headerRight?: () => mockReact.ReactNode } }) => {
      mockScreenTitle = options?.title ?? null;
      // The header's button renders in place, so tests can press it.
      return options?.headerRight?.() ?? null;
    },
  },
}));
let mockScreenTitle: string | null = null;

const mockUseAuth = jest.fn();
jest.mock('@/src/auth', () => ({ useAuth: () => mockUseAuth() }));

jest.mock('@/src/groups/api', () => {
  const streamRead = jest.fn();
  return {
  ...jest.requireActual('@/src/groups/api'),
  getGroup: jest.fn(),
  listMyGroups: jest.fn(),
  getCompetitionStream: streamRead,
  listCompetitionExercises: jest.fn(),
  getCompetitionPodiums: jest.fn(),
  getCompetitionBoard: jest.fn(),
  getCompetitionRevisions: jest.fn(),
  getCompetitionHistory: jest.fn(),
  getCompetitionRecordsHistory: jest.fn(),
  };
});

import { groupCache } from '@/src/data/schema';
import {
  GroupApiError,
  groupCacheKeys,
  readGroupCache,
  setLastViewedGroupId,
  writeGroupCache,
  type GroupGetResult,
} from '@/src/groups';
import type { CompetitionExerciseWire,CompetitionBoardRowWire,CompetitionBoardWire,CompetitionHistoryWire,CompetitionRecordsHistoryWire } from '@/src/groups/competition-wire';
import { competitionExercise,competitionRow,competitionBoard,competitionCertification,competitionEvent } from './helpers/competition-fixtures';
import * as groupsApi from '@/src/groups/api';


import GroupsTabRoute from '../app/(tabs)/groups';
import { sortPodiumCards } from '@/components/groups/group-leaderboards-page';
import GroupBoardRoute from '../app/group/[groupId]/leaderboards/[exerciseId]/index';
import GroupBoardHistoryRoute from '../app/group/[groupId]/leaderboards/[exerciseId]/history';
import { DEFAULT_APPEARANCE } from '@/components/ui/theme-presets';

import { renderWithTheme, rolesFor } from './helpers/theme';

const roles = rolesFor(DEFAULT_APPEARANCE);

const api = groupsApi as jest.Mocked<typeof groupsApi>;

type TestNode = typeof screen.UNSAFE_root;

/** The nearest ground behind a node: its own or an ancestor's `backgroundColor`. */
const groundOf = (node: TestNode): unknown => {
  for (let current: TestNode | null = node; current; current = current.parent) {
    const ground = (StyleSheet.flatten(current.props.style) as ViewStyle | undefined)?.backgroundColor;
    if (ground !== undefined) return ground;
  }
  return undefined;
};

const USER_ID = 'user-me';
const GROUP_ID = 'group-a';
const EXERCISE_ID = 'ge-bench';
const T0 = new Date(2026, 8, 11, 9, 5).getTime();
const SEP_10 = new Date(2026, 8, 10, 18, 0).getTime();

const exercise=(id: string,name: string,archived=false): CompetitionExerciseWire=>({ ...competitionExercise,
  group_exercise_id: id,name,archived_at_ms: archived?T0:null,rules: { ...competitionExercise.rules,bodyweight_calculations_enabled: false,bodyweight_contribution: 0 } });
const BENCH=exercise(EXERCISE_ID,'Bench Press');
const OLD=exercise('ge-old','Old Squat',true);
const detail: GroupGetResult = {
  group: { group_id: GROUP_ID, name: 'Garage Gym', description: null, member_count: 3, my_role: 'member',
    bodyweight_calculations_enabled: false },
  members: [{ user_id: USER_ID, username: 'me', role: 'member' }],
};

const ordinaryCompetitionRow = { ...competitionRow };
delete ordinaryCompetitionRow.added_e1rm_percent_bw;
const row=(rank: number,userId: string,username: string,overrides: Partial<CompetitionBoardRowWire>={}): CompetitionBoardRowWire=>({
  ...ordinaryCompetitionRow,rank,member: { user_id: userId,username },value: 150-rank*5,unit: 'kg',
  performance: { ...competitionRow.performance,visibility: 'ordinary',weight_value: String(140-rank*5),reps: 2,
    achieved_at_ms: SEP_10,session_id: `s-${userId}`,set_id: `set-${userId}` },...overrides } as CompetitionBoardRowWire);
const boardPage=(rows: CompetitionBoardRowWire[],overrides: Partial<CompetitionBoardWire>={}): CompetitionBoardWire=>({
  ...competitionBoard,group_exercise_id: EXERCISE_ID,rules: BENCH.rules,certified: true,entries: rows,entry_count: rows.length,...overrides });
// The Leaderboards page reads the All scope.
const METRIC_PODIUMS={ contract_version: 4 as const,certified: false,podiums: [
  { exercise: BENCH,board: boardPage([row(1,'u1','Dave',{ certification: competitionCertification }),row(2,'u2','Sam',{ certification: competitionCertification }),row(3,'u3','Kim',{ certification: competitionCertification })],{ me: row(5,USER_ID,'me',{ certification: competitionCertification }),entry_count: 5,certified: false }) },
  { exercise: OLD,board: boardPage([],{ group_exercise_id: 'ge-old',state: 'archived',certified: false }) } ] };
const revision={ rules_revision: 2,representation_version: 4 as const,rules: { bodyweight_calculations_enabled: false,
  bodyweight_contribution: 0,load_input_mode: 'total_load' as const,default_metric: 'e1rm' as const },
  reason: 'initial' as const,legacy: false,published_at_ms: SEP_10,retired_at_ms: null };
const recordsPage=(overrides: Partial<CompetitionRecordsHistoryWire>={}): CompetitionRecordsHistoryWire=>({ contract_version: 4,
  exercise: BENCH,metric: 'e1rm',certified: false,items: [],next_cursor: null,...overrides });
const historyPage=(overrides: Partial<CompetitionHistoryWire>={}): CompetitionHistoryWire=>({ contract_version: 4,
  exercise: BENCH,revision,metric: 'e1rm',certified: true,events: [],next_cursor: null,...overrides });
const seedCache = (cacheKey: string, payload: unknown) =>
  writeGroupCache(fixture.database, { cacheKey, userId: USER_ID, payload, fetchedAtMs: T0 });

const cacheKeys = () =>
  fixture.database
    .select()
    .from(groupCache)
    .all()
    .filter(entry=>!entry.cacheKey.startsWith('group-policy:')).map((entry) => entry.cacheKey)
    .sort();

/** The board route also reads `group:<groupId>` for my role (row detail); board rows themselves are never cached. */
const cacheKeysBesidesGroup = () => cacheKeys().filter((key) => key !== groupCacheKeys.group(GROUP_ID) && key !== groupCacheKeys.groupExercises(GROUP_ID));

const emitNetInfo = (isConnected: boolean) => {
  act(() => {
    for (const listener of mockNetInfoListeners) listener({ isConnected });
  });
};

beforeEach(() => {
  jest.clearAllMocks();
  fixture = createInMemoryDatabase();
  mockNetInfoListeners.clear();
  mockInitialOnline = null;
  mockScreenTitle = null;
  mockUseAuth.mockReturnValue({ isConfigured: true, user: { id: USER_ID } });
  setLastViewedGroupId(null);
  api.getGroup.mockResolvedValue(detail);
  api.listMyGroups.mockResolvedValue({ groups: [detail.group] });
  api.getCompetitionStream.mockResolvedValue({ contract_version: 4,items: [], next_cursor: null, has_more: false });
  api.listCompetitionExercises.mockResolvedValue({ contract_version: 4,exercises: [BENCH, OLD] });
  api.getCompetitionPodiums.mockResolvedValue(METRIC_PODIUMS);
  api.getCompetitionBoard.mockResolvedValue(boardPage([]));
  api.getCompetitionHistory.mockResolvedValue(historyPage());
  api.getCompetitionRecordsHistory.mockResolvedValue(recordsPage());
  api.getCompetitionRevisions.mockResolvedValue({ contract_version: 4,exercise: BENCH,revisions: [revision] });
});

afterEach(() => {
  fixture.close();
});

describe('sortPodiumCards', () => {
  const card = (name: string, latestRecordAtMs: number | null, archived = false) => ({ name, latestRecordAtMs, archived });
  const names = (cards: { name: string }[]) => cards.map((entry) => entry.name);

  it('keeps archived exercises last in either order', () => {
    const cards = [card('Bench', 3, true), card('squat', 1), card('Deadlift', null), card('Row', 5)];
    expect(names(sortPodiumCards(cards, 'name'))).toEqual(['Deadlift', 'Row', 'squat', 'Bench']);
    expect(names(sortPodiumCards(cards, 'recent'))).toEqual(['Row', 'squat', 'Deadlift', 'Bench']);
  });
});

describe('Groups screen Leaderboards segment (E1.1)', () => {
  // A link opens the Stream; the Leaderboards tab is one press away.
  const goToSection = (label: 'Stream' | 'Leaderboards') => {
    fireEvent.press(screen.getByTestId(label === 'Stream' ? 'groups-tab-stream' : 'groups-tab-leaderboards'));
  };
  const openLeaderboards = async () => {
    mockParams = { groupId: GROUP_ID };
    renderWithTheme(<GroupsTabRoute />);
    await screen.findByTestId('groups-tab-glance');
    goToSection('Leaderboards');
  };

  it('updates mounted podium dates when Date format changes, including cached rows', async () => {
    await openLeaderboards();
    const rowId = `group-podium-card-${EXERCISE_ID}-row-1`;
    await waitFor(() => expect(screen.getByTestId(rowId)).toHaveTextContent(/10-09-2026/));
    for (const [dateFormat, expected] of [['MM-DD-YYYY', '09-10-2026'], ['YYYY-MM-DD', '2026-09-10'], ['DD-MM-YYYY', '10-09-2026']] as const) {
      await act(async () => setExerciseListPreferences({ dateFormat }));
      await waitFor(() => expect(screen.getByTestId(rowId)).toHaveTextContent(new RegExp(expected)));
    }
    expect(api.getCompetitionPodiums).toHaveBeenCalledTimes(1);
  });

  it('reads podiums only once the segment opens, caches them under boards:<groupId>, and renders the cards', async () => {
    mockParams = { groupId: GROUP_ID };
    renderWithTheme(<GroupsTabRoute />);
    await screen.findByTestId('groups-tab-glance');
    expect(api.getCompetitionPodiums).not.toHaveBeenCalled();

    goToSection('Leaderboards');
    const bench = await screen.findByTestId(`group-podium-card-${EXERCISE_ID}`);
    expect(api.getCompetitionPodiums).toHaveBeenCalledWith(GROUP_ID, false);

    expect(screen.getByTestId(`group-podium-card-${EXERCISE_ID}-view`)).toHaveTextContent(/^All · 1RM$/);
    expect(screen.getByTestId(`group-podium-card-${EXERCISE_ID}-row-1`)).toHaveTextContent(/Dave.*145\.0.*10-09-2026/);
    expect(screen.getByTestId(`group-podium-card-${EXERCISE_ID}-you`)).toHaveTextContent('You: 5th');
    expect(screen.getByTestId('group-podium-card-ge-old-archived')).toHaveTextContent('Archived');
    expect(screen.getByTestId('group-podium-card-ge-old-empty')).toHaveTextContent('No sets yet');
    expect(screen.queryByTestId('group-podium-card-ge-old-you')).toBeNull();

    await waitFor(() => expect(readGroupCache(fixture.database, groupCacheKeys.boards(GROUP_ID), USER_ID)?.payload).toEqual(METRIC_PODIUMS));

    fireEvent.press(bench);
    expect(mockRouter.push).toHaveBeenCalledWith(`/group/${GROUP_ID}/leaderboards/${EXERCISE_ID}`);
  });

  it('shows every joint bronze in the exercise podium and medal tally', async () => {
    const entries = [row(1, 'u1', 'Dave'), row(2, 'u2', 'Sam'), row(3, 'u3', 'Kim'), row(3, 'u4', 'Blake')];
    api.getCompetitionPodiums.mockResolvedValue({ contract_version: 4, certified: false, podiums: [
      { exercise: BENCH, board: boardPage(entries, { certified: false }) },
    ] });
    await openLeaderboards();
    await screen.findByTestId(`group-podium-card-${EXERCISE_ID}`);
    expect(screen.getAllByTestId(`group-podium-card-${EXERCISE_ID}-row-3`)).toHaveLength(2);
    expect(screen.getByTestId('group-medals-row-u3').props.accessibilityLabel).toContain('Bronze 1');
    expect(screen.getByTestId('group-medals-row-u4').props.accessibilityLabel).toContain('Bronze 1');
    expect(screen.queryByTestId('group-medals-toggle')).toBeNull();
  });

  it('narrows the podium cards by exercise name, ignoring case and outer spaces', async () => {
    await openLeaderboards();
    await screen.findByTestId(`group-podium-card-${EXERCISE_ID}`);
    fireEvent.changeText(screen.getByTestId('group-leaderboards-search'), '  SQUAT ');
    expect(screen.queryByTestId(`group-podium-card-${EXERCISE_ID}`)).toBeNull();
    expect(screen.getByTestId('group-podium-card-ge-old')).toBeTruthy();
    fireEvent.changeText(screen.getByTestId('group-leaderboards-search'), 'deadlift');
    expect(screen.getByTestId('group-leaderboards-no-match')).toHaveTextContent('No exercises match');
    expect(screen.getByTestId('group-medals-row-u1').props.accessibilityLabel).toBe('1st, Dave, Gold 1, Silver 0, Bronze 0');
    expect(screen.queryByTestId('group-podium-card-ge-old')).toBeNull();
    fireEvent.changeText(screen.getByTestId('group-leaderboards-search'), '');
    expect(screen.getByTestId(`group-podium-card-${EXERCISE_ID}`)).toBeTruthy();
    expect(screen.getByTestId('group-podium-card-ge-old')).toBeTruthy();
    expect(screen.queryByTestId('group-leaderboards-no-match')).toBeNull();
  });

  it('orders the cards by name, or by most recent record, newest first and empty podiums last', async () => {
    const DAY = 24 * 60 * 60 * 1000;
    const dated = (exerciseId: string, atMs: number) =>
      boardPage([row(1, 'u1', 'Dave', { performance: { ...row(1, 'u1', 'Dave').performance, achieved_at_ms: atMs } })], {
        group_exercise_id: exerciseId,
        certified: false,
      });
    api.getCompetitionPodiums.mockResolvedValue({ contract_version: 4, certified: false, podiums: [
      { exercise: exercise('ge-squat', 'Squat'), board: boardPage([], { group_exercise_id: 'ge-squat', certified: false }) },
      { exercise: BENCH, board: dated(EXERCISE_ID, SEP_10) },
      { exercise: exercise('ge-dl', 'deadlift'), board: dated('ge-dl', SEP_10 + DAY) },
    ] });
    await openLeaderboards();
    await screen.findByTestId(`group-podium-card-${EXERCISE_ID}`);
    const names = () => screen.getAllByTestId(/^group-podium-card-.+-name$/).map((node) => node.props.children);

    expect(screen.getByTestId('group-leaderboards-order')).toHaveTextContent('Name');
    expect(names()).toEqual(['Bench Press', 'deadlift', 'Squat']);

    fireEvent.press(screen.getByTestId('group-leaderboards-order'));
    expect(screen.getByTestId('group-leaderboards-order')).toHaveTextContent('Recent');
    expect(names()).toEqual(['deadlift', 'Bench Press', 'Squat']);
    expect(screen.getByTestId('group-medals-row-u1').props.accessibilityLabel).toContain('Gold 2');
    // The search narrows the ordered cards.
    fireEvent.changeText(screen.getByTestId('group-leaderboards-search'), 'e');
    expect(names()).toEqual(['deadlift', 'Bench Press']);
  });

  it('shows the empty state when the group has no exercises', async () => {
    api.getCompetitionPodiums.mockResolvedValue({ contract_version: 4,certified: false,podiums: [] });
    await openLeaderboards();
    expect(await screen.findByTestId('group-leaderboards-empty')).toHaveTextContent(/No group exercises yet/);
    expect(screen.queryByTestId('group-leaderboards-search')).toBeNull();
    expect(screen.queryByTestId('group-medals')).toBeNull();
  });

  it('offline: renders cached podiums and requests nothing', async () => {
    seedCache(groupCacheKeys.mine, { groups: [detail.group] });
    seedCache(groupCacheKeys.boards(GROUP_ID), METRIC_PODIUMS);
    mockInitialOnline = false;
    await openLeaderboards();

    expect(await screen.findByTestId(`group-podium-card-${EXERCISE_ID}`)).toBeTruthy();
    expect(screen.getByTestId('group-medals-row-u1').props.accessibilityLabel).toContain('Gold 1');
    expect(screen.getByTestId('group-medals-unranked')).toHaveTextContent('You · Not ranked');
    expect(api.getCompetitionPodiums).not.toHaveBeenCalled();
  });

  it('offline with no cached podiums: the offline empty state', async () => {
    seedCache(groupCacheKeys.mine, { groups: [detail.group] });
    mockInitialOnline = false;
    await openLeaderboards();
    expect(await screen.findByTestId('group-leaderboards-offline-empty-state')).toBeTruthy();
    expect(screen.queryByTestId('group-medals')).toBeNull();
  });

  it('expands and collapses medal holders without fetching or duplicating the own-row footer', async () => {
    api.getCompetitionPodiums.mockResolvedValue({ ...METRIC_PODIUMS, podiums: [METRIC_PODIUMS.podiums[0],
      { exercise: exercise('second', 'Row'), board: boardPage([row(1, 'u1', 'Dave'), row(2, 'u3', 'Kim'), row(3, USER_ID, 'My full name')],
        { group_exercise_id: 'second', certified: false }) }] });
    await openLeaderboards();
    const own = await screen.findByTestId('group-medals-me');
    expect(own.props.accessibilityLabel).toBe('4th, You, My full name, Gold 0, Silver 0, Bronze 1');
    expect(within(screen.getByTestId('group-medals')).getAllByText('You')).toHaveLength(1);
    fireEvent.press(screen.getByTestId('group-medals-toggle'));
    expect(screen.queryByTestId('group-medals-me')).toBeNull();
    expect(screen.getByTestId(`group-medals-row-${USER_ID}`)).toHaveTextContent(/You/);
    expect(screen.getByTestId('group-medals-toggle')).toHaveTextContent('Show less');
    fireEvent.press(screen.getByTestId('group-medals-toggle'));
    expect(screen.getByTestId('group-medals-me')).toBeTruthy();
    expect(screen.queryByTestId(`group-medals-row-${USER_ID}`)).toBeNull();
    expect(api.getCompetitionPodiums).toHaveBeenCalledTimes(1);
  });

  it('updates medals and cards together on refresh, withholding partial rebuilding results', async () => {
    await openLeaderboards();
    await screen.findByTestId('group-medals-row-u1');
    const refresh = async () => {
      await act(async () => screen.UNSAFE_getAllByType(RefreshControl)[0].props.onRefresh());
    };
    const rebuilt = { ...METRIC_PODIUMS, podiums: [{ exercise: BENCH,
      board: boardPage([row(1, USER_ID, 'me')], { certified: false }) }] };
    api.getCompetitionPodiums.mockResolvedValue({ ...rebuilt, podiums: [...rebuilt.podiums,
      { exercise: { ...exercise('rebuilding', 'Squat'), rebuilding: true, published_revision: 1 },
        board: boardPage([], { group_exercise_id: 'rebuilding', state: 'rebuilding', certified: false }) }] });
    await refresh();
    await waitFor(() => expect(screen.getByTestId('group-medals-empty')).toHaveTextContent('Recalculating…'));
    expect(screen.queryByTestId(`group-medals-row-${USER_ID}`)).toBeNull();
    expect(screen.queryByTestId('group-medals-unranked')).toBeNull();
    api.getCompetitionPodiums.mockResolvedValue(rebuilt);
    await refresh();
    await waitFor(() => expect(screen.getByTestId(`group-medals-row-${USER_ID}`).props.accessibilityLabel).toContain('Gold 1'));
    expect(screen.queryByTestId('group-medals-me')).toBeNull();
    expect(screen.getByTestId(`group-podium-card-${EXERCISE_ID}-row-1`)).toHaveTextContent(/You/);
    api.getCompetitionPodiums.mockResolvedValue({ ...rebuilt, podiums: [{ exercise: BENCH, board: boardPage([], { certified: false }) }] });
    await refresh();
    await waitFor(() => expect(screen.getByTestId('group-medals-empty')).toHaveTextContent('No medals yet'));
    expect(screen.getByTestId('group-medals-unranked')).toHaveTextContent('You · Not ranked');
  });

  it('keeps medals on a failed refresh and retries through the existing inline error', async () => {
    await openLeaderboards();
    await screen.findByTestId('group-medals-row-u1');
    api.getCompetitionPodiums.mockRejectedValueOnce(new GroupApiError('INTERNAL', 'read failed'));
    await act(async () => screen.UNSAFE_getAllByType(RefreshControl)[0].props.onRefresh());
    await screen.findByTestId('groups-inline-error');
    expect(screen.getByTestId('group-medals-row-u1').props.accessibilityLabel).toContain('Gold 1');
    fireEvent.press(screen.getByTestId('groups-inline-error-retry'));
    await waitForGone(() => screen.queryByTestId('groups-inline-error'));
  });

  it('NOT_FOUND evicts the podiums and re-reads My groups, which drops the group', async () => {
    await openLeaderboards();
    await screen.findByTestId(`group-podium-card-${EXERCISE_ID}`);
    api.getCompetitionPodiums.mockRejectedValue(new GroupApiError('NOT_FOUND', 'group not found'));
    api.listMyGroups.mockResolvedValue({ groups: [] });

    goToSection('Stream');
    goToSection('Leaderboards');

    expect(await screen.findByTestId('groups-empty-state')).toBeTruthy();
    await waitFor(() => expect(cacheKeys()).not.toContain(groupCacheKeys.boards(GROUP_ID)));
  });
});

describe('Full board (E1.2)', () => {
  const openBoard = (params: Record<string, string> = {}) => {
    mockParams = { groupId: GROUP_ID, exerciseId: EXERCISE_ID, ...params };
    renderWithTheme(<GroupBoardRoute />);
  };

  it('opens on 1RM · All by default', async () => {
    api.getCompetitionBoard.mockResolvedValue(boardPage([row(1, 'u1', 'Dave')], { certified: false }));
    openBoard();
    await screen.findByTestId('group-board-row-1');
    expect(api.getCompetitionBoard).toHaveBeenCalledWith(expect.objectContaining({ metric: 'e1rm', certified: false, cursor: null }));
  });

  it('opens Certified when asked, with the name as the header title; empty Certified offers "See all sets", which reloads All', async () => {
    api.getCompetitionBoard.mockImplementation(async ({ certified }) =>
      certified
        ? boardPage([])
        : boardPage([row(1, 'u1', 'Dave'), row(2, USER_ID, 'me', { certification: competitionCertification }), row(3, 'u4', 'Alex', { former: true })], {
            certified: false,
          }),
    );
    openBoard({ scope: 'certified' });

    expect(await screen.findByTestId('group-board-empty')).toHaveTextContent(/No certified sets yet/);
    expect(api.getCompetitionBoard).toHaveBeenCalledWith(
      expect.objectContaining({ groupId: GROUP_ID, exerciseId: EXERCISE_ID, metric: 'e1rm', certified: true, cursor: null }),
    );
    expect(mockScreenTitle).toBe('Bench Press');

    fireEvent.press(screen.getByTestId('group-board-see-all-button'));
    expect(await screen.findByTestId('group-board-row-1')).toBeTruthy();
    expect(api.getCompetitionBoard).toHaveBeenLastCalledWith(expect.objectContaining({ metric: 'e1rm', certified: false, cursor: null }));

    expect(screen.getByTestId('group-board-row-1-value')).toHaveTextContent('145.0');
    expect(screen.getByTestId('group-board-row-1-detail')).toHaveTextContent('Weight 135.0 × 2');
    expect(screen.getByTestId('group-board-row-1-mark')).toHaveTextContent('uncertified');
    expect(screen.getByTestId('group-board-row-1-mark-uncertified', { includeHiddenElements: true })).toBeTruthy();
    expect(screen.getByTestId('group-board-row-2-member')).toHaveTextContent('You');
    // My row sits on the inset, the others on the card's surface.
    expect(groundOf(screen.getByTestId('group-board-row-2'))).toBe(roles.inset);
    expect(groundOf(screen.getByTestId('group-board-row-1'))).toBe(roles.surface);
    expect(screen.getByTestId('group-board-row-2-mark')).toHaveTextContent('');
    expect(screen.getByTestId('group-board-row-2-mark-certified', { includeHiddenElements: true })).toBeTruthy();
    expect(screen.getByTestId('group-board-row-3-member')).toHaveTextContent('Alex (former)');
  });

  it('honours valid query params; Volume switches in place; History carries the toggles', async () => {
    api.getCompetitionBoard.mockResolvedValue(boardPage([row(1, 'u1', 'Dave', { certification: competitionCertification })], { certified: false }));
    openBoard({ metric: 'e1rm', scope: 'all' });
    await screen.findByTestId('group-board-row-1');
    expect(api.getCompetitionBoard).toHaveBeenLastCalledWith(expect.objectContaining({ metric: 'e1rm', certified: false }));

    api.getCompetitionBoard.mockResolvedValue(boardPage([{ ...row(1,'u1','Dave'),metric: 'volume',unit: 'kg_reps',value: 270 }],{ metric: 'volume',certified: false }));
    fireEvent.press(screen.getByTestId('group-board-metric'));
    await waitFor(() =>
      expect(api.getCompetitionBoard).toHaveBeenLastCalledWith(expect.objectContaining({ metric: 'volume', certified: false, cursor: null })),
    );
    expect(await screen.findByTestId('group-board-row-1-value')).toHaveTextContent('270.0');
    expect(screen.getByTestId('group-board-row-1-detail')).toHaveTextContent('Weight 135.0 × 2');

    fireEvent.press(screen.getByTestId('group-board-options-button'));
    fireEvent.press(screen.getByTestId('group-board-history-button'));
    expect(mockRouter.push).toHaveBeenCalledWith(
      `/group/${GROUP_ID}/leaderboards/${EXERCISE_ID}/history?metric=volume&scope=all`,
    );
  });

  it('invalid params fall back to 1RM · All; Certified rows carry no mark', async () => {
    api.getCompetitionBoard.mockResolvedValue(boardPage([row(1, 'u1', 'Dave', { certification: competitionCertification })], { certified: false }));
    openBoard({ metric: 'reps', scope: 'mine' });
    await screen.findByTestId('group-board-row-1');
    expect(api.getCompetitionBoard).toHaveBeenCalledWith(expect.objectContaining({ metric: 'e1rm', certified: false }));

    screen.unmount();
    api.getCompetitionBoard.mockResolvedValue(boardPage([row(1, 'u1', 'Dave', { certification: competitionCertification })]));
    openBoard({ scope: 'certified' });
    await screen.findByTestId('group-board-row-1');
    expect(screen.queryByTestId('group-board-row-1-mark')).toBeNull();
  });

  it('pages on end-of-list with the cursor, and a failed page offers Retry', async () => {
    const cursor='server-page-token';
    api.getCompetitionBoard
      .mockResolvedValueOnce(boardPage([row(1, 'u1', 'Dave')], { next_cursor: cursor }))
      .mockRejectedValueOnce(new GroupApiError('INTERNAL', 'boom'))
      .mockResolvedValueOnce(boardPage([row(1, 'u1', 'Dave'), row(2, 'u2', 'Sam')]));
    openBoard();
    await screen.findByTestId('group-board-row-1');

    await act(async () => {
      fireEvent(screen.getByTestId('group-board-list'), 'onEndReached');
    });
    expect(api.getCompetitionBoard).toHaveBeenNthCalledWith(2, expect.objectContaining({ cursor }));
    expect(await screen.findByTestId('group-board-load-more-error')).toHaveTextContent(/Couldn't load more rows\. boom/);

    fireEvent.press(screen.getByTestId('group-board-load-more-retry'));
    expect(await screen.findByTestId('group-board-row-2')).toBeTruthy();
    expect(api.getCompetitionBoard).toHaveBeenNthCalledWith(3, expect.objectContaining({ cursor }));
    // The duplicate Dave row from the shifted page renders once.
    expect(screen.getAllByTestId('group-board-row-1')).toHaveLength(1);
    expect(cacheKeysBesidesGroup()).toEqual([]);
  });

  it('shows "Archived · read-only" on an archived exercise', async () => {
    api.getCompetitionBoard.mockResolvedValue(boardPage([], { group_exercise_id: 'ge-old',state: 'archived' }));
    mockParams = { groupId: GROUP_ID, exerciseId: 'ge-old' };
    renderWithTheme(<GroupBoardRoute />);
    expect(await screen.findByTestId('group-board-archived')).toHaveTextContent('Archived · read-only');
  });

  it('group NOT_FOUND evicts and shows lost access', async () => {
    seedCache(groupCacheKeys.boards(GROUP_ID), METRIC_PODIUMS);
    api.getCompetitionBoard.mockRejectedValue(new GroupApiError('NOT_FOUND', 'group not found'));
    api.getGroup.mockRejectedValue(new GroupApiError('NOT_FOUND', 'group not found'));
    api.listCompetitionExercises.mockRejectedValue(new GroupApiError('NOT_FOUND','group not found'));
    openBoard();
    expect(await screen.findByTestId('group-board-lost-access')).toBeTruthy();
    await waitFor(() => expect(cacheKeys()).toEqual([]));
  });

  it('exercise NOT_FOUND shows the exercise-missing state and evicts nothing', async () => {
    seedCache(groupCacheKeys.boards(GROUP_ID), METRIC_PODIUMS);
    api.getCompetitionBoard.mockRejectedValue(new GroupApiError('NOT_FOUND', 'group exercise not found'));
    openBoard();
    expect(await screen.findByTestId('group-board-exercise-missing')).toHaveTextContent(/This exercise isn't in this group/);
    expect(cacheKeysBesidesGroup()).toEqual([groupCacheKeys.boards(GROUP_ID)]);
  });

  it('offline with nothing loaded: the offline empty state; a toggle while offline requests nothing', async () => {
    // NetInfo's first report lands after the mount's request, which fails in transport.
    mockInitialOnline = false;
    api.getCompetitionBoard.mockRejectedValue(new GroupApiError('NETWORK', 'Network request failed.'));
    openBoard();
    expect(await screen.findByTestId('group-board-offline-empty-state')).toBeTruthy();
    await screen.findByTestId('group-board-scope');
    await waitFor(() => expect(api.getCompetitionBoard).toHaveBeenCalled());
    const calls = api.getCompetitionBoard.mock.calls.length;

    fireEvent.press(screen.getByTestId('group-board-scope'));
    expect(await screen.findByTestId('group-board-offline-empty-state')).toBeTruthy();
    expect(api.getCompetitionBoard).toHaveBeenCalledTimes(calls);
  });

  it('going offline keeps loaded rows', async () => {
    api.getCompetitionBoard.mockResolvedValue(boardPage([row(1, 'u1', 'Dave')]));
    openBoard();
    await screen.findByTestId('group-board-row-1');
    emitNetInfo(false);
    expect(screen.getByTestId('group-board-row-1')).toBeTruthy();
  });

  it('a non-network failure with nothing loaded shows the error state with Retry', async () => {
    api.getCompetitionBoard.mockRejectedValueOnce(new GroupApiError('INTERNAL', 'bad payload'));
    openBoard();
    expect(await screen.findByTestId('group-board-error-state')).toHaveTextContent(/Please try again\./);
    expect(screen.queryByText('bad payload')).toBeNull();
    api.getCompetitionBoard.mockResolvedValueOnce(boardPage([row(1, 'u1', 'Dave')]));
    fireEvent.press(screen.getByTestId('group-board-error-state-retry'));
    expect(await screen.findByTestId('group-board-row-1')).toBeTruthy();
  });
});

describe('Competition history',()=>{
  const openHistory=()=>{mockParams={ groupId: GROUP_ID,exerciseId: EXERCISE_ID,scope: 'all' };renderWithTheme(<GroupBoardHistoryRoute />);};
  it('keeps original units and pages with the opaque history cursor',async()=>{
    const value={ role: 'record' as const,metric: 'e1rm' as const,unit: 'kg',value: 142.5,unavailable: false,member: { user_id: 'u1',username: 'Dave' } };
    const event={ ...competitionEvent,event_id: 'r2',sequence: 12,sort_at_ms: SEP_10,member: value.member,
      group: { group_id: GROUP_ID,name: 'Garage Gym' },group_exercise: { group_exercise_id: EXERCISE_ID,name: 'Bench Press' },
      visibility: 'ordinary' as const,record_context: null,values: [value] };
    const performance={ ...competitionRow.performance,visibility: 'ordinary' as const,weight_value: '120',reps: 6 };
    api.getCompetitionRecordsHistory.mockResolvedValueOnce(recordsPage({ next_cursor: 'older-events',items: [{ event,
      previous_best: { ...value,role: 'previous',value: 138 },record: { performance,previous: [],group_record_metrics: [] } }] }))
      .mockResolvedValueOnce(recordsPage({ items: [{ event: { ...event,event_id: 'r1',sequence: 7,member: { user_id: 'u2',username: 'Sam' },
        values: [{ ...value,value: 138,member: { user_id: 'u2',username: 'Sam' } }] },previous_best: null,
        record: { performance: null,previous: [],group_record_metrics: ['e1rm'] } }] }));
    openHistory();expect(await screen.findByTestId('group-board-history-item-r2-figure')).toHaveTextContent('142.5');
    expect(screen.getByTestId('group-board-history-item-r2-detail')).toHaveTextContent('120.0 × 6 · +4.5 on best');
    expect(screen.getByTestId('group-board-history-item-r2')).toHaveProp('accessibilityLabel',expect.stringMatching(/^New best, Dave, .*10-09-2026$/));
    await act(async()=>fireEvent(screen.getByTestId('group-board-history-list'),'onEndReached'));
    expect(api.getCompetitionRecordsHistory).toHaveBeenLastCalledWith(expect.objectContaining({ before: 'older-events' }));
    expect(await screen.findByTestId('group-board-history-item-r1-lead')).toBeTruthy();
    expect(screen.getByTestId('group-board-history-item-r1')).toHaveProp('accessibilityLabel',expect.stringMatching(/^New number one, Sam took #1, 138.0, 5 reps, 10-09-2026$/));
    expect(cacheKeys()).toEqual([groupCacheKeys.groupExercises(GROUP_ID)]);
  });
  it('shows empty history for the selected metric and scope',async()=>{
    openHistory();expect(await screen.findByTestId('group-board-history-empty')).toHaveTextContent('No records yet');
    expect(api.getCompetitionRecordsHistory).toHaveBeenCalledWith(expect.objectContaining({ metric: 'e1rm',certified: false }));
  });
  it('shows lost access when membership ends',async()=>{
    api.getCompetitionRecordsHistory.mockRejectedValue(new GroupApiError('NOT_FOUND','group not found'));
    api.listCompetitionExercises.mockRejectedValue(new GroupApiError('NOT_FOUND','group not found'));openHistory();
    expect(await screen.findByTestId('group-board-history-lost-access')).toBeTruthy();
  });
  it('shows the offline state without a loaded page',async()=>{
    // Keep the public catalogue cached; history itself is online only.
    seedCache(groupCacheKeys.groupExercises(GROUP_ID),{ contract_version: 4,exercises: [BENCH,OLD] });
    mockInitialOnline=false;openHistory();
    expect(await screen.findByTestId('group-board-history-offline-empty-state')).toBeTruthy();
  });
});
