/* eslint-disable import/first */

/**
 * group screens (groups contract): the
 * Groups tab, My groups, the group screen, and the friend's session view.
 * The four read RPCs are mocked; the cache is the real `group_cache` on the
 * shared in-memory SQLite fixture, so cache-first render, offline, and
 * NOT_FOUND eviction run through the production hooks.
 */

import * as mockReact from 'react';
import { Alert, ScrollView } from 'react-native';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';

import { createInMemoryDatabase, type InMemoryDatabaseFixture } from './helpers/in-memory-db';
import { waitForGone } from './helpers/wait-for-gone';
import { cowResult } from './helpers/cow-fixtures';

let fixture: InMemoryDatabaseFixture;
const mockCurrentDatabase = () => fixture.database;

jest.mock('@/src/data/bootstrap', () => ({
  bootstrapLocalDataLayer: () => Promise.resolve(mockCurrentDatabase()),
}));

jest.mock('@react-native-community/netinfo', () => ({
  __esModule: true,
  default: { addEventListener: () => () => undefined },
}));

const mockPush = jest.fn();
const mockDismissTo = jest.fn();
const mockReplace = jest.fn();
let mockParams: Record<string, string> = {};

jest.mock('expo-router', () => ({
  useRouter: () => ({ push: mockPush, back: jest.fn(), replace: mockReplace, dismissTo: mockDismissTo }),
  useLocalSearchParams: () => mockParams,
  useFocusEffect: (callback: () => void | (() => void)) => {
    mockReact.useEffect(() => callback(), [callback]);
  },
  // The header's custom title and right action render inline, so a test can read them.
  Stack: { Screen: ({ options }: { options?: { headerTitle?: unknown; headerRight?: unknown } }) => mockReact.createElement(mockReact.Fragment, null,
    typeof options?.headerTitle === 'function' ? options.headerTitle({ children: '' }) : null,
    typeof options?.headerRight === 'function' ? options.headerRight({}) : null) },
}));

let mockDevMode = false;
jest.mock('@/src/utils/isDevMode', () => ({ isDevMode: () => mockDevMode }));

const mockUseAuth = jest.fn();
jest.mock('@/src/auth', () => ({ useAuth: () => mockUseAuth() }));

jest.mock('@/src/groups/api', () => {
  const streamRead = jest.fn();
  return {
  ...jest.requireActual('@/src/groups/api'),
  ...jest.requireActual('./helpers/cow-fixtures').coWReadMocks(),
  listMyGroups: jest.fn(),
  listCoWs: jest.fn(),
  getGroup: jest.fn(),
  getCompetitionStream: streamRead,
  getCompetitionSession: jest.fn(),
  getCompetitionSessionRecords: jest.fn(),
  updateWorkoutWatch: jest.fn(),
  certifyCompetition: jest.fn(),
  getCompetitionCertification: jest.fn(),
  endCompetitionCertification: jest.fn(),
  listCompetitionExercises: jest.fn(),
  getCompetitionPodiums: jest.fn(),
  getCompetitionPeriodTotals: jest.fn(),
  getPredictionSetting: jest.fn(),
  getPredictionBoard: jest.fn(),
  getPredictionRanking: jest.fn(),
  };
});

import { MainTabs } from '@/components/navigation/main-tabs';
import {
  GroupApiError,
  groupCacheKeys,
  mergeStreamPages,
  readGroupCache,
  getLastViewedGroupId,
  setLastViewedGroupId,
  writeGroupCache,
  type GroupGetResult,
  type GroupSummary,
  type StreamSessionItem,
} from '@/src/groups';
import type { CompetitionCertificationWire,CompetitionSessionRecordsWire,CompetitionStreamWire as GroupStreamResult,CompetitionStreamItemWire as StreamItem,CompetitionSessionDetailWire as GroupSessionDetailResult } from '@/src/groups/competition-wire';
import * as groupsApi from '@/src/groups/api';
import * as notificationApi from '@/src/notifications/api';
import type { CompetitionPeriodWindow } from '@/src/groups/api';
import type { CompetitionPeriodTotalsWire } from '@/src/groups/competition-wire';
import { forgetWorkoutWatch } from '@/src/groups/workout-watch-intent';
import type { WorkoutWatch } from '@/src/groups/workout-watch-wire';
import { SIGN_IN_ROUTE } from '@/src/navigation/routes';
import { resolveMainTab } from '@/src/navigation/main-tabs';

import { boardFixture, rankingFixture } from './helpers/prediction-fixtures';
import GroupsTabRoute from '../app/(tabs)/groups';
import GroupScreenRoute from '../app/group/[groupId]/index';
import GroupMembersRoute from '../app/group/[groupId]/members';
import MyGroupsRoute from '../app/group/mine';
import GroupSessionRoute from '../app/group-session/[memberId]/[sessionId]';

const api = groupsApi as jest.Mocked<typeof groupsApi>;

const USER_ID = 'user-me';
const T0 = new Date(2026, 8, 11, 9, 5).getTime();

const GROUP_A: GroupSummary = { group_id: 'group-a', name: 'Garage Gym', description: 'Early crew', member_count: 3, my_role: 'owner', bodyweight_calculations_enabled: false };
const GROUP_B: GroupSummary = { group_id: 'group-b', name: 'Lunch Lifters', description: null, member_count: 2, my_role: 'member', bodyweight_calculations_enabled: false };

const completedItem = (overrides: Partial<StreamSessionItem> = {}): Extract<StreamItem,{ kind: 'session' }> => {
  const raw: StreamSessionItem={
  kind: 'session',
  key: 'friend-1:s-1',
  sort_at_ms: T0,
  member: { user_id: 'friend-1', username: 'alex' },
  session_id: 's-1',
  groups: [{ group_id: 'group-a', name: 'Garage Gym' }],
  gym_name: 'Iron Temple',
  status: 'completed',
  started_at_ms: T0,
  completed_at_ms: T0 + 3_900_000,
  duration_sec: 3900,
  exercises: [
    {
      session_exercise_id: 'ex-1',
      name: 'Bench Press',
      machine_name: null,
      order_index: 0,
      sets: [
        { set_id: 'b-1', order_index: 0, weight_value: '100', reps_value: '5', set_type: 'working', performance_status: null },
        { set_id: 'b-2', order_index: 1, weight_value: '102.5', reps_value: '5', set_type: 'working', performance_status: null },
      ],
    },
    {
      session_exercise_id: 'ex-2',
      name: 'Barbell Row',
      machine_name: null,
      order_index: 1,
      sets: [{ set_id: 'r-1', order_index: 0, weight_value: '60', reps_value: '10', set_type: 'warm_up', performance_status: null }],
    },
  ],
  ...overrides };
  const { kind,key,sort_at_ms,groups,...session }=raw;
  return { kind,key,sort_at_ms,groups,session: { ...session,exercises: session.exercises.map(exercise=>({ ...exercise,visibility: 'ordinary',exercise_definition_id: null,load_input_mode: 'total_load' })) } };
};

const liveItem = completedItem({
  key: 'friend-2:s-2',
  sort_at_ms: T0 + 60_000,
  member: { user_id: 'friend-2', username: 'sam' },
  session_id: 's-2',
  groups: [{ group_id: 'group-b', name: 'Lunch Lifters' }],
  status: 'active',
  started_at_ms: T0 + 60_000,
  completed_at_ms: null,
  duration_sec: null,
});

const joinedItem: Extract<StreamItem,{ kind: 'membership' }> = {
  kind: 'membership',
  key: 'm-1:joined',
  sort_at_ms: T0 - 60_000,
  event: 'joined',
  group: { group_id: 'group-a', name: 'Garage Gym' },
  member: { user_id: 'friend-3', username: null },
};

const page = (items: StreamItem[], overrides: Partial<GroupStreamResult> = {}): GroupStreamResult => ({
  contract_version: 4,items,
  next_cursor: null,
  has_more: false,
  ...overrides,
});

// At a glance's read: the requested windows, each with the same three members.
const GLANCE_ROWS = [
  { member: { user_id: 'friend-1', username: 'alex' }, working_sets: 12, group_records: 1 },
  { member: { user_id: USER_ID, username: 'me' }, working_sets: 9, group_records: 3 },
  { member: { user_id: 'friend-2', username: 'sam' }, working_sets: 4, group_records: 0 },
];
const periodTotals = (groupId: string, windows: CompetitionPeriodWindow[]): CompetitionPeriodTotalsWire => ({
  contract_version: 4,
  group_id: groupId,
  periods: windows.map((window) => ({ ...window, members: GLANCE_ROWS })),
});

const GROUP_A_DETAIL: GroupGetResult = {
  group: GROUP_A,
  members: [
    { user_id: USER_ID, username: 'me', role: 'owner' },
    { user_id: 'u-admin', username: 'bea', role: 'admin' },
    { user_id: 'friend-1', username: 'alex', role: 'member' },
    { user_id: 'u-anon', username: null, role: 'member' },
  ],
};

const sessionDetail = (overrides: Partial<GroupSessionDetailResult['session']> = {}): GroupSessionDetailResult => ({
  contract_version: 4,group_id: 'group-a',session: {
    member: { user_id: 'friend-1', username: 'alex' },
    session_id: 's-1',
    gym_name: 'Iron Temple',
    status: 'completed',
    started_at_ms: T0,
    completed_at_ms: T0 + 3_900_000,
    duration_sec: 3900,
    exercises: [
      {
        session_exercise_id: 'ex-1',visibility: 'ordinary',exercise_definition_id: null,load_input_mode: 'total_load',
        name: 'Bench Press',
        machine_name: 'Flat bench',
        order_index: 0,
        sets: [
          { set_id: 'set-1', order_index: 0, weight_value: '60', reps_value: '10', set_type: 'warm_up', performance_status: null },
          { set_id: 'set-2', order_index: 1, weight_value: '102.5', reps_value: '5', set_type: 'rir_1', performance_status: null },
          { set_id: 'set-3', order_index: 2, weight_value: '110', reps_value: '5', set_type: 'rir_1', performance_status: 'planned' },
        ],
      },
    ],
    ...overrides,
  },
});

const BENCH = { group_exercise_id: 'ge-bench', name: 'Bench', source_exercise_id: null, archived_at_ms: null,
  rules: { load_input_mode: 'total_load' as const, bodyweight_calculations_enabled: false, bodyweight_contribution: 0, default_metric: 'e1rm' as const, rules_revision: 1 },
  published_revision: 1, rebuilding: false };
const certificationBy = (user_id: string, username: string): CompetitionCertificationWire => ({ certification_id: 'cert-1', metric: 'e1rm',
  certified_by: { user_id, username }, certified_at_ms: T0, observed_rules_revision: 1, ended_at_ms: null, end_reason: null });
/** alex's 102.5 × 5 took #1 on 1RM (since passed by sam) and on Volume, a board the view no longer shows. */
const sessionRecords = ({ member = { user_id: 'friend-1', username: 'alex' }, certification = null as CompetitionCertificationWire | null,
  provisional = false } = {}): CompetitionSessionRecordsWire => ({
  contract_version: 4, group_id: 'group-a', member_user_id: member.user_id, session_id: 's-1',
  records: [{
    event: { event_id: 'ev-1', sequence: 7, kind: 'record', group: { group_id: 'group-a', name: 'Garage Gym' },
      group_exercise: { group_exercise_id: 'ge-bench', name: 'Bench' }, rules_revision: 1, representation_version: 4,
      visibility: 'ordinary', sort_at_ms: T0, member, metric: null, certified: null, reason: null, related_event_id: null,
      session_id: 's-1', set_id: 'set-2', reps: 5, provisional, voided: false,
      values: [{ role: 'record', metric: 'e1rm', unit: 'kg', value: 119.6, unavailable: false, member },
        { role: 'record', metric: 'volume', unit: 'kg_reps', value: 512.5, unavailable: false, member }],
      record_context: { exercise: BENCH, former: false, metrics: [
        { metric: 'e1rm', write_token: 'tok-1rm', eligible: true, certification },
        { metric: 'volume', write_token: 'tok-vol', eligible: true, certification: null }] } },
    boards: [{ metric: 'e1rm', leader: { user_id: 'friend-2', username: 'sam' }, leads: false }, { metric: 'volume', leader: member, leads: true }],
  }],
});

const seed = (cacheKey: string, payload: unknown) =>
  writeGroupCache(fixture.database, { cacheKey, userId: USER_ID, payload, fetchedAtMs: T0 });

const cached = (cacheKey: string) => readGroupCache(fixture.database, cacheKey, USER_ID);

const deferred = <T,>() => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
};

const networkError = () => new GroupApiError('NETWORK', 'Network request failed.');
const notFound = () => new GroupApiError('NOT_FOUND', 'group not found');

const pullToRefresh = async (testID: string) => {
  await act(async () => {
    screen.getByTestId(testID).props.refreshControl.props.onRefresh();
  });
};

const cardID = (key: string) => `group-stream-session-card-${key}`;

// The screen opens At a glance, the second of four pages; a tab names each
// page and moves to it.
const SECTION_TABS: Record<string, string> = { Stream: 'stream', 'At a glance': 'glance', Leaderboards: 'leaderboards', CoWs: 'cows' };
const sectionLabel = () =>
  Object.keys(SECTION_TABS).find(
    (label) => screen.getByTestId(`groups-tab-${SECTION_TABS[label]}`).props.accessibilityState?.selected,
  ) ?? '';
const goToSection = (label: string) => {
  fireEvent.press(screen.getByTestId(`groups-tab-${SECTION_TABS[label]}`));
};
const openStream = async () => {
  await screen.findByTestId('groups-tab-glance');
  goToSection('Stream');
  await screen.findByTestId('groups-stream-list');
};
// The group switch lives in the title.
const pickGroup = (groupId: string) => {
  fireEvent.press(screen.getByTestId('groups-title'));
  fireEvent.press(screen.getByTestId(`groups-switch-${groupId}`));
};
const shownGroupName = () => screen.getByTestId('groups-title-name');

beforeEach(() => {
  jest.clearAllMocks();
  fixture = createInMemoryDatabase();
  mockParams = {};
  setLastViewedGroupId(null);
  mockUseAuth.mockReturnValue({ isConfigured: true, user: { id: USER_ID } });
  api.listMyGroups.mockResolvedValue({ groups: [GROUP_A, GROUP_B] });
  api.getCompetitionStream.mockResolvedValue(page([]));
  api.listCoWs.mockResolvedValue({ cows: [], next_cursor: null });
  api.getGroup.mockResolvedValue(GROUP_A_DETAIL);
  api.getCompetitionPeriodTotals.mockImplementation(async (groupId, windows) => periodTotals(groupId, windows));
  api.getCompetitionSession.mockResolvedValue(sessionDetail());
  api.getCompetitionSessionRecords.mockResolvedValue({ ...sessionRecords(), records: [] });
  api.listCompetitionExercises.mockResolvedValue({ contract_version: 4, exercises: [] } as unknown as Awaited<ReturnType<typeof api.listCompetitionExercises>>);
  api.getCompetitionPodiums.mockResolvedValue({ contract_version: 4,certified: false,podiums: [] });
  api.getPredictionSetting.mockImplementation(async groupId => ({ group_id: groupId, enabled: false }));
  api.getPredictionBoard.mockResolvedValue(boardFixture({ group_id: 'group-a' }));
  api.getPredictionRanking.mockResolvedValue(rankingFixture({ group_id: 'group-a' }));
});

afterEach(() => {
  fixture.close();
});

describe('Groups tab', () => {
  it('draws no tab bar or back of its own: it is a tab, under the tab layout', async () => {
    render(<GroupsTabRoute />);
    expect(await screen.findByTestId('groups-title')).toBeTruthy();
    expect(screen.queryByTestId('back-to-more-button')).toBeNull();
    expect(screen.queryByTestId('main-tab-bar')).toBeNull();
  });

  it('shows the sign-in-required state when signed out or unconfigured, and calls no group RPC', () => {
    mockUseAuth.mockReturnValue({ isConfigured: true, user: null });
    render(<GroupsTabRoute />);
    expect(screen.getByTestId('groups-signed-out-state')).toBeTruthy();
    fireEvent.press(screen.getByTestId('groups-sign-in-button'));
    expect(mockPush).toHaveBeenCalledWith(SIGN_IN_ROUTE);

    mockUseAuth.mockReturnValue({ isConfigured: false, user: null });
    screen.rerender(<GroupsTabRoute />);
    expect(screen.getByText('Groups need an account, and sign-in is not available in this build.')).toBeTruthy();
    expect(screen.queryByTestId('groups-sign-in-button')).toBeNull();
    expect(api.listMyGroups).not.toHaveBeenCalled();
    expect(api.getCompetitionStream).not.toHaveBeenCalled();
  });

  it('shows the explanatory empty state when the user has no groups', async () => {
    api.listMyGroups.mockResolvedValue({ groups: [] });
    render(<GroupsTabRoute />);
    expect(await screen.findByTestId('groups-empty-state')).toBeTruthy();
    expect(screen.getByText('No groups yet')).toBeTruthy();
    // Nothing to filter and nowhere to be: the title stands alone.
    expect(screen.queryByTestId('groups-tab-glance')).toBeNull();
    // No group selected: the stream reads nothing (there is no all-groups stream).
    expect(api.getCompetitionStream).not.toHaveBeenCalled();
  });

  it('with a single group the title names it and does not switch', async () => {
    api.listMyGroups.mockResolvedValue({ groups: [GROUP_A] });
    render(<GroupsTabRoute />);
    expect(await screen.findByTestId('groups-tab-glance')).toBeTruthy();
    await waitFor(() => expect(api.getCompetitionStream).toHaveBeenCalledWith('group-a'));
    expect(shownGroupName()).toHaveTextContent('Garage Gym');
    fireEvent.press(screen.getByTestId('groups-title'));
    expect(screen.queryByTestId('groups-switch-sheet')).toBeNull();
  });

  it("renders the first group's cached stream at once, then newest-first cards", async () => {
    seed(groupCacheKeys.mine, { groups: [GROUP_A, GROUP_B] });
    seed(groupCacheKeys.stream('group-a'), page([completedItem()]));
    const fresh = deferred<GroupStreamResult>();
    api.getCompetitionStream.mockReturnValue(fresh.promise);

    render(<GroupsTabRoute />);
    await openStream();
    expect(await screen.findByTestId(cardID('friend-1:s-1'))).toBeTruthy();
    expect(screen.queryByTestId(cardID('friend-2:s-2'))).toBeNull();

    await act(async () => {
      fresh.resolve(page([{ ...liveItem,groups: [{ group_id: 'group-a',name: 'Garage Gym' }] },completedItem(),joinedItem]));
    });
    await screen.findByTestId(cardID('friend-2:s-2'));

    const order = screen
      .getAllByTestId(/-member$|^group-stream-membership-/)
      .map((node) => node.props.testID as string);
    expect(order).toEqual([`${cardID('friend-2:s-2')}-member`, `${cardID('friend-1:s-1')}-member`, 'group-stream-membership-m-1:joined']);

    const completed = within(screen.getByTestId(cardID('friend-1:s-1')));
    expect(completed.getByText('alex')).toBeTruthy();
    expect(completed.getByText('Completed · 1h 5m')).toBeTruthy();
    expect(completed.getByText('11-09-2026 09:05 · Iron Temple')).toBeTruthy();
    // The 60 × 10 warm-up adds no set, no volume and, alone on its exercise, no exercise.
    expect(completed.getByText('2 sets · 1 exercise')).toBeTruthy();
    // One group's stream does not repeat the group name on each card.
    expect(completed.queryByText('Garage Gym')).toBeNull();
    expect(within(screen.getByTestId(cardID('friend-2:s-2'))).getByText('Training now')).toBeTruthy();
    expect(screen.getByText('Unnamed member joined')).toBeTruthy();
    expect(api.getCompetitionStream).toHaveBeenCalledWith('group-a');

    fireEvent.press(screen.getByTestId(cardID('friend-1:s-1')));
    expect(mockPush).toHaveBeenLastCalledWith('/group-session/friend-1/s-1?groupId=group-a');
    // Already on this group: membership items do not navigate.
    fireEvent.press(screen.getByTestId('group-stream-membership-m-1:joined'));
    expect(mockPush).toHaveBeenCalledTimes(1);
    fireEvent.press(screen.getByTestId('groups-manage-button'));
    expect(mockPush).toHaveBeenLastCalledWith('/group/mine');
  });

  it('always shows one group: the title switches it, and there is no All', async () => {
    api.getCompetitionStream.mockImplementation(async (groupId) =>
      groupId === 'group-b' ? page([liveItem]) : page([completedItem()]),
    );
    render(<GroupsTabRoute />);
    await openStream();
    await screen.findByTestId(cardID('friend-1:s-1'));
    expect(shownGroupName()).toHaveTextContent('Garage Gym');
    expect(screen.queryByTestId('groups-switch-all')).toBeNull();

    pickGroup('group-b');
    await waitForGone(() => screen.queryByTestId(cardID('friend-1:s-1')));
    await screen.findByTestId(cardID('friend-2:s-2'));
    expect(api.getCompetitionStream).toHaveBeenCalledWith('group-b');
  });

  it('puts the dev-only event-type menu in the title bar, on the Stream alone', async () => {
    mockDevMode = true;
    try {
      render(<GroupsTabRoute />);
      await screen.findByTestId('groups-tab-glance');
      expect(screen.queryByTestId('groups-stream-events-button')).toBeNull();
      await openStream();
      fireEvent.press(screen.getByTestId('groups-stream-events-button'));
      expect(await screen.findByTestId('groups-stream-events-sheet')).toBeTruthy();
    } finally {
      mockDevMode = false;
    }
  });

  it("draws each page's own read state: a failed Stream shows its error while At a glance is in view", async () => {
    api.getCompetitionStream.mockRejectedValue(new GroupApiError('INTERNAL', 'stream failed'));
    render(<GroupsTabRoute />);
    expect(await screen.findByTestId('group-home-board')).toBeTruthy();
    expect(await within(screen.getByTestId('groups-stream-list')).findByTestId('groups-stream-error-state')).toBeTruthy();
    expect(screen.queryByTestId('group-glance-error-state')).toBeNull();
  });

  it('shows Exercises after Home and opens CoWs for the selected group', async () => {
    api.listCoWs.mockImplementation(async groupId => ({ cows: [{ ...cowResult().cow, group_id: groupId, cow_id: groupId, state: 'final' }], next_cursor: null }));
    render(<GroupsTabRoute />);
    await screen.findByTestId('groups-tab-cows');
    expect(within(screen.getByTestId('groups-screen')).getAllByRole('tab').map(tab => tab.props.testID)).toEqual([
      'groups-tab-stream', 'groups-tab-glance', 'groups-tab-exercises', 'groups-tab-leaderboards', 'groups-tab-cows', 'groups-tab-meets',
    ]);
    expect(screen.queryByTestId('groups-cows-link')).toBeNull();
    expect(api.listCoWs).not.toHaveBeenCalled();
    goToSection('CoWs');
    expect(await screen.findByText('Nothing scheduled')).toBeTruthy();
    expect(sectionLabel()).toBe('CoWs');
    expect(api.listCoWs).toHaveBeenCalledWith('group-a', null);
    expect(mockPush).not.toHaveBeenCalled();
    expect(shownGroupName()).toHaveTextContent('Garage Gym');
    expect(screen.getByTestId('cows-past-group-a')).toBeTruthy();
    pickGroup('group-b');
    expect(await screen.findByTestId('cows-past-group-b')).toBeTruthy();
    expect(screen.queryByTestId('cows-past-group-a')).toBeNull();
    expect(api.listCoWs).toHaveBeenLastCalledWith('group-b', null);
    expect(shownGroupName()).toHaveTextContent('Lunch Lifters');
  });

  it('scrolls the tab row independently and reveals the tab selected by a page swipe', async () => {
    render(<GroupsTabRoute />);
    const cowTab = await screen.findByTestId('groups-tab-cows');
    const tabStrip = screen.getByTestId('groups-screen-tabs');
    expect(tabStrip.props.horizontal).toBe(true);
    expect(tabStrip.props.keyboardShouldPersistTaps).toBe('handled');
    expect(within(tabStrip).getAllByRole('tab')).toHaveLength(6);

    const scrollTo = jest.spyOn(ScrollView.prototype, 'scrollTo').mockImplementation(() => {});
    try {
      fireEvent(screen.getByTestId('groups-screen'), 'layout', { nativeEvent: { layout: { width: 232 } } });
      fireEvent(cowTab, 'layout', { nativeEvent: { layout: { x: 282, width: 66 } } });
      fireEvent.scroll(tabStrip, { nativeEvent: { contentOffset: { x: 24 } } });
      expect(screen.getByTestId('groups-tab-glance').props.accessibilityState.selected).toBe(true);

      const pager = screen.getByTestId('groups-screen-pager');
      fireEvent(pager, 'momentumScrollEnd', { nativeEvent: { contentOffset: { x: 4 * pager.props.snapToInterval } } });
      expect(await screen.findByText('Nothing scheduled')).toBeTruthy();
      expect(sectionLabel()).toBe('CoWs');
      expect(scrollTo).toHaveBeenLastCalledWith({ x: 148, animated: true });
      expect(mockPush).not.toHaveBeenCalled();
    } finally {
      scrollTo.mockRestore();
    }
  });

  describe('the Predictions page', () => {
    const TABS_OFF = ['groups-tab-stream', 'groups-tab-glance', 'groups-tab-exercises', 'groups-tab-leaderboards', 'groups-tab-cows', 'groups-tab-meets'];
    const tabIds = () => within(screen.getByTestId('groups-screen')).getAllByRole('tab').map(tab => tab.props.testID);
    const predictionsOn = (groupIds: string[]) =>
      api.getPredictionSetting.mockImplementation(async groupId => ({ group_id: groupId, enabled: groupIds.includes(groupId) }));

    it('adds no page, and reads no prediction, while the setting is off', async () => {
      render(<GroupsTabRoute />);
      await screen.findByTestId('groups-tab-glance');
      await waitFor(() => expect(api.getPredictionSetting).toHaveBeenCalledWith('group-a'));
      expect(tabIds()).toEqual(TABS_OFF);
      expect(screen.queryByTestId('groups-tab-predictions')).toBeNull();
      expect(api.getPredictionBoard).not.toHaveBeenCalled();
      expect(api.getPredictionRanking).not.toHaveBeenCalled();
    });

    it('adds a Predictions page for a group with the setting on, read only when it is opened', async () => {
      predictionsOn(['group-a']);
      render(<GroupsTabRoute />);
      await screen.findByTestId('groups-tab-predictions');
      expect(tabIds()).toEqual([...TABS_OFF, 'groups-tab-predictions']);
      expect([...TABS_OFF, 'groups-tab-predictions'].map(id => within(screen.getByTestId(id)).getByText(/./).props.children))
        .toEqual(['Stream', 'Home', 'Exercises', 'Boards', 'CoW', 'Meets', 'Preds']);
      expect(api.getPredictionBoard).not.toHaveBeenCalled();
      fireEvent.press(screen.getByTestId('groups-tab-predictions'));
      expect(await screen.findByTestId('prediction-ranking')).toBeTruthy();
      expect(api.getPredictionBoard).toHaveBeenCalledWith('group-a');
      expect(api.getPredictionRanking).toHaveBeenCalledWith('group-a');
      expect(screen.getByTestId('groups-tab-predictions').props.accessibilityState?.selected).toBe(true);
    });

    it('follows the group: the page goes with a group that has predictions off', async () => {
      predictionsOn(['group-a']);
      render(<GroupsTabRoute />);
      await screen.findByTestId('groups-tab-predictions');
      fireEvent.press(screen.getByTestId('groups-tab-predictions'));
      await screen.findByTestId('prediction-ranking');
      pickGroup('group-b');
      await waitForGone(() => screen.queryByTestId('groups-tab-predictions'));
      expect(screen.getByTestId('groups-tab-glance').props.accessibilityState?.selected).toBe(true);
    });

    it('keeps the Predictions page while the next group\'s setting loads, when both have it on', async () => {
      predictionsOn(['group-a', 'group-b']);
      render(<GroupsTabRoute />);
      await screen.findByTestId('groups-tab-predictions');
      fireEvent.press(screen.getByTestId('groups-tab-predictions'));
      await screen.findByTestId('prediction-ranking');
      const slow = deferred<{ group_id: string; enabled: boolean }>();
      api.getPredictionSetting.mockImplementation(groupId => groupId === 'group-b' ? slow.promise : Promise.resolve({ group_id: groupId, enabled: true }));
      pickGroup('group-b');
      expect(screen.getByTestId('groups-tab-predictions').props.accessibilityState?.selected).toBe(true);
      await act(async () => { slow.resolve({ group_id: 'group-b', enabled: true }); });
      expect(screen.getByTestId('groups-tab-predictions').props.accessibilityState?.selected).toBe(true);
    });

    it('forgets a Predictions pick once its page is gone, so it does not return unprompted', async () => {
      predictionsOn(['group-a', 'group-b']);
      render(<GroupsTabRoute />);
      await screen.findByTestId('groups-tab-predictions');
      fireEvent.press(screen.getByTestId('groups-tab-predictions'));
      await screen.findByTestId('prediction-ranking');
      predictionsOn(['group-a']);
      pickGroup('group-b');
      await waitForGone(() => screen.queryByTestId('groups-tab-predictions'));
      expect(screen.getByTestId('groups-tab-glance').props.accessibilityState?.selected).toBe(true);
      predictionsOn(['group-a', 'group-b']);
      pickGroup('group-a');
      await screen.findByTestId('groups-tab-predictions');
      expect(screen.getByTestId('groups-tab-glance').props.accessibilityState?.selected).toBe(true);
    });

    it('refreshes My groups when the setting read says the group is gone', async () => {
      api.getPredictionSetting.mockRejectedValue(notFound());
      render(<GroupsTabRoute />);
      await screen.findByTestId('groups-tab-glance');
      await waitFor(() => expect(api.listMyGroups.mock.calls.length).toBeGreaterThan(1));
    });

    it('asks the setting again on pull to refresh, so a page appears once an admin turns predictions on', async () => {
      render(<GroupsTabRoute />);
      await openStream();
      await waitFor(() => expect(api.getPredictionSetting).toHaveBeenCalled());
      expect(screen.queryByTestId('groups-tab-predictions')).toBeNull();
      predictionsOn(['group-a']);
      await pullToRefresh('groups-stream-list');
      expect(await screen.findByTestId('groups-tab-predictions')).toBeTruthy();
    });

    it('reads no prediction for a newly selected group until its setting is known', async () => {
      predictionsOn(['group-a']);
      render(<GroupsTabRoute />);
      await screen.findByTestId('groups-tab-predictions');
      fireEvent.press(screen.getByTestId('groups-tab-predictions'));
      await screen.findByTestId('prediction-ranking');
      const slow = deferred<{ group_id: string; enabled: boolean }>();
      api.getPredictionSetting.mockImplementation(groupId => groupId === 'group-b' ? slow.promise : Promise.resolve({ group_id: groupId, enabled: true }));
      api.getPredictionBoard.mockClear();
      pickGroup('group-b');
      await act(async () => undefined);
      expect(api.getPredictionBoard).not.toHaveBeenCalledWith('group-b');
      await act(async () => { slow.resolve({ group_id: 'group-b', enabled: false }); });
      await waitForGone(() => screen.queryByTestId('groups-tab-predictions'));
      expect(api.getPredictionBoard).not.toHaveBeenCalledWith('group-b');
    });

    it('opens from a link naming the section', async () => {
      predictionsOn(['group-a']);
      mockParams = { groupId: 'group-a', section: 'predictions' };
      render(<GroupsTabRoute />);
      expect(await screen.findByTestId('prediction-ranking')).toBeTruthy();
    });

    it('opens At a glance for a link to Predictions when the group has it off', async () => {
      mockParams = { groupId: 'group-a', section: 'predictions' };
      render(<GroupsTabRoute />);
      await screen.findByTestId('groups-tab-glance');
      expect(screen.getByTestId('groups-tab-glance').props.accessibilityState?.selected).toBe(true);
      expect(api.getPredictionBoard).not.toHaveBeenCalled();
    });

    it('asks the setting again when a read says predictions are unavailable, and drops the page once it is off', async () => {
      predictionsOn(['group-a']);
      api.getPredictionBoard.mockRejectedValue(notFound());
      render(<GroupsTabRoute />);
      await screen.findByTestId('groups-tab-predictions');
      const calls = api.getPredictionSetting.mock.calls.length;
      predictionsOn([]);
      fireEvent.press(screen.getByTestId('groups-tab-predictions'));
      await waitFor(() => expect(api.getPredictionSetting.mock.calls.length).toBeGreaterThan(calls));
      await waitForGone(() => screen.queryByTestId('groups-tab-predictions'));
    });
  });

  it('keeps a failed CoWs read retryable inside its tab', async () => {
    api.listCoWs.mockRejectedValue(new GroupApiError('INTERNAL', 'failed CoWs'));
    render(<GroupsTabRoute />);
    await screen.findByTestId('groups-tab-cows');
    goToSection('CoWs');
    expect(await screen.findByTestId('cows-list-error-state')).toBeTruthy();
    api.listCoWs.mockResolvedValue({ cows: [], next_cursor: null });
    fireEvent.press(screen.getByTestId('cows-list-error-state-retry'));
    expect(await screen.findByText('Nothing scheduled')).toBeTruthy();
    expect(screen.queryByTestId('groups-cows-link')).toBeNull();
  });

  it('honors a CoWs page link for the same selected group', async () => {
    mockParams = { groupId: 'group-a', section: 'stream' };
    render(<GroupsTabRoute />);
    await screen.findByTestId('groups-tab-stream');
    mockParams = { groupId: 'group-a', section: 'cows' };
    screen.rerender(<GroupsTabRoute />);
    expect(await screen.findByText('Nothing scheduled')).toBeTruthy();
    expect(sectionLabel()).toBe('CoWs');
  });

  it('draws no event-type menu outside dev mode', async () => {
    render(<GroupsTabRoute />);
    await openStream();
    expect(screen.queryByTestId('groups-stream-events-button')).toBeNull();
  });

  it('opens on the group named by ?groupId=', async () => {
    mockParams = { groupId: 'group-b' };
    api.getCompetitionStream.mockImplementation(async (groupId) =>
      groupId === 'group-b' ? page([liveItem]) : page([completedItem()]),
    );
    render(<GroupsTabRoute />);
    await screen.findByTestId(cardID('friend-2:s-2'));
    expect(shownGroupName()).toHaveTextContent('Lunch Lifters');
    expect(api.getCompetitionStream).not.toHaveBeenCalledWith('group-a');
  });

  it('a new ?groupId= link selects that group and opens its Stream', async () => {
    api.getCompetitionStream.mockImplementation(async (groupId) =>
      groupId === 'group-b' ? page([liveItem]) : page([completedItem()]),
    );
    render(<GroupsTabRoute />);
    await screen.findByTestId('groups-tab-glance');
    goToSection('Leaderboards');
    expect(await screen.findByTestId('group-leaderboards-empty')).toBeTruthy();

    mockParams = { groupId: 'group-b' };
    screen.rerender(<GroupsTabRoute />);
    expect(await screen.findByTestId(cardID('friend-2:s-2'))).toBeTruthy();
    expect(sectionLabel()).toContain('Stream');
  });

  it('reopens on the group last viewed', async () => {
    api.getCompetitionStream.mockImplementation(async (groupId) =>
      groupId === 'group-b' ? page([liveItem]) : page([completedItem()]),
    );
    const first = render(<GroupsTabRoute />);
    await openStream();
    await screen.findByTestId(cardID('friend-1:s-1'));
    pickGroup('group-b');
    await screen.findByTestId(cardID('friend-2:s-2'));
    first.unmount();

    render(<GroupsTabRoute />);
    await openStream();
    await screen.findByTestId(cardID('friend-2:s-2'));
    expect(shownGroupName()).toHaveTextContent('Lunch Lifters');
  });

  it("shares its selection with Today's group card: a later pick there wins over an earlier chip here", async () => {
    api.getCompetitionStream.mockImplementation(async (groupId) =>
      groupId === 'group-b' ? page([liveItem]) : page([completedItem()]),
    );
    render(<GroupsTabRoute />);
    await openStream();
    await screen.findByTestId(cardID('friend-1:s-1'));
    pickGroup('group-b');
    await screen.findByTestId(cardID('friend-2:s-2'));
    expect(getLastViewedGroupId()).toBe('group-b');

    // Today's card picks group A while this screen stays mounted.
    setLastViewedGroupId('group-a');
    screen.rerender(<GroupsTabRoute />);
    await screen.findByTestId(cardID('friend-1:s-1'));
    expect(shownGroupName()).toHaveTextContent('Garage Gym');
  });

  it("switches to the selected group's leaderboards", async () => {
    render(<GroupsTabRoute />);
    await screen.findByTestId('groups-tab-glance');
    expect(api.getCompetitionPodiums).not.toHaveBeenCalled();

    goToSection('Leaderboards');
    expect(await screen.findByTestId('group-leaderboards-empty')).toBeTruthy();
    expect(api.getCompetitionPodiums).toHaveBeenCalledWith('group-a', false);
  });

  it('polls only the pages in view: a Leaderboards read idles once At a glance is back', async () => {
    jest.useFakeTimers();
    try {
      render(<GroupsTabRoute />);
      await screen.findByTestId('groups-tab-glance');
      goToSection('Leaderboards');
      await screen.findByTestId('group-leaderboards-empty');
      goToSection('At a glance');
      await act(async () => { await jest.advanceTimersByTimeAsync(1_000); });
      const boards = api.getCompetitionPodiums.mock.calls.length;
      const glance = api.getCompetitionPeriodTotals.mock.calls.length;
      const stream = api.getCompetitionStream.mock.calls.length;

      await act(async () => { await jest.advanceTimersByTimeAsync(60_000); });
      expect(api.getCompetitionPodiums.mock.calls.length).toBe(boards);
      expect(api.getCompetitionPeriodTotals.mock.calls.length).toBeGreaterThan(glance);
      // At a glance draws the stream's recent items, so the stream stays live with it.
      expect(api.getCompetitionStream.mock.calls.length).toBeGreaterThan(stream);

      goToSection('Leaderboards');
      await act(async () => { await jest.advanceTimersByTimeAsync(1_000); });
      expect(api.getCompetitionPodiums.mock.calls.length).toBe(boards + 1);
    } finally {
      jest.useRealTimers();
    }
  });

  it('pull-to-refresh refetches My groups and the stream', async () => {
    api.getCompetitionStream.mockResolvedValue(page([completedItem()]));
    render(<GroupsTabRoute />);
    await openStream();
    await screen.findByTestId(cardID('friend-1:s-1'));
    await waitFor(() => expect(api.listMyGroups).toHaveBeenCalledTimes(1));
    const streamCalls = api.getCompetitionStream.mock.calls.length;

    await pullToRefresh('groups-stream-list');
    await waitFor(() => expect(api.getCompetitionStream.mock.calls.length).toBe(streamCalls + 1));
    expect(api.listMyGroups).toHaveBeenCalledTimes(2);
  });

  it('keeps the cached stream when the refresh fails with NETWORK', async () => {
    seed(groupCacheKeys.mine, { groups: [GROUP_A] });
    seed(groupCacheKeys.stream('group-a'), page([completedItem()]));
    api.listMyGroups.mockRejectedValue(networkError());
    api.getCompetitionStream.mockRejectedValue(networkError());
    api.getCompetitionPeriodTotals.mockRejectedValue(networkError());

    render(<GroupsTabRoute />);
    expect(await screen.findByTestId('group-glance-offline-empty-state')).toBeTruthy();
    await openStream();
    expect(await screen.findByTestId(cardID('friend-1:s-1'))).toBeTruthy();
    expect(screen.queryByTestId('groups-inline-error')).toBeNull();
  });

  it('shows the offline empty state when offline with nothing cached', async () => {
    api.listMyGroups.mockRejectedValue(networkError());
    api.getCompetitionStream.mockRejectedValue(networkError());
    render(<GroupsTabRoute />);
    expect(await screen.findByTestId('groups-offline-empty-state')).toHaveTextContent(/Group data unavailable/);
  });

  it('shows an error with Retry on a non-network failure, and Retry loads the stream', async () => {
    api.listMyGroups.mockRejectedValue(new GroupApiError('INTERNAL', 'Groups are unavailable in this build.'));
    api.getCompetitionStream.mockRejectedValue(new GroupApiError('INTERNAL', 'Groups are unavailable in this build.'));
    render(<GroupsTabRoute />);
    expect(await screen.findByTestId('groups-error-state')).toBeTruthy();
    expect(screen.getByText('Please try again.')).toBeTruthy();
    expect(screen.queryByText('Groups are unavailable in this build.')).toBeNull();

    api.listMyGroups.mockResolvedValue({ groups: [GROUP_A] });
    api.getCompetitionStream.mockResolvedValue(page([completedItem()]));
    fireEvent.press(screen.getByTestId('groups-error-state-retry'));
    await openStream();
    expect(await screen.findByTestId(cardID('friend-1:s-1'))).toBeTruthy();
  });

  it('shows the error inline, above cached cards, when data is already on screen', async () => {
    seed(groupCacheKeys.mine,{ groups: [GROUP_A,GROUP_B] });
    seed(groupCacheKeys.stream('group-a'), page([completedItem()]));
    api.getCompetitionStream.mockRejectedValue(new GroupApiError('INTERNAL', 'group_competition_stream returned an unexpected competition payload.'));
    render(<GroupsTabRoute />);
    await openStream();
    expect(await screen.findByTestId('groups-inline-error')).toBeTruthy();
    expect(screen.getByTestId(cardID('friend-1:s-1'))).toBeTruthy();
  });

  it('opens At a glance with its metric control and weekly stepper', async () => {
    render(<GroupsTabRoute />);
    await screen.findByTestId('groups-tab-glance');

    expect(sectionLabel()).toContain('At a glance');
    expect(await screen.findByTestId('group-home-board')).toBeTruthy();
    expect(screen.getByTestId('groups-filter-metric')).toHaveTextContent('Sets');
    expect(screen.queryByTestId('groups-filter-period')).toBeNull();

    // The metric pill cycles Sets -> GR (no Volume), and the board follows it.
    fireEvent.press(screen.getByTestId('groups-filter-metric'));
    expect(screen.getByTestId('groups-filter-metric')).toHaveTextContent('GR');
    expect(within(screen.getByTestId('group-home-board')).getByText('GR')).toBeTruthy();
    expect(screen.getByTestId(`group-home-board-row-${USER_ID}-value`)).toHaveTextContent('3');
    fireEvent.press(screen.getByTestId('groups-filter-metric'));
    expect(screen.getByTestId('groups-filter-metric')).toHaveTextContent('Sets');

    // The metric belongs to At a glance alone: the other pages draw none.
    expect(within(screen.getByTestId('groups-stream-list')).queryByTestId('groups-filter-metric')).toBeNull();
    expect(within(screen.getByTestId('groups-leaderboards-scroll')).queryByTestId('groups-filter-metric')).toBeNull();
  });

  it('reads At a glance from the selected group: six windows, the newest the current week', async () => {
    render(<GroupsTabRoute />);
    await screen.findByTestId('group-home-board');

    expect(api.getCompetitionPeriodTotals).toHaveBeenCalledTimes(1);
    const [groupId, windows] = api.getCompetitionPeriodTotals.mock.calls[0]!;
    expect(groupId).toBe('group-a');
    expect(windows).toHaveLength(6);
    // Consecutive local weeks, oldest first, the last one holding now.
    windows.slice(1).forEach((window, index) => expect(window.start_ms).toBe(windows[index]!.end_ms));
    const now = Date.now();
    expect(windows[5]!.start_ms).toBeLessThanOrEqual(now);
    expect(windows[5]!.end_ms).toBeGreaterThan(now);
    // The server's figures, ranked here; my own row reads as You.
    expect(screen.getByTestId('group-home-board-row-friend-1-value')).toHaveTextContent('12');
    expect(within(screen.getByTestId(`group-home-board-row-${USER_ID}`)).getByText('You')).toBeTruthy();
    expect(within(screen.getByTestId('group-home-board')).getByText('alex')).toBeTruthy();
    expect(cached(groupCacheKeys.glance('group-a', 'week', 0))?.payload).toEqual(periodTotals('group-a', windows));

    // The selection stays fourth in the chart, so the first two steps back move
    // only the selection: no new read.
    fireEvent.press(screen.getByTestId('group-home-period-earlier'));
    fireEvent.press(screen.getByTestId('group-home-period-earlier'));
    expect(api.getCompetitionPeriodTotals).toHaveBeenCalledTimes(1);
    // The third moves the chart: its own read, the same six-window span one week earlier.
    // Until it lands the figures in view stay in place, held: no loading state.
    const earlierRead = deferred<CompetitionPeriodTotalsWire>();
    api.getCompetitionPeriodTotals.mockReturnValueOnce(earlierRead.promise);
    fireEvent.press(screen.getByTestId('group-home-period-earlier'));
    await waitFor(() => expect(api.getCompetitionPeriodTotals).toHaveBeenCalledTimes(2));
    const [, earlier] = api.getCompetitionPeriodTotals.mock.calls[1]!;
    expect(earlier[5]).toEqual(windows[4]);
    expect(screen.queryByTestId('group-glance-loading')).toBeNull();
    expect(screen.getByTestId('group-glance-figures').props.accessibilityState).toEqual({ busy: true });
    expect(screen.getByTestId('group-home-board-row-friend-1-value')).toHaveTextContent('12');

    await act(async () => earlierRead.resolve(periodTotals('group-a', earlier)));
    await waitFor(() => {
      if (screen.getByTestId('group-glance-figures').props.accessibilityState.busy) throw new Error('still held');
    });
    expect(screen.getByTestId('group-home-period-later')).not.toBeDisabled();
  });

  it('never shows a cached At a glance read for other windows, and reads the current ones at once', async () => {
    seed(groupCacheKeys.mine, { groups: [GROUP_A, GROUP_B] });
    // Cached before the week turned over: other windows than the ones in view.
    seed(groupCacheKeys.glance('group-a', 'week', 0), periodTotals('group-a', [{ start_ms: 0, end_ms: 1 }]));
    const read = deferred<CompetitionPeriodTotalsWire>();
    api.getCompetitionPeriodTotals.mockReturnValue(read.promise);
    render(<GroupsTabRoute />);
    await screen.findByTestId('groups-tab-glance');

    expect(await screen.findByTestId('group-glance-loading')).toBeTruthy();
    expect(screen.queryByTestId('group-home-board')).toBeNull();
    // The stepper stays, so the period in view is still named.
    expect(screen.getByTestId('group-home-period-title')).toHaveTextContent('This week');
    const [, windows] = api.getCompetitionPeriodTotals.mock.calls[0]!;
    await act(async () => read.resolve(periodTotals('group-a', windows)));
    expect(await screen.findByTestId('group-home-board')).toBeTruthy();
  });

  it('shows an At a glance read failure in place of the board, with a retry', async () => {
    api.getCompetitionPeriodTotals.mockRejectedValue(new GroupApiError('INTERNAL', 'group_competition_period_totals failed.'));
    render(<GroupsTabRoute />);

    expect(await screen.findByTestId('group-glance-error-state')).toBeTruthy();
    expect(screen.queryByTestId('group-home-board')).toBeNull();
    api.getCompetitionPeriodTotals.mockImplementation(async (groupId, windows) => periodTotals(groupId, windows));
    fireEvent.press(screen.getByTestId('group-glance-error-state-retry'));
    expect(await screen.findByTestId('group-home-board')).toBeTruthy();
  });

  it('loads older pages online at the end of the list (infinite scroll)', async () => {
    const cursor='opaque-server-cursor';
    api.getCompetitionStream.mockImplementation(async (_groupId,before) =>
      before ? page([completedItem()]) : page([{ ...liveItem,groups: [{ group_id: 'group-a',name: 'Garage Gym' }] }], { has_more: true, next_cursor: cursor }),
    );
    render(<GroupsTabRoute />);
    await openStream();
    await screen.findByTestId(cardID('friend-2:s-2'));

    await act(async () => {
      fireEvent(screen.getByTestId('groups-stream-list'), 'onEndReached');
    });
    expect(await screen.findByTestId(cardID('friend-1:s-1'))).toBeTruthy();
    expect(api.getCompetitionStream).toHaveBeenCalledWith('group-a',cursor);
  });
});

describe('mergeStreamPages', () => {
  const older = { items: [completedItem(), joinedItem], cursor: null, hasMore: false };

  it('keeps only older items after the refreshed first page boundary, deduplicated by key', () => {
    const boundary='opaque-boundary';
    const first = page([liveItem, completedItem()], { has_more: true, next_cursor: boundary });
    expect(mergeStreamPages(first, older).map((item) => item.key)).toEqual(['friend-2:s-2', 'friend-1:s-1', 'm-1:joined']);
  });

  it('ignores older pages once the first page is the whole stream', () => {
    expect(mergeStreamPages(page([liveItem]), older).map((item) => item.key)).toEqual(['friend-2:s-2']);
  });
});

describe('My groups', () => {
  it('lists my groups with count and role, and opens one', async () => {
    render(<MyGroupsRoute />);
    const row = await screen.findByTestId('group-summary-row-group-a');
    expect(within(row).getByText('3 members · Owner')).toBeTruthy();
    expect(screen.getByText('2 members · Member')).toBeTruthy();
    fireEvent.press(row);
    expect(mockPush).toHaveBeenCalledWith('/group/group-a');
  });

  it('holds the Join and Create actions', async () => {
    render(<MyGroupsRoute />);
    fireEvent.press(await screen.findByTestId('group-mine-join-button'));
    expect(mockPush).toHaveBeenLastCalledWith('/group/join');
    fireEvent.press(screen.getByTestId('group-mine-create-button'));
    expect(mockPush).toHaveBeenLastCalledWith('/group/new');
  });

  it('shows the empty state when there are no groups', async () => {
    api.listMyGroups.mockResolvedValue({ groups: [] });
    render(<MyGroupsRoute />);
    expect(await screen.findByTestId('group-mine-empty-state')).toBeTruthy();
  });
});

describe('Group screen', () => {
  beforeEach(() => {
    mockParams = { groupId: 'group-a' };
  });

  it('keeps library browsing out of group settings', async () => {
    const view = render(<GroupScreenRoute />);
    expect(await screen.findByTestId('group-details-name-input')).toHaveProp('value', 'Garage Gym');
    expect(screen.getByTestId('group-details-description-input')).toHaveProp('value', 'Early crew');
    expect(screen.getByTestId('group-screen-members-link')).toHaveTextContent(/3 members/);
    expect(screen.getByTestId('group-membership-role')).toHaveTextContent('Owner');
    expect(screen.queryByTestId('group-screen-exercise-library-link')).toBeNull();
    expect(screen.queryByTestId('group-screen-shared-library-link')).toBeNull();
    const tree = JSON.stringify(view.toJSON(), (key, value) => key === 'props' ? { testID: value.testID } : value);
    const order = ['group-details', 'group-screen-members-link', 'group-membership-row', 'group-screen-settings'];
    expect(order.map((id) => tree.indexOf(`"${id}"`))).toEqual([...order.map((id) => tree.indexOf(`"${id}"`))].sort((a, b) => a - b));
    expect(api.getCompetitionStream).not.toHaveBeenCalled();
    expect(api.listCompetitionExercises).not.toHaveBeenCalled();
    for (const gone of ['group-screen-segment-row', 'group-screen-exercises-title', 'group-cow-section', 'group-meets-schedule', 'group-screen-invite-button', 'group-screen-edit-button']) {
      expect(screen.queryByTestId(gone)).toBeNull();
    }
    // D14: members live behind the Members row.
    fireEvent.press(screen.getByTestId('group-screen-members-link'));
    expect(mockPush).toHaveBeenCalledWith('/group/group-a/members');
  });

  it('does not carry group A’s confirmed mute into group B when route params change offline', async () => {
    const notificationRead = jest.spyOn(notificationApi, 'getGroupNotificationPreferences').mockImplementation(async groupId => {
      if (groupId !== 'group-a') throw new notificationApi.NotificationApiError('NETWORK');
      return { activity: true, bests: true, ranks: true, muted: true, meets: true };
    });
    try {
      const { rerender } = render(<GroupScreenRoute />);
      await waitFor(() => expect(screen.getByRole('switch', { name: 'Mute notifications' }).props.accessibilityState.checked).toBe(true));

      seed(groupCacheKeys.group('group-b'), { group: GROUP_B, members: [] });
      seed(groupCacheKeys.groupExercises('group-b'), { contract_version: 4, exercises: [] });
      api.getGroup.mockRejectedValue(networkError());
      api.listCompetitionExercises.mockRejectedValue(networkError());
      mockParams = { groupId: 'group-b' };
      rerender(<GroupScreenRoute />);

      await waitFor(() => expect(screen.getByTestId('group-details-name')).toHaveTextContent(/Lunch Lifters/));
      expect(screen.queryByRole('switch', { name: 'Mute notifications' })).toBeNull();
      expect(within(screen.getByTestId('group-notifications-status')).getByText('Offline')).toBeTruthy();
    } finally { notificationRead.mockRestore(); }
  });

  it('the Members screen lists members sorted by role then username', async () => {
    render(<GroupMembersRoute />);
    await screen.findByTestId('group-members-list');
    const rows = screen.getAllByTestId(/^group-member-row-/).map((node) => node.props.testID as string);
    expect(rows).toEqual(['group-member-row-user-me', 'group-member-row-u-admin', 'group-member-row-friend-1', 'group-member-row-u-anon']);
    expect(screen.getByText('me (you)')).toBeTruthy();
    expect(screen.getByTestId('group-member-role-u-admin')).toHaveTextContent('Admin');
    expect(screen.getByText('Unnamed member')).toBeTruthy();
  });

  it("shows \"You're no longer a member\" after removal, hiding and evicting cached data", async () => {
    seed(groupCacheKeys.group('group-a'), GROUP_A_DETAIL);
    seed(groupCacheKeys.stream('group-a'), page([completedItem()]));
    seed(groupCacheKeys.session('group-a','friend-1', 's-1'), sessionDetail());
    api.getGroup.mockRejectedValue(notFound());
    api.listCompetitionExercises.mockRejectedValue(notFound());

    render(<GroupScreenRoute />);
    expect(await screen.findByTestId('group-screen-lost-access')).toBeTruthy();
    expect(screen.getByText("You're no longer a member of this group")).toBeTruthy();
    expect(screen.queryByText('Garage Gym')).toBeNull();
    expect(screen.queryByTestId(cardID('friend-1:s-1'))).toBeNull();
    await waitFor(() => expect(cached(groupCacheKeys.group('group-a'))).toBeNull());
    expect(cached(groupCacheKeys.stream('group-a'))).toBeNull();
    expect(cached(groupCacheKeys.session('group-a','friend-1', 's-1'))).toBeNull();
  });
});

describe("Friend's session view", () => {
  const OWNER_ACTION_TEST_IDS = [
    'completed-session-detail-options-button',
    'completed-session-detail-edit-button',
    'completed-session-detail-delete-button',
    'completed-session-detail-exercise-options-ex-1',
  ];

  beforeEach(() => {
    mockParams = { groupId: 'group-a',memberId: 'friend-1',sessionId: 's-1' };
  });

  it('renders exercises with performed sets (weight × reps, effort, 1RM, volume) and no owner actions', async () => {
    render(<GroupSessionRoute />);
    // The session view's row, from the shared session-detail cards.
    const warmUp = within(await screen.findByTestId('group-session-set-row-set-1'));
    expect(warmUp.getByText('60.0 × 10')).toBeTruthy();
    expect(warmUp.getByText('W-Up')).toBeTruthy();
    expect(warmUp.getByLabelText('Vol 600')).toBeTruthy();
    const working = within(screen.getByTestId('group-session-set-row-set-2'));
    expect(working.getByText(/^102\.5 × \d+$/)).toBeTruthy();
    expect(working.getByText('RIR 1')).toBeTruthy();
    // No personal record band: the friend's history is not on this device.
    expect(screen.queryByText(/New 1RM record/)).toBeNull();
    // The header: whose session, which day, seen as which group.
    expect(screen.getByTestId('group-session-title-text')).toHaveTextContent('alex · Fri 11-09-2026');
    expect(screen.getByTestId('group-session-eyebrow')).toHaveTextContent('Garage Gym · group view');
    expect(screen.queryByTestId('group-session-full-view')).toBeNull();
    // Volume sums the ordinary volume-included sets: the warm-up is left out.
    expect(screen.getByTestId('group-session-volume').props.accessibilityLabel).toBe('Volume 513');
    // The server sends the planned set too; the device shows performed sets only.
    expect(screen.queryByTestId('group-session-set-row-set-3')).toBeNull();
    // `Sets` counts working sets: the warm-up keeps its row but is no set.
    expect(screen.getByTestId('group-session-sets').props.accessibilityLabel).toBe('Sets 1');
    expect(screen.getByText('Bench Press')).toBeTruthy();
    // View Session's card: Start and Duration, no status line once completed.
    expect(screen.getByTestId('group-session-times-duration').props.accessibilityLabel).toBe('Duration 1h 5m');
    expect(screen.queryByTestId('group-session-status')).toBeNull();
    expect(screen.queryByTestId('group-session-records')).toBeNull();
    expect(screen.getByText('11-09-2026 09:05')).toBeTruthy();
    expect(api.getCompetitionSession).toHaveBeenCalledWith('group-a','friend-1','s-1');

    for (const testID of OWNER_ACTION_TEST_IDS) {
      expect(screen.queryByTestId(testID)).toBeNull();
    }
    for (const label of ['Edit', 'Delete', 'Append']) {
      expect(screen.queryByText(label)).toBeNull();
    }
  });

  it('normalized sessions show reps and effort without kg, 1RM or Volume, and no Volume total',async()=>{
    const safe=sessionDetail();
    api.getCompetitionSession.mockResolvedValue({ ...safe,session: { ...safe.session,exercises: safe.session.exercises.filter(exercise => exercise.visibility !== 'incognito').map(exercise=>({
      ...exercise,visibility: 'normalized',sets: exercise.sets.map(set=>({ set_id: set.set_id,order_index: set.order_index,reps_value: set.reps_value,set_type: set.set_type,performance_status: set.performance_status })) })) } });
    render(<GroupSessionRoute />);
    expect(await screen.findByTestId('group-session-set-row-set-2')).toHaveTextContent(/5 reps/);
    expect(screen.getByTestId('group-session-set-row-set-2')).toHaveTextContent(/RIR 1/);
    expect(screen.queryByText(/102.5|110.0|kg|1RM|Vol /)).toBeNull();
    expect(screen.getByTestId('group-session-volume').props.accessibilityLabel).toBe('Volume —');
  });

  it('shows normalized added Weight and 1RM with explicit units and total Volume without absolute values or a mixed total', async () => {
    const safe = sessionDetail();
    api.getCompetitionSession.mockResolvedValue({ ...safe, session: { ...safe.session, exercises: safe.session.exercises.filter(exercise => exercise.visibility !== 'incognito').map(exercise => ({
      ...exercise, visibility: 'normalized', sets: exercise.sets.map(set => ({ set_id: set.set_id, order_index: set.order_index,
        reps_value: set.reps_value, set_type: set.set_type, performance_status: set.performance_status,
        normalized_metrics: { added_load_percent_bw: 25, e1rm_percent_bw: 145.7, added_e1rm_percent_bw: 45.7, volume_percent_bw_reps: 625 } })) })) } });
    render(<GroupSessionRoute />);
    const row = await screen.findByTestId('group-session-set-row-set-2');
    expect(within(row).getByTestId('group-session-set-row-set-2-values')).toHaveTextContent('25.0% × 5');
    expect(within(row).getByTestId('group-session-set-row-set-2-values')).toHaveProp('accessibilityLabel', '25.0 %BW × 5');
    expect(within(screen.getByTestId('group-session-exercise-ex-1')).getByText('Bench Press')).toBeTruthy();
    expect(within(screen.getByTestId('group-session-exercise-ex-1')).queryByText('Vol %BW')).toBeNull();
    expect(within(row).getByTestId('group-session-set-row-set-2-1rm').props.accessibilityLabel).toBe('1RM 45.7 %BW');
    expect(within(row).getByTestId('group-session-set-row-set-2-vol').props.accessibilityLabel).toBe('Vol 625.0 %BW');
    expect(screen.queryByText(/102.5|110.0|kg/)).toBeNull();
    expect(screen.getByTestId('group-session-volume').props.accessibilityLabel).toBe('Volume —');
  });

  it('lists the #1 records, frozen, with who passed them since, a board link, and one-tap Certify', async () => {
    api.getCompetitionSessionRecords.mockResolvedValue(sessionRecords());
    api.certifyCompetition.mockResolvedValue({ contract_version: 4, created: true, certification: certificationBy(USER_ID, 'me') });
    // A landed certify re-reads it from the server (`src/groups/use-metric-certification.ts`),
    // so this read is part of the one-tap Certify path, not optional setup.
    api.getCompetitionCertification.mockResolvedValue({ contract_version: 4, certification: certificationBy(USER_ID, 'me') });
    render(<GroupSessionRoute />);
    const rm = within(await screen.findByTestId('group-session-record-ev-1:e1rm'));
    // Groups no longer rank Volume: its board shows neither a row nor in the band.
    expect(screen.getByTestId('group-session-records-count')).toHaveTextContent('1');
    expect(screen.queryByTestId('group-session-record-ev-1:volume')).toBeNull();
    expect(screen.queryByText(/kg·reps/)).toBeNull();
    expect(rm.getByText('Bench · 1RM')).toBeTruthy();
    expect(rm.getByText('119.6')).toBeTruthy();
    expect(rm.getByText('GR · 102.5 × 5 · since passed by sam')).toBeTruthy();
    expect(rm.getByText('Not certified')).toBeTruthy();
    expect(screen.getByText('GR · 1RM')).toBeTruthy();

    fireEvent.press(screen.getByTestId('group-session-record-ev-1:e1rm-link'));
    expect(mockPush).toHaveBeenCalledWith('/group/group-a/leaderboards/ge-bench?metric=e1rm&scope=all');

    fireEvent.press(screen.getByTestId('group-session-record-ev-1:e1rm-certify'));
    await waitFor(() => expect(api.certifyCompetition).toHaveBeenCalledWith({ groupId: 'group-a', exerciseId: 'ge-bench',
      metric: 'e1rm', memberId: 'friend-1', setId: 'set-2', revision: 1, token: 'tok-1rm' }));
    expect(await rm.findByText('Certified by you · 11-09-2026')).toBeTruthy();
    expect(api.getCompetitionSessionRecords).toHaveBeenCalledTimes(2);
  });

  it('a disabled Certify never opens the board, and a failed records read says so with Retry', async () => {
    api.getCompetitionSessionRecords.mockResolvedValue(sessionRecords());
    api.getCompetitionCertification.mockResolvedValue({ contract_version: 4, certification: certificationBy(USER_ID, 'me') });
    let finish!: (value: Awaited<ReturnType<typeof api.certifyCompetition>>) => void;
    api.certifyCompetition.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    render(<GroupSessionRoute />);
    fireEvent.press(await screen.findByTestId('group-session-record-ev-1:e1rm-certify'));
    // Pending: the button is disabled, and a second tap lands nowhere.
    fireEvent.press(screen.getByTestId('group-session-record-ev-1:e1rm-certify'));
    expect(mockPush).not.toHaveBeenCalled();
    expect(api.certifyCompetition).toHaveBeenCalledTimes(1);
    await act(async () => { finish({ contract_version: 4, created: true, certification: certificationBy(USER_ID, 'me') }); });

    api.getCompetitionSessionRecords.mockRejectedValue(new GroupApiError('INTERNAL', 'boom'));
    await pullToRefresh('group-session-screen');
    expect(await screen.findByTestId('group-session-records-error')).toBeTruthy();
    api.getCompetitionSessionRecords.mockResolvedValue(sessionRecords());
    fireEvent.press(screen.getByTestId('group-session-records-error-retry'));
    await waitForGone(() => screen.queryByTestId('group-session-records-error'));
  });

  it('a refused certify swaps Certify for Refresh, which re-reads the records', async () => {
    api.getCompetitionSessionRecords.mockResolvedValue(sessionRecords());
    api.certifyCompetition.mockRejectedValue(new GroupApiError('CONFLICT', 'Performance changed. Refresh and review.'));
    render(<GroupSessionRoute />);
    fireEvent.press(await screen.findByTestId('group-session-record-ev-1:e1rm-certify'));
    expect(await screen.findByTestId('group-session-record-ev-1:e1rm-notice')).toHaveTextContent(/The score changed/);
    expect(screen.queryByTestId('group-session-record-ev-1:e1rm-certify')).toBeNull();
    const reads = api.getCompetitionSessionRecords.mock.calls.length;
    fireEvent.press(screen.getByTestId('group-session-record-ev-1:e1rm-refresh'));
    await waitFor(() => expect(api.getCompetitionSessionRecords.mock.calls.length).toBeGreaterThan(reads));
  });

  it('withdraws my certification after the confirmation, with the same button', async () => {
    api.getCompetitionSessionRecords.mockResolvedValue(sessionRecords({ certification: certificationBy(USER_ID, 'me') }));
    api.getCompetitionCertification.mockResolvedValue({ contract_version: 4, certification: certificationBy(USER_ID, 'me') });
    const ended = { ...certificationBy(USER_ID, 'me'), ended_at_ms: T0 + 1, end_reason: 'withdrawn' as const };
    api.endCompetitionCertification.mockImplementation(async () => {
      // From here the server reads the certification as ended and the record as uncertified.
      api.getCompetitionCertification.mockResolvedValue({ contract_version: 4, certification: ended });
      api.getCompetitionSessionRecords.mockResolvedValue(sessionRecords());
      return { contract_version: 4, certification: ended };
    });
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    render(<GroupSessionRoute />);
    const rm = within(await screen.findByTestId('group-session-record-ev-1:e1rm'));
    expect(await rm.findByText('Certified by you · 11-09-2026')).toBeTruthy();
    fireEvent.press(screen.getByTestId('group-session-record-ev-1:e1rm-withdraw'));
    const buttons = alert.mock.calls[0][2] ?? [];
    await act(async () => { buttons.find(button => button.text === 'Withdraw')?.onPress?.(); });
    expect(api.endCompetitionCertification).toHaveBeenCalledWith('group-a', 'cert-1', 'e1rm', 'withdraw');
    expect(await rm.findByText('Not certified')).toBeTruthy();
    alert.mockRestore();
  });

  it('on my own session: You in the title, a full-session action, and no Certify for my own record', async () => {
    const me = { user_id: USER_ID, username: 'me' };
    mockParams = { groupId: 'group-a', memberId: USER_ID, sessionId: 's-1' };
    api.getCompetitionSession.mockResolvedValue(sessionDetail({ member: me }));
    api.getCompetitionSessionRecords.mockResolvedValue(sessionRecords({ member: me }));
    render(<GroupSessionRoute />);
    const rm = within(await screen.findByTestId('group-session-record-ev-1:e1rm'));
    expect(screen.getByTestId('group-session-title-text')).toHaveTextContent('You · Fri 11-09-2026');
    expect(rm.getByText('Not certified')).toBeTruthy();
    expect(screen.queryByTestId('group-session-record-ev-1:e1rm-certify')).toBeNull();
    fireEvent.press(screen.getByTestId('group-session-full-view'));
    expect(mockPush).toHaveBeenCalledWith('/completed-session/s-1');
  });

  it('opens my live session on Train while it runs, and shows no records until it is completed', async () => {
    const me = { user_id: USER_ID, username: 'me' };
    mockParams = { groupId: 'group-a', memberId: USER_ID, sessionId: 's-1' };
    api.getCompetitionSession.mockResolvedValue(sessionDetail({ member: me, status: 'active', completed_at_ms: null, duration_sec: null }));
    api.getCompetitionSessionRecords.mockResolvedValue(sessionRecords({ member: me, provisional: true }));
    render(<GroupSessionRoute />);
    fireEvent.press(await screen.findByTestId('group-session-full-view'));
    expect(mockDismissTo).toHaveBeenCalledWith('/train');
    expect(mockPush).not.toHaveBeenCalled();
    expect(api.getCompetitionSessionRecords).not.toHaveBeenCalled();
    expect(screen.queryByTestId('group-session-records')).toBeNull();
    expect(screen.queryByText(/GR/)).toBeNull();
  });

  it('keeps named and anonymous Incognito cards accessible without set rows or empty totals', async () => {
    api.getCompetitionSession.mockResolvedValue(sessionDetail({
      exercises: [{ visibility: 'incognito', size: 'medium', variant: 37 },
        { visibility: 'incognito', size: 'tall', variant: 7, name: 'Incline press' }],
    }));
    render(<GroupSessionRoute />);
    expect(await screen.findByLabelText('Incognito exercise, medium block')).toBeTruthy();
    expect(screen.getByLabelText('Incline press, Incognito, sets hidden, tall block')).toBeTruthy();
    expect(screen.getByText('Incline press')).toBeTruthy();
    expect(screen.queryByTestId(/^group-session-set-row-/)).toBeNull();
    expect(screen.getByTestId('group-session-gym')).toBeTruthy();
    expect(screen.getByTestId('group-session-times')).toBeTruthy();
    expect(screen.queryByTestId('group-session-no-sets')).toBeNull();
    expect(screen.queryByTestId('group-session-sets')).toBeNull();
    expect(screen.queryByTestId('group-session-volume')).toBeNull();
  });

  it('joins explicitly, shows confirmed cheers, resumes after a remount, and forgets on Leave', async () => {
    const scope = { groupId: 'group-a', memberId: 'friend-1', sessionId: 's-1' };
    forgetWorkoutWatch(scope);
    const now = Date.now();
    const live = sessionDetail({ status: 'active', started_at_ms: now - 32 * 60_000, completed_at_ms: null, duration_sec: null });
    const summary = { ...live, session: { ...live.session, exercises: [] } };
    api.getCompetitionSession.mockResolvedValue(summary);
    const record = sessionRecords({ provisional: true }).records[0].event;
    let snapshot: WorkoutWatch = {
      watch_id: 'watch-1', session: { ...live.session, exercises: [...live.session.exercises,
        { visibility: 'incognito', size: 'short', variant: 42, name: 'Leg press' }] }, records: [{ event: record, group_record_metrics: ['e1rm'] }], cheers: [],
    };
    api.updateWorkoutWatch.mockImplementation(async (_scope, action) => action === 'join' ? snapshot : null);

    const firstVisit = render(<GroupSessionRoute />);
    const join = await screen.findByTestId('group-watch-join');
    expect(screen.getByText('Training now')).toBeTruthy();
    expect(screen.queryByText('Bench Press')).toBeNull();
    expect(api.updateWorkoutWatch).not.toHaveBeenCalled();
    expect(screen.queryByText('Leg press')).toBeNull();

    fireEvent.press(join);
    expect(await screen.findByTestId('group-watch-live')).toBeTruthy();
    expect(screen.getByText('Bench Press')).toBeTruthy();
    expect(screen.getByText('GR · New 1RM')).toBeTruthy();
    expect(screen.getByText('Leg press')).toBeTruthy();
    expect(screen.getByLabelText('Leg press, Incognito, sets hidden, short block')).toBeTruthy();
    expect(screen.queryByTestId('group-watch-cheer-timeline')).toBeNull();

    api.updateWorkoutWatch.mockRejectedValueOnce(new GroupApiError('CONFLICT', 'cheer could not be sent'));
    fireEvent.press(screen.getByTestId('group-watch-cheer-clown'));
    expect(await screen.findByText('Couldn’t send the cheer. Try again.')).toBeTruthy();
    expect(screen.queryByTestId('group-watch-cheer-timeline')).toBeNull();

    const cheers: WorkoutWatch['cheers'] = [
      { id: 'cheer-2', name: 'My name', mine: true, emoji: '🤡', sent_at_ms: now },
      { id: 'cheer-1', name: 'Marco', mine: false, emoji: '🔥', sent_at_ms: now - 60_000 },
    ];
    api.updateWorkoutWatch.mockResolvedValueOnce({ ...snapshot, cheers });
    await act(async () => fireEvent.press(screen.getByTestId('group-watch-cheer-clown')));
    expect(api.updateWorkoutWatch).toHaveBeenCalledWith(scope, 'cheer', 'watch-1', '🤡');
    const rows = within(screen.getByTestId('group-watch-cheer-timeline')).getAllByTestId('group-watch-cheer-entry');
    expect(rows.map(row => row.props.accessibilityLabel)).toEqual([
      expect.stringMatching(/You sent 🤡/), expect.stringMatching(/Marco sent 🔥/),
    ]);
    expect(screen.queryByText('My name sent')).toBeNull();
    expect(cached(groupCacheKeys.session('group-a', 'friend-1', 's-1'))?.payload).toEqual(summary);

    firstVisit.unmount();
    expect(api.updateWorkoutWatch).toHaveBeenCalledWith(scope, 'leave', 'watch-1');
    snapshot = { ...snapshot, watch_id: 'watch-2', cheers };
    const resumedVisit = render(<GroupSessionRoute />);
    expect(await screen.findByTestId('group-watch-live')).toBeTruthy();
    expect(screen.getByText('You sent')).toBeTruthy();
    expect(screen.getByText('Marco sent')).toBeTruthy();

    fireEvent.press(screen.getByTestId('group-watch-leave'));
    expect(screen.getByTestId('group-watch-join')).toBeTruthy();
    expect(screen.queryByText('Bench Press')).toBeNull();
    expect(api.updateWorkoutWatch).toHaveBeenCalledWith(scope, 'leave', 'watch-2');
    resumedVisit.unmount();

    render(<GroupSessionRoute />);
    expect(await screen.findByTestId('group-watch-join')).toBeTruthy();
    expect(api.updateWorkoutWatch.mock.calls.filter(([, action]) => action === 'join')).toHaveLength(2);
  });

  it('waits for an unfinished join on Back before acquiring a fresh lease', async () => {
    const scope = { groupId: 'group-a', memberId: 'friend-1', sessionId: 's-1' };
    forgetWorkoutWatch(scope);
    const live = sessionDetail({ status: 'active', completed_at_ms: null, duration_sec: null, exercises: [] });
    api.getCompetitionSession.mockResolvedValue(live);
    const snapshot: WorkoutWatch = { watch_id: 'first-lease', session: live.session, records: [], cheers: [] };
    let finishFirstJoin: (result: WorkoutWatch) => void = () => { throw new Error('join did not start'); };
    const firstJoin = new Promise<WorkoutWatch>(resolve => { finishFirstJoin = resolve; });
    api.updateWorkoutWatch.mockImplementation(async (_scope, action) =>
      action === 'join' ? { ...snapshot, watch_id: 'second-lease' } : null);
    api.updateWorkoutWatch.mockReturnValueOnce(firstJoin);

    const firstVisit = render(<GroupSessionRoute />);
    fireEvent.press(await screen.findByTestId('group-watch-join'));
    await waitFor(() => expect(api.updateWorkoutWatch).toHaveBeenCalledWith(scope, 'join'));
    firstVisit.unmount();

    render(<GroupSessionRoute />);
    expect(await screen.findByLabelText('Connecting…')).toBeTruthy();
    expect(api.updateWorkoutWatch).toHaveBeenCalledTimes(1);
    await act(async () => finishFirstJoin(snapshot));

    expect(await screen.findByTestId('group-watch-live')).toBeTruthy();
    expect(api.updateWorkoutWatch).toHaveBeenCalledWith(scope, 'leave', 'first-lease');
    fireEvent.press(screen.getByTestId('group-watch-leave'));
    expect(api.updateWorkoutWatch).toHaveBeenCalledWith(scope, 'leave', 'second-lease');
  });

  it('rechecks remembered watch access and drops it when the share is gone', async () => {
    const scope = { groupId: 'group-a', memberId: 'friend-1', sessionId: 's-1' };
    forgetWorkoutWatch(scope);
    const live = sessionDetail({ status: 'active', completed_at_ms: null, duration_sec: null, exercises: [] });
    api.getCompetitionSession.mockResolvedValue(live);
    api.updateWorkoutWatch.mockImplementation(async (_scope, action) => action === 'join' ? {
      watch_id: 'watch-1', session: live.session, records: [], cheers: [],
    } : null);
    const firstVisit = render(<GroupSessionRoute />);
    fireEvent.press(await screen.findByTestId('group-watch-join'));
    expect(await screen.findByTestId('group-watch-live')).toBeTruthy();
    firstVisit.unmount();
    api.updateWorkoutWatch.mockRejectedValueOnce(new GroupApiError('NOT_FOUND', 'session not found'));

    const deniedVisit = render(<GroupSessionRoute />);
    expect(await screen.findByText('Couldn’t resume watching. Try again.')).toBeTruthy();
    expect(screen.queryByTestId('group-watch-live')).toBeNull();
    deniedVisit.unmount();

    render(<GroupSessionRoute />);
    expect(await screen.findByTestId('group-watch-join')).toBeTruthy();
    expect(api.updateWorkoutWatch.mock.calls.filter(([, action]) => action === 'join')).toHaveLength(2);
  });

  it('shows the usual completed detail when an active friend session finishes', async () => {
    api.getCompetitionSession
      .mockResolvedValueOnce(sessionDetail({ status: 'active', completed_at_ms: null, duration_sec: null, exercises: [] }))
      .mockResolvedValue(sessionDetail());
    render(<GroupSessionRoute />);
    expect(await screen.findByTestId('group-watch-summary')).toBeTruthy();

    await pullToRefresh('group-session-screen');
    expect(await screen.findByTestId('group-session-times-duration')).toHaveProp('accessibilityLabel', 'Duration 1h 5m');
    expect(screen.queryByTestId('group-watch-join')).toBeNull();
  });

  it('shows "This session is no longer available" on NOT_FOUND and evicts the cached detail', async () => {
    seed(groupCacheKeys.session('group-a','friend-1', 's-1'), sessionDetail());
    api.getCompetitionSession.mockRejectedValue(new GroupApiError('NOT_FOUND', 'session not found'));
    render(<GroupSessionRoute />);
    expect(await screen.findByTestId('group-session-unavailable')).toBeTruthy();
    expect(screen.queryByText('Bench Press')).toBeNull();
    await waitFor(() => expect(cached(groupCacheKeys.session('group-a','friend-1', 's-1'))).toBeNull());
  });

  it('shows the cached session details offline', async () => {
    seed(groupCacheKeys.session('group-a','friend-1', 's-1'), sessionDetail());
    api.getCompetitionSession.mockRejectedValue(networkError());
    render(<GroupSessionRoute />);
    expect(await screen.findByText('Bench Press')).toBeTruthy();
  });
});

describe('Groups ownership in the main navigation', () => {
  it('is its own tab: the groups route selects Groups', () => {
    const onSelect = jest.fn();
    render(
      <MainTabs activeTab="groups" onSelect={onSelect} />,
    );
    const tab = screen.getByTestId('top-level-tab-groups');
    expect(tab.props.accessibilityState).toMatchObject({ selected: true });
    fireEvent.press(tab);
    expect(onSelect).toHaveBeenCalledWith('groups');
    expect(resolveMainTab(['groups'])).toBe('groups');
    expect(resolveMainTab(['(tabs)', 'stats-history'])).toBe('progress');
  });
});
