/* eslint-disable import/first */

/**
 * group page (groups contract): the Stream ·
 * Exercises · Leaderboards segments, the Exercises page (link status from the
 * local link rows, owner/admin actions), and the add / edit exercise
 * routes. The group RPCs are mocked; `group_cache`, `exercise_definitions`,
 * and `exercise_group_links` are the real tables on the in-memory SQLite
 * fixture. Every write's offline attempt is refused with no RPC.
 */

import * as mockReact from 'react';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react-native';
import { AccessibilityInfo, Alert, Modal, StyleSheet, type AlertButton, type ViewStyle } from 'react-native';

import { createInMemoryDatabase, type InMemoryDatabaseFixture } from './helpers/in-memory-db';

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

const mockRouter = { push: jest.fn(), replace: jest.fn(), back: jest.fn(), dismissTo: jest.fn() };
let mockParams: Record<string, string> = {};
jest.mock('expo-router', () => ({
  useRouter: () => mockRouter,
  useLocalSearchParams: () => mockParams,
  // The exercise editor page reads the stack beneath it.
  useNavigation: () => ({ getState: () => ({ routes: [] }), isFocused: () => true }),
  useFocusEffect: (callback: () => void | (() => void)) => {
    mockReact.useEffect(() => callback(), [callback]);
  },
  // The header's right control renders in place, so the ⋮ menu is reachable.
  Stack: { Screen: ({ options }: { options?: { headerRight?: () => unknown } }) => options?.headerRight?.() ?? null },
}));

const mockUseAuth = jest.fn();
jest.mock('@/src/auth', () => ({
  useAuth: () => mockUseAuth(),
  // The exercise editor page reads the auth store (helpers/exercise-editor-page.tsx).
  getAuthSnapshot: () => mockUseAuth(),
  subscribeToAuthState: () => () => undefined,
}));

jest.mock('@/src/groups/api', () => ({
  ...jest.requireActual('@/src/groups/api'),
  ...jest.requireActual('./helpers/cow-fixtures').coWReadMocks(),
  getGroup: jest.fn(),
  getCompetitionStream: jest.fn(),
  listCompetitionExercises: jest.fn(),
  listGroupExerciseVotes: jest.fn(),
  setGroupExerciseVote: jest.fn(),
  getCompetitionPodiums: jest.fn(),
  createCompetitionExercise: jest.fn(),
  updateCompetitionExercise: jest.fn(),
  archiveCompetitionExercise: jest.fn(),
}));

// Link writes are the real repository on the fixture; only the sync nudge and
// the Add-as-new graph write (covered by exercise-group-links-add-as-new.test.ts) are stubbed.
jest.mock('@/src/sync/write-nudge', () => ({ notifyLocalWrite: jest.fn() }));
jest.mock('@/src/data/exercise-group-links', () => ({
  // One module object for named and namespace imports, so a test can spy on linkExercise.
  __esModule: true,
  ...jest.requireActual('@/src/data/exercise-group-links'),
  createExerciseWithGroupLink: jest.fn(),
}));


import { readExerciseEditorRequest } from '@/components/exercise-catalog/exercise-editor-request';
import { exerciseEditorHrefs, exerciseEditorPage, exerciseEditorParams, WithExerciseEditorPage } from './helpers/exercise-editor-page';
import { STANDARD_EXERCISE_DEFINITION_SEEDS } from '@/src/data/exercise-catalog-seeds';
import * as exerciseCatalogRepo from '@/src/data/exercise-catalog';
import * as linksRepo from '@/src/data/exercise-group-links';
import { createExerciseWithGroupLink } from '@/src/data/exercise-group-links';
import { exerciseDefinitions, exerciseGroupLinks, sessions } from '@/src/data/schema';
import { __resetExerciseCatalogCacheForTests } from '@/src/exercise-catalog/cache';
import {
  GROUP_OFFLINE_ACTION_MESSAGE,
  GROUP_WRITE_UNREACHABLE_MESSAGE,
  GroupApiError,
  groupCacheKeys,
  readGroupCache,
  writeGroupCache,
  type GroupGetResult,
  type GroupRole,
} from '@/src/groups';
import * as groupsApi from '@/src/groups/api';
import type { CompetitionExerciseWire, CompetitionExerciseListWire } from '@/src/groups/competition-wire';

import EditGroupExerciseRoute from '../app/group/[groupId]/exercises/[exerciseId]/edit';
import NewGroupExerciseRoute from '../app/group/[groupId]/exercises/new';
import GroupExerciseLibraryRoute from '../app/group/[groupId]/exercises/index';
import { DEFAULT_APPEARANCE } from '@/components/ui/theme-presets';

import { renderWithTheme, rolesFor } from './helpers/theme';

const roles = rolesFor(DEFAULT_APPEARANCE);

const api = groupsApi as jest.Mocked<typeof groupsApi>;

const USER_ID = 'user-me';
const GROUP_ID = 'group-a';
/** 09:05 local, so "last updated 09:05" holds in any time zone. */
const T0 = new Date(2026, 8, 11, 9, 5).getTime();

const exercise = (id: string, name: string, overrides: Partial<CompetitionExerciseWire> = {}): CompetitionExerciseWire => ({
  group_exercise_id: id,
  name,
  source_exercise_id: null,
  archived_at_ms: null,
  rules: { bodyweight_calculations_enabled: false, bodyweight_contribution: 0, default_metric: 'e1rm',
    rules_revision: 1,load_input_mode: 'total_load' }, published_revision: 1, rebuilding: false,
  ...overrides,
});

const BENCH = exercise('ge-bench', 'Bench Press', { source_exercise_id: 'seed_barbell_bench_press' });
const ROW = exercise('ge-row', 'Cable Row', { rules: { ...exercise('unused','').rules,load_input_mode: 'per_side_load' } });
const OLD = exercise('ge-old', 'Old Squat', { archived_at_ms: T0 });
/** Server order (contract): active first, then by name. */
const LIST: CompetitionExerciseListWire = { contract_version: 4, exercises: [BENCH, ROW, OLD] };

const detailFor = (role: GroupRole): GroupGetResult => ({
  group: { group_id: GROUP_ID, name: 'Garage Gym', description: null, member_count: 3, my_role: role,
    bodyweight_calculations_enabled: false },
  members: [{ user_id: USER_ID, username: 'me', role }],
});

const addMyExercise = (id: string, name: string) =>
  fixture.database.insert(exerciseDefinitions).values({ bodyweightContribution: 0, id, name, loadInputMode: 'total_load' }).run();

const addLink = (groupId: string, exerciseDefinitionId: string, groupExerciseId: string, deletedAt: Date | null = null) =>
  fixture.database
    .insert(exerciseGroupLinks)
    .values({ id: `${groupId}:${exerciseDefinitionId}`, exerciseDefinitionId, groupId, groupExerciseId, deletedAt })
    .run();

const seedCache = (cacheKey: string, payload: unknown) =>
  writeGroupCache(fixture.database, { cacheKey, userId: USER_ID, payload, fetchedAtMs: T0 });

const emitNetInfo = (isConnected: boolean) => {
  act(() => {
    for (const listener of mockNetInfoListeners) listener({ isConnected });
  });
};

const alertSpy = () => jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);

const pressAlertButton = async (spy: jest.SpyInstance, text: string) => {
  const buttons = spy.mock.calls.at(-1)?.[2] as AlertButton[];
  await act(async () => {
    buttons.find((button) => button.text === text)?.onPress?.();
  });
};

const openGroupAs = async (role: GroupRole) => {
  api.getGroup.mockResolvedValue(detailFor(role));
  // The exercise editor page opens over the library page (Add as new).
  renderWithTheme(<WithExerciseEditorPage><GroupExerciseLibraryRoute /></WithExerciseEditorPage>);
  // Without a jest cache, CI runs this file first, so its first render also
  // pays the process's cold start; the 1 s default can expire before it lands.
  await screen.findByTestId('group-exercises-filter', {}, { timeout: 10_000 });
};

const openExercisesAs = async (role: GroupRole) => {
  await openGroupAs(role);
  await screen.findByTestId('group-exercises-list');
};

const rowIds = () => screen.getAllByTestId(/^group-exercise-row-/).map((node) => node.props.testID as string);

type TestNode = typeof screen.UNSAFE_root;

/** Host views on a primary ground (`accent`). */
const primaryGrounds = (): string[] =>
  screen.UNSAFE_root
    .findAll((node: TestNode) => typeof node.type === 'string')
    .filter((node: TestNode) => {
      const ground = (StyleSheet.flatten(node.props.style) as ViewStyle | undefined)?.backgroundColor;
      return ground === roles.accent;
    })
    .map((node: TestNode) => String(node.props.testID));

/** Shows archived exercises through the header's ⋮ menu. */
const showArchived = () => {
  fireEvent.press(screen.getByTestId('group-exercises-options-button'));
  fireEvent.press(screen.getByTestId('group-exercises-toggle-archived'));
};

beforeEach(() => {
  jest.clearAllMocks();
  jest.restoreAllMocks();
  fixture = createInMemoryDatabase();
  mockNetInfoListeners.clear();
  mockInitialOnline = null;
  mockParams = { groupId: GROUP_ID };
  mockUseAuth.mockReturnValue({ isConfigured: true, user: { id: USER_ID } });
  api.getGroup.mockResolvedValue(detailFor('owner'));
  api.listCompetitionExercises.mockResolvedValue(LIST);
  api.listGroupExerciseVotes.mockResolvedValue({ contract_version: 4, group_id: GROUP_ID, votes: [] });
  __resetExerciseCatalogCacheForTests();
  exerciseEditorPage.reset();
});

afterEach(() => {
  fixture.close();
});

describe('Exercise library voting', () => {
  const benchVotes = { exercise_id: 'ge-bench', keep_count: 14, review_count: 8, my_vote: null };
  const rowVotes = { exercise_id: 'ge-row', keep_count: 8, review_count: 3, my_vote: 'review' as const };
  const oldVotes = { exercise_id: 'ge-old', keep_count: 30, review_count: 9, my_vote: 'keep' as const };
  const payload = { contract_version: 4 as const, group_id: GROUP_ID, votes: [benchVotes, rowVotes, oldVotes] };
  const up = 'group-exercise-vote-keep-ge-row';
  const down = 'group-exercise-vote-review-ge-row';
  const openOptions = () => fireEvent.press(screen.getByTestId('group-exercises-options-button'));

  beforeEach(() => api.listGroupExerciseVotes.mockResolvedValue(payload));

  it('defaults to Alphabetical and lets a member switch to Most fav in the options sheet', async () => {
    await openExercisesAs('member');
    expect(await screen.findByLabelText('Upvote Cable Row, 8 upvotes')).toBeEnabled();
    expect(screen.getByLabelText('Downvote Cable Row, 3 downvotes')).toBeEnabled();
    expect(rowIds()).toEqual(['group-exercise-row-ge-bench', 'group-exercise-row-ge-row']);

    showArchived();
    expect(screen.getByLabelText('30 upvotes, 9 downvotes, you voted up')).toBeTruthy();
    expect(screen.queryByTestId('group-exercise-vote-keep-ge-old')).toBeNull();

    openOptions();
    expect(screen.getByTestId('group-exercises-sort-name')).toHaveProp('accessibilityState', expect.objectContaining({ checked: true }));
    fireEvent.press(screen.getByText('Most fav'));
    expect(rowIds()).toEqual(['group-exercise-row-ge-bench', 'group-exercise-row-ge-row', 'group-exercise-row-ge-old']);

    openOptions();
    expect(screen.getByTestId('group-exercises-sort-most-fav')).toHaveProp('accessibilityState', expect.objectContaining({ checked: true }));
    fireEvent.press(screen.getByText('Alphabetical'));
  });

  it('switches and clears a member’s inline vote, reordering by net score with alphabetical ties', async () => {
    await openExercisesAs('member');
    expect(await screen.findByTestId(down)).toHaveProp('accessibilityState', expect.objectContaining({ selected: true }));
    openOptions();
    fireEvent.press(screen.getByText('Most fav'));

    const switched = { ...rowVotes, keep_count: 9, review_count: 2, my_vote: 'keep' as const };
    let acceptVote!: (receipt: Awaited<ReturnType<typeof api.setGroupExerciseVote>>) => void;
    api.setGroupExerciseVote.mockReturnValueOnce(new Promise(resolve => { acceptVote = resolve; }));
    fireEvent.press(screen.getByTestId(up));
    const rowLink = screen.getByLabelText('Cable Row, not linked');
    expect(rowLink).toBeDisabled();
    expect(screen.getByLabelText('Bench Press, not linked')).toBeEnabled();
    fireEvent.press(rowLink);
    expect(mockRouter.push).not.toHaveBeenCalled();

    api.listGroupExerciseVotes.mockResolvedValue({ ...payload, votes: [benchVotes, switched, oldVotes] });
    await act(async () => acceptVote({ contract_version: 4, group_id: GROUP_ID, vote: switched }));
    expect(await screen.findByLabelText('Upvote Cable Row, 9 upvotes')).toHaveProp('accessibilityState', expect.objectContaining({ selected: true }));
    expect(screen.getByLabelText('Downvote Cable Row, 2 downvotes')).toBeTruthy();
    expect(rowIds()).toEqual(['group-exercise-row-ge-row', 'group-exercise-row-ge-bench']);
    expect(api.setGroupExerciseVote).toHaveBeenLastCalledWith(GROUP_ID, 'ge-row', 'keep');
    expect(mockRouter.push).not.toHaveBeenCalled();

    await waitFor(() => expect(screen.getByTestId(up)).toBeEnabled());
    const cleared = { ...switched, keep_count: 8, my_vote: null };
    api.setGroupExerciseVote.mockResolvedValueOnce({ contract_version: 4, group_id: GROUP_ID, vote: cleared });
    api.listGroupExerciseVotes.mockResolvedValue({ ...payload, votes: [benchVotes, cleared, oldVotes] });
    fireEvent.press(screen.getByTestId(up));
    expect(await screen.findByLabelText('Upvote Cable Row, 8 upvotes')).toHaveProp('accessibilityState', expect.objectContaining({ selected: false }));
    expect(rowIds()).toEqual(['group-exercise-row-ge-bench', 'group-exercise-row-ge-row']);
    expect(api.setGroupExerciseVote).toHaveBeenLastCalledWith(GROUP_ID, 'ge-row', null);

    await waitFor(() => expect(screen.getByLabelText('Cable Row, not linked')).toBeEnabled());
    fireEvent.press(screen.getByLabelText('Cable Row, not linked'));
    expect(mockRouter.push).toHaveBeenCalledWith(`/group/${GROUP_ID}/exercises/ge-row/edit`);
  });

  it('shows both counts with no vote actions on the exercise detail', async () => {
    mockParams.exerciseId = 'ge-row';
    renderWithTheme(<EditGroupExerciseRoute />);
    const tally = within(await screen.findByTestId('group-exercise-vote'));
    expect(await tally.findByLabelText('8 upvotes, 3 downvotes')).toBeTruthy();
    expect(tally.queryByRole('button')).toBeNull();
  });

  it('renders cached tallies offline with voting disabled', async () => {
    mockInitialOnline = false;
    seedCache(groupCacheKeys.group(GROUP_ID), detailFor('member'));
    seedCache(groupCacheKeys.groupExercises(GROUP_ID), LIST);
    seedCache(groupCacheKeys.exerciseVotes(GROUP_ID), payload);
    await openExercisesAs('member');
    const button = await screen.findByLabelText('Downvote Cable Row, 3 downvotes');
    expect(button).toBeDisabled();
    fireEvent.press(button);
    expect(api.setGroupExerciseVote).not.toHaveBeenCalled();
  });

  it('reports a vote it could not confirm and re-reads the tally', async () => {
    await openExercisesAs('member');
    const button = await screen.findByTestId(down);
    api.setGroupExerciseVote.mockRejectedValueOnce(new GroupApiError('NETWORK', 'Network request failed.'));
    api.listGroupExerciseVotes.mockClear();
    fireEvent.press(button);
    expect(await screen.findByText('Could not confirm your vote.')).toBeTruthy();
    expect(api.listGroupExerciseVotes).toHaveBeenCalledWith(GROUP_ID);
    expect(screen.getByTestId(down)).toHaveProp('accessibilityState', expect.objectContaining({ selected: true }));
  });
});

describe('Exercise library page (D10)', () => {
  it('holds the group exercises only: no stream or leaderboards', async () => {
    await openGroupAs('member');
    expect(await screen.findByTestId('group-exercises-list')).toBeTruthy();
    expect(api.getCompetitionStream).not.toHaveBeenCalled();
    expect(api.getCompetitionPodiums).not.toHaveBeenCalled();
    // The Shared library is its own page now.
    expect(screen.queryByText('Shared library')).toBeNull();
  });

  // G6: Add exercise, in the list or the empty state, is a secondary: the page has no accent.
  it.each<GroupRole>(['owner', 'admin', 'member'])('%s: no accent on the page', async (role) => {
    await openExercisesAs(role);
    expect(primaryGrounds()).toEqual([]);
  });

  it('owner with no exercises: the empty state adds no accent', async () => {
    api.listCompetitionExercises.mockResolvedValue({ contract_version: 4,exercises: [] });
    await openGroupAs('owner');
    await screen.findByTestId('group-exercises-empty');
    expect(primaryGrounds()).toEqual([]);
  });
});

describe('Exercises page (E0.4)', () => {
  it('lists active exercises with my link state only; archived ones show from the ⋮ menu, marked Archived', async () => {
    addMyExercise('def-comp', 'Bench (comp grip)');
    addMyExercise('def-hotel', 'Bench (hotel gym)');
    addMyExercise('def-gone', 'Old Row');
    addMyExercise('def-other', 'Squat');
    addLink(GROUP_ID, 'def-comp', 'ge-bench');
    addLink(GROUP_ID, 'def-hotel', 'ge-bench');
    // An unlinked (tombstoned) link and a link in another group do not count.
    addLink(GROUP_ID, 'def-gone', 'ge-row', new Date(T0));
    addLink('group-b', 'def-other', 'ge-old');

    await openExercisesAs('member');
    expect(rowIds()).toEqual(['group-exercise-row-ge-bench', 'group-exercise-row-ge-row']);
    expect(await screen.findByTestId('group-exercise-link-status-ge-bench')).toHaveTextContent(/^Linked$/);
    expect(screen.getByTestId('group-exercise-link-status-ge-row')).toHaveTextContent('Not linked');
    // Which of mine is linked, and the weight entry, are the exercise page's.
    expect(screen.queryByText(/Bench \(comp grip\)/)).toBeNull();
    expect(screen.queryByText('Per side')).toBeNull();

    showArchived();
    expect(rowIds()).toEqual(['group-exercise-row-ge-bench', 'group-exercise-row-ge-row', 'group-exercise-row-ge-old']);
    expect(screen.getByTestId('group-exercise-archived-ge-old')).toHaveTextContent('Archived');
    expect(screen.getByTestId('group-exercise-link-status-ge-old')).toHaveTextContent('Not linked');
    showArchived();
    expect(rowIds()).toEqual(['group-exercise-row-ge-bench', 'group-exercise-row-ge-row']);
    await waitFor(() => expect(readGroupCache(fixture.database, groupCacheKeys.groupExercises(GROUP_ID), USER_ID)).not.toBeNull());
  });

  it('filters the rows by name, ignoring case, and says when nothing matches', async () => {
    await openExercisesAs('member');
    fireEvent.changeText(screen.getByTestId('group-exercises-filter'), 'CABLE');
    expect(rowIds()).toEqual(['group-exercise-row-ge-row']);
    fireEvent.changeText(screen.getByTestId('group-exercises-filter'), 'old squat');
    expect(screen.getByTestId('group-exercises-no-match')).toHaveTextContent(/Archived exercises are hidden/);
    showArchived();
    expect(rowIds()).toEqual(['group-exercise-row-ge-old']);
  });

  it.each<GroupRole>(['owner', 'admin', 'member'])('%s: a row opens the exercise page', async (role) => {
    await openExercisesAs(role);
    fireEvent.press(screen.getByTestId('group-exercise-row-ge-row'));
    expect(mockRouter.push).toHaveBeenLastCalledWith(`/group/${GROUP_ID}/exercises/ge-row/edit`);
  });

  it('member: no Add exercise and no Archive', async () => {
    await openExercisesAs('member');
    showArchived();
    expect(screen.queryByTestId('group-exercises-add-button')).toBeNull();
    expect(screen.queryAllByTestId(/^group-exercise-archive-button-/)).toEqual([]);
  });

  it.each<GroupRole>(['owner', 'admin'])('%s: Add exercise, Archive on active rows, Unarchive on archived ones', async (role) => {
    await openExercisesAs(role);
    // Add sits beside the filter, in one bar.
    const add = screen.getByTestId('group-exercises-add-button');
    expect(add).toHaveTextContent('Add');
    expect(add).toHaveProp('accessibilityLabel', 'Add exercise');
    let bar = add.parent;
    while (bar && (StyleSheet.flatten(bar.props.style) as ViewStyle | undefined)?.flexDirection !== 'row') bar = bar.parent;
    expect(bar).toBeTruthy();
    expect(within(bar!).getByTestId('group-exercises-filter')).toBeTruthy();
    fireEvent.press(screen.getByTestId('group-exercises-add-button'));
    expect(mockRouter.push).toHaveBeenLastCalledWith(`/group/${GROUP_ID}/exercises/new`);
    showArchived();
    expect(screen.getByTestId('group-exercise-archive-button-ge-row')).toHaveProp('accessibilityLabel', 'Archive Cable Row');
    expect(screen.getByTestId('group-exercise-archive-button-ge-old')).toHaveProp('accessibilityLabel', 'Unarchive Old Squat');
  });

  it('empty list: admins see Add exercise, members are told admins add them', async () => {
    api.listCompetitionExercises.mockResolvedValue({ contract_version: 4,exercises: [] });
    await openGroupAs('member');
    expect(await screen.findByTestId('group-exercises-empty')).toHaveTextContent(/Admins add exercises here/);
    expect(screen.queryByTestId('group-exercises-add-button')).toBeNull();
  });

  it('empty list as owner: the empty state, with Add exercise in the section header', async () => {
    api.listCompetitionExercises.mockResolvedValue({ contract_version: 4,exercises: [] });
    await openGroupAs('owner');
    const empty = await screen.findByTestId('group-exercises-empty');
    // One Add exercise, an outline beside the section's micro-label, not repeated in the panel.
    expect(within(empty).queryByTestId('group-exercises-add-button')).toBeNull();
    expect(screen.getAllByTestId('group-exercises-add-button')).toHaveLength(1);
  });

  it('renders the cached list under the offline marker when offline', async () => {
    seedCache(groupCacheKeys.group(GROUP_ID), detailFor('owner'));
    seedCache(groupCacheKeys.groupExercises(GROUP_ID), LIST);
    mockInitialOnline = false;
    api.getGroup.mockRejectedValue(new GroupApiError('NETWORK', 'Network request failed.'));
    api.listCompetitionExercises.mockRejectedValue(new GroupApiError('NETWORK', 'Network request failed.'));
    renderWithTheme(<GroupExerciseLibraryRoute />);
    await screen.findByTestId('group-exercises-list');
    expect(await screen.findByText(/Offline · last updated 09:05/)).toBeTruthy();
  });

  it('shows the offline empty state when offline with nothing cached', async () => {
    seedCache(groupCacheKeys.group(GROUP_ID), detailFor('owner'));
    mockInitialOnline = false;
    api.listCompetitionExercises.mockRejectedValue(new GroupApiError('NETWORK', 'Network request failed.'));
    await openGroupAs('owner');
    expect(await screen.findByTestId('group-screen-exercises-offline-empty-state')).toBeTruthy();
  });

  it("NOT_FOUND on the list shows \"You're no longer a member\" and evicts the cached list", async () => {
    seedCache(groupCacheKeys.groupExercises(GROUP_ID), LIST);
    api.listCompetitionExercises.mockRejectedValue(new GroupApiError('NOT_FOUND', 'group not found'));
    api.getGroup.mockResolvedValue(detailFor('owner'));
    renderWithTheme(<GroupExerciseLibraryRoute />);
    expect(await screen.findByTestId('group-library-lost-access')).toBeTruthy();
    await waitFor(() => expect(readGroupCache(fixture.database, groupCacheKeys.groupExercises(GROUP_ID), USER_ID)).toBeNull());
  });
});

describe('Exercises page: archive and unarchive (owner, admin)', () => {
  it('Archive confirms first; confirming archives, reports it, and refreshes the list', async () => {
    const alert = alertSpy();
    api.archiveCompetitionExercise.mockResolvedValue({ contract_version: 4,exercise: { ...ROW, archived_at_ms: T0 } });
    await openExercisesAs('owner');

    fireEvent.press(screen.getByTestId('group-exercise-archive-button-ge-row'));
    expect(alert).toHaveBeenLastCalledWith('Archive Cable Row?', expect.stringMatching(/read-only/), expect.any(Array));
    await pressAlertButton(alert, 'Cancel');
    expect(api.archiveCompetitionExercise).not.toHaveBeenCalled();

    const reads = api.listCompetitionExercises.mock.calls.length;
    fireEvent.press(screen.getByTestId('group-exercise-archive-button-ge-row'));
    await pressAlertButton(alert, 'Archive');
    expect(api.archiveCompetitionExercise).toHaveBeenCalledWith(GROUP_ID, 'ge-row',true);
    expect(screen.getByTestId('group-exercises-action-feedback')).toHaveTextContent('Cable Row was archived.');
    await waitFor(() => expect(api.listCompetitionExercises.mock.calls.length).toBeGreaterThan(reads));
  });

  it('Unarchive runs without confirmation', async () => {
    const alert = alertSpy();
    api.archiveCompetitionExercise.mockResolvedValue({ contract_version: 4,exercise: { ...OLD, archived_at_ms: null } });
    await openExercisesAs('admin');
    showArchived();
    await act(async () => {
      fireEvent.press(screen.getByTestId('group-exercise-archive-button-ge-old'));
    });
    expect(alert).not.toHaveBeenCalled();
    expect(api.archiveCompetitionExercise).toHaveBeenCalledWith(GROUP_ID, 'ge-old',false);
    expect(screen.getByTestId('group-exercises-action-feedback')).toHaveTextContent('Old Squat is active again.');
  });

  it('refuses to archive offline with no RPC, and says nothing changed', async () => {
    const alert = alertSpy();
    await openExercisesAs('owner');
    emitNetInfo(false);
    fireEvent.press(screen.getByTestId('group-exercise-archive-button-ge-row'));
    await pressAlertButton(alert, 'Archive');
    expect(api.archiveCompetitionExercise).not.toHaveBeenCalled();
    expect(screen.getByTestId('group-exercises-action-feedback')).toHaveTextContent(GROUP_OFFLINE_ACTION_MESSAGE);
  });

  it('shows FORBIDDEN inline and refreshes the group and the list', async () => {
    api.archiveCompetitionExercise.mockRejectedValue(new GroupApiError('FORBIDDEN', 'forbidden'));
    await openExercisesAs('admin');
    const groupReads = api.getGroup.mock.calls.length;
    const listReads = api.listCompetitionExercises.mock.calls.length;
    showArchived();
    await act(async () => {
      fireEvent.press(screen.getByTestId('group-exercise-archive-button-ge-old'));
    });
    expect(screen.getByTestId('group-exercises-action-feedback')).toHaveTextContent(/not allowed to do that any more/);
    await waitFor(() => expect(api.getGroup.mock.calls.length).toBeGreaterThan(groupReads));
    await waitFor(() => expect(api.listCompetitionExercises.mock.calls.length).toBeGreaterThan(listReads));
  });
});

describe('Add exercise route', () => {
  const renderNew = async () => {
    renderWithTheme(<NewGroupExerciseRoute />);
    await screen.findByTestId('group-exercise-source-row');
  };

  const submit = async () => {
    await act(async () => {
      fireEvent.press(screen.getByTestId('group-exercise-form-submit'));
    });
  };

  it('defaults a selected personal Hold to a Seconds comparison', async () => {
    fixture.database.insert(exerciseDefinitions).values({ id: 'hold-plank', name: 'Plank', recordingMode: 'hold' }).run();
    __resetExerciseCatalogCacheForTests();
    api.createCompetitionExercise.mockResolvedValue({ contract_version: 4, exercise: { ...BENCH,
      rules: { ...BENCH.rules, default_metric: 'seconds' } } });
    await renderNew();
    fireEvent.changeText(screen.getByTestId('group-personal-exercise-search'), 'Plank');
    fireEvent.press(screen.getByTestId('group-personal-exercise-hold-plank'));
    expect(screen.getByTestId('group-exercise-default-metric-seconds').props.accessibilityState).toMatchObject({ selected: true });
    await submit();
    expect(api.createCompetitionExercise).toHaveBeenCalledWith(expect.objectContaining({ metric: 'seconds' }));
  });

  it('copies a personal exercise: name, load mode, and auto-links on success', async () => {
    addMyExercise('ex-incline', 'My Incline Press');
    __resetExerciseCatalogCacheForTests();
    api.createCompetitionExercise.mockResolvedValue({
      contract_version: 4,
      exercise: { ...BENCH, group_exercise_id: 'gx-incline', name: 'My Incline Press' },
    });
    const linkSpy = jest.spyOn(linksRepo, 'linkExercise');

    await renderNew();
    expect(screen.getByTestId('group-personal-exercise-picker')).toBeTruthy();
    fireEvent.changeText(screen.getByTestId('group-personal-exercise-search'), 'Incline');
    fireEvent.press(screen.getByTestId('group-personal-exercise-ex-incline'));

    expect(screen.getByTestId('group-exercise-form-name-input').props.value).toBe('My Incline Press');

    await submit();
    expect(api.createCompetitionExercise).toHaveBeenCalledWith({
      groupId: GROUP_ID,
      name: 'My Incline Press',
      mode: 'total_load',
      sourceId: null,
      contribution: 0,
      metric: 'e1rm',
    });
    expect(linkSpy).toHaveBeenCalledWith('ex-incline', GROUP_ID, 'gx-incline');
    expect(mockRouter.back).toHaveBeenCalled();
  });

  it('surfaces local link errors, keeps screen open, and retries link without duplicating exercise', async () => {
    addMyExercise('ex-incline', 'My Incline Press');
    __resetExerciseCatalogCacheForTests();
    api.createCompetitionExercise.mockResolvedValue({
      contract_version: 4,
      exercise: { ...BENCH, group_exercise_id: 'gx-incline', name: 'My Incline Press' },
    });
    const linkSpy = jest.spyOn(linksRepo, 'linkExercise').mockRejectedValueOnce(new Error('Disk full'));

    await renderNew();
    fireEvent.changeText(screen.getByTestId('group-personal-exercise-search'), 'Incline');
    fireEvent.press(screen.getByTestId('group-personal-exercise-ex-incline'));

    await submit();
    expect(api.createCompetitionExercise).toHaveBeenCalledTimes(1);
    expect(linkSpy).toHaveBeenCalledWith('ex-incline', GROUP_ID, 'gx-incline');
    expect(mockRouter.back).not.toHaveBeenCalled();
    expect(screen.getByTestId('group-exercise-form-error')).toHaveTextContent(
      'Group exercise was added, but failed to link your personal exercise: Disk full',
    );
    expect(screen.getByTestId('group-exercise-form-submit')).toHaveTextContent('Retry link');

    // Retrying link uses the existing group exercise without calling createCompetitionExercise again
    linkSpy.mockResolvedValueOnce(undefined as never);
    await submit();
    expect(api.createCompetitionExercise).toHaveBeenCalledTimes(1);
    expect(linkSpy).toHaveBeenCalledTimes(2);
    expect(mockRouter.back).toHaveBeenCalled();
  });

  it('add personal exercise: links even if user navigates back while network RPC is awaiting', async () => {
    let resolvePending!: (value: { contract_version: 4; exercise: CompetitionExerciseWire }) => void;
    const pending = new Promise<{ contract_version: 4; exercise: CompetitionExerciseWire }>((resolve) => {
      resolvePending = resolve;
    });
    api.createCompetitionExercise.mockReturnValue(pending);
    addMyExercise('ex-incline', 'My Incline Press');
    __resetExerciseCatalogCacheForTests();
    const linkSpy = jest.spyOn(linksRepo, 'linkExercise').mockResolvedValue(undefined as never);

    await renderNew();
    fireEvent.changeText(screen.getByTestId('group-personal-exercise-search'), 'Incline');
    fireEvent.press(screen.getByTestId('group-personal-exercise-ex-incline'));
    fireEvent.press(screen.getByTestId('group-exercise-form-submit'));

    expect(api.createCompetitionExercise).toHaveBeenCalled();
    // User navigates back while network create is in flight
    screen.unmount();
    await act(async () => {
      resolvePending({ contract_version: 4, exercise: { ...BENCH, group_exercise_id: 'gx-incline' } });
    });

    expect(linkSpy).toHaveBeenCalledWith('ex-incline', GROUP_ID, 'gx-incline');
    expect(mockRouter.back).not.toHaveBeenCalled();
  });

  it('preserves seed id as sourceId when copying a seeded personal exercise', async () => {
    addMyExercise('seed_barbell_bench_press', 'Barbell Bench Press');
    __resetExerciseCatalogCacheForTests();
    api.createCompetitionExercise.mockResolvedValue({ contract_version: 4, exercise: BENCH });
    const linkSpy = jest.spyOn(linksRepo, 'linkExercise');

    await renderNew();
    fireEvent.changeText(screen.getByTestId('group-personal-exercise-search'), 'Bench');
    fireEvent.press(screen.getByTestId('group-personal-exercise-seed_barbell_bench_press'));

    await submit();
    expect(api.createCompetitionExercise).toHaveBeenCalledWith(
      expect.objectContaining({
        groupId: GROUP_ID,
        name: 'Barbell Bench Press',
        sourceId: 'seed_barbell_bench_press',
      }),
    );
    expect(linkSpy).toHaveBeenCalledWith('seed_barbell_bench_press', GROUP_ID, 'ge-bench');
    expect(mockRouter.back).toHaveBeenCalled();
  });

  it('copies a standard exercise: its seed id, name, and weight entry', async () => {
    const seed = STANDARD_EXERCISE_DEFINITION_SEEDS.find((candidate) => candidate.id === 'seed_barbell_bench_press')!;
    api.createCompetitionExercise.mockResolvedValue({ contract_version: 4, exercise: BENCH });
    await renderNew();
    fireEvent.press(screen.getByTestId('group-exercise-source-catalogue'));
    expect(screen.queryByTestId('group-exercise-form')).toBeNull();
    expect(screen.queryByText('Pick a standard exercise to copy.')).toBeNull();

    fireEvent.changeText(screen.getByTestId('group-standard-exercise-search'), 'barbell bench');
    fireEvent.press(screen.getByTestId(`group-standard-exercise-${seed.id}`));
    expect(screen.getByTestId('group-exercise-form-name-input').props.value).toBe(seed.name);
    expect(screen.queryByText(/Copies the standard exercise/)).toBeNull();

    await submit();
    expect(api.createCompetitionExercise).toHaveBeenCalledWith({ groupId: GROUP_ID,
      name: seed.name,
      mode: seed.loadInputMode,
      sourceId: seed.id,
      contribution: 0, metric: 'e1rm',
    });
    expect(mockRouter.back).toHaveBeenCalled();
  });

  it('keeps the seed id when the copied name is changed', async () => {
    api.createCompetitionExercise.mockResolvedValue({ contract_version: 4, exercise: BENCH });
    await renderNew();
    fireEvent.press(screen.getByTestId('group-exercise-source-catalogue'));
    fireEvent.changeText(screen.getByTestId('group-standard-exercise-search'), 'barbell bench');
    fireEvent.press(screen.getByTestId('group-standard-exercise-seed_barbell_bench_press'));
    fireEvent.changeText(screen.getByTestId('group-exercise-form-name-input'), 'Comp Bench');
    await submit();
    expect(api.createCompetitionExercise).toHaveBeenCalledWith(
      expect.objectContaining({ groupId: GROUP_ID,name: 'Comp Bench',sourceId: 'seed_barbell_bench_press' }),
    );
  });

  it('says so when no standard exercise matches', async () => {
    await renderNew();
    fireEvent.press(screen.getByTestId('group-exercise-source-catalogue'));
    fireEvent.changeText(screen.getByTestId('group-standard-exercise-search'), 'zzz-no-such-lift');
    expect(screen.getByTestId('group-standard-exercise-no-match')).toBeTruthy();
  });

  it('creates a custom exercise with a trimmed name, the chosen weight entry, and no source', async () => {
    api.createCompetitionExercise.mockResolvedValue({ contract_version: 4, exercise: ROW });
    await renderNew();
    fireEvent.press(screen.getByTestId('group-exercise-source-custom'));
    fireEvent.changeText(screen.getByTestId('group-exercise-form-name-input'), '  Sled Push ');
    fireEvent.press(screen.getByTestId('group-exercise-form-load-mode-per_side_load'));
    await submit();
    expect(api.createCompetitionExercise).toHaveBeenCalledWith({ groupId: GROUP_ID,
      name: 'Sled Push',
      mode: 'per_side_load',
      sourceId: null,
      contribution: 0, metric: 'e1rm',
    });
    expect(mockRouter.back).toHaveBeenCalled();
  });

  it('validates the name with the shared ExerciseCore rules before any request', async () => {
    await renderNew();
    fireEvent.press(screen.getByTestId('group-exercise-source-custom'));
    fireEvent.changeText(screen.getByTestId('group-exercise-form-name-input'), ' \t ');
    await submit();
    expect(screen.getByTestId('group-exercise-form-name-error')).toHaveTextContent('Exercise name is required');
    expect(api.createCompetitionExercise).not.toHaveBeenCalled();
  });

  it('refuses offline with no RPC and keeps the draft', async () => {
    await renderNew();
    emitNetInfo(false);
    fireEvent.press(screen.getByTestId('group-exercise-source-custom'));
    fireEvent.changeText(screen.getByTestId('group-exercise-form-name-input'), 'Sled Push');
    await submit();
    expect(api.createCompetitionExercise).not.toHaveBeenCalled();
    expect(screen.getByTestId('group-exercise-form-error')).toHaveTextContent(GROUP_OFFLINE_ACTION_MESSAGE);
    expect(screen.getByTestId('group-exercise-form-name-input').props.value).toBe('Sled Push');
    expect(mockRouter.back).not.toHaveBeenCalled();
  });

  it('shows a transport failure as "nothing changed" and stays', async () => {
    api.createCompetitionExercise.mockRejectedValue(new GroupApiError('NETWORK', 'Network request failed.'));
    await renderNew();
    fireEvent.press(screen.getByTestId('group-exercise-source-custom'));
    fireEvent.changeText(screen.getByTestId('group-exercise-form-name-input'), 'Sled Push');
    await submit();
    expect(screen.getByTestId('group-exercise-form-error')).toHaveTextContent(GROUP_WRITE_UNREACHABLE_MESSAGE);
    expect(mockRouter.back).not.toHaveBeenCalled();
  });

  it('does not offer the form to a member', async () => {
    api.getGroup.mockResolvedValue(detailFor('member'));
    renderWithTheme(<NewGroupExerciseRoute />);
    expect(await screen.findByTestId('group-exercise-new-forbidden')).toBeTruthy();
    expect(screen.queryByTestId('group-exercise-form')).toBeNull();
  });
});

describe('Edit exercise route', () => {
  beforeEach(() => {
    seedCache(groupCacheKeys.group(GROUP_ID), detailFor('owner'));
    seedCache(groupCacheKeys.groupExercises(GROUP_ID), LIST);
  });

  const renderEdit = (exerciseId: string) => {
    mockParams = { groupId: GROUP_ID, exerciseId };
    renderWithTheme(<EditGroupExerciseRoute />);
  };

  it('prefills the shared form from the list and saves the new name and weight entry', async () => {
    api.updateCompetitionExercise.mockResolvedValue({ contract_version: 4, exercise: { ...ROW, name: 'Seated Cable Row' } });
    renderEdit('ge-row');
    const nameInput = await screen.findByTestId('group-exercise-form-name-input');
    expect(nameInput.props.value).toBe('Cable Row');
    expect(screen.getByTestId('group-exercise-form-load-mode-per_side_load').props.accessibilityState).toMatchObject({ selected: true });

    fireEvent.changeText(nameInput, 'Seated Cable Row');
    await act(async () => {
      fireEvent.press(screen.getByTestId('group-exercise-form-submit'));
    });
    expect(api.updateCompetitionExercise).toHaveBeenCalledWith({ groupId: GROUP_ID,exerciseId: 'ge-row',revision: 1,
      name: 'Seated Cable Row',
      mode: 'per_side_load',
      contribution: 0, metric: 'e1rm',
    });
    expect(mockRouter.back).toHaveBeenCalled();
  });

  it('saves a weight-entry change on the first press, against the revision it was edited on', async () => {
    api.updateCompetitionExercise.mockResolvedValue({ contract_version: 4, exercise: ROW });
    renderEdit('ge-row');
    fireEvent.press(await screen.findByTestId('group-exercise-form-load-mode-total_load'));
    expect(screen.getByTestId('group-exercise-form-submit')).toHaveTextContent('Save changes');
    await act(async () => {
      fireEvent.press(screen.getByTestId('group-exercise-form-submit'));
    });
    expect(api.updateCompetitionExercise).toHaveBeenCalledTimes(1);
    expect(api.updateCompetitionExercise).toHaveBeenCalledWith({ groupId: GROUP_ID,exerciseId: 'ge-row',revision: 1,
      name: 'Cable Row', mode: 'total_load', contribution: 0, metric: 'e1rm' });
    expect(mockRouter.back).toHaveBeenCalled();
  });

  it('shows a server VALIDATION refusal next to the form and stays', async () => {
    api.updateCompetitionExercise.mockRejectedValue(
      new GroupApiError('VALIDATION', 'an archived group exercise is read-only; unarchive it first'),
    );
    renderEdit('ge-bench');
    await screen.findByTestId('group-exercise-form');
    await act(async () => {
      fireEvent.press(screen.getByTestId('group-exercise-form-submit'));
    });
    expect(screen.getByTestId('group-exercise-form-error')).toHaveTextContent(
      'An archived group exercise is read-only; unarchive it first. Nothing was changed.',
    );
    expect(mockRouter.back).not.toHaveBeenCalled();
  });

  it('labels an archived exercise and keeps its comparison rules read only', async () => {
    renderEdit('ge-old');
    expect(await screen.findByTestId('group-exercise-edit-archived')).toHaveTextContent('Archived');
    expect(screen.getByTestId('group-exercise-form')).toBeTruthy();
    expect(screen.queryByTestId('group-exercise-form-submit')).toBeNull();
    expect(screen.getByTestId('group-exercise-link-none')).toHaveTextContent('Not linked');
    expect(screen.queryByTestId('group-exercise-link-button')).toBeNull();
  });

  it('shows no rules revision', async () => {
    renderEdit('ge-row');
    await screen.findByTestId('group-exercise-form');
    expect(screen.queryByTestId('group-rules-revision')).toBeNull();
    expect(screen.queryByText(/Rules revision/)).toBeNull();
  });

  it('says the exercise is gone when it is not in the list', async () => {
    renderEdit('ge-missing');
    expect(await screen.findByTestId('group-exercise-edit-missing')).toBeTruthy();
  });

  it('shows a member the rules read only, with their link', async () => {
    seedCache(groupCacheKeys.group(GROUP_ID), detailFor('member'));
    api.getGroup.mockResolvedValue(detailFor('member'));
    renderEdit('ge-row');
    expect(await screen.findByTestId('group-exercise-form')).toBeTruthy();
    expect(screen.queryByTestId('group-exercise-form-submit')).toBeNull();
    expect(screen.queryByTestId('group-exercise-edit-archived')).toBeNull();
    expect(await screen.findByTestId('group-exercise-link-none')).toBeTruthy();
  });

  it('names my linked exercise with its weight entry, and unlinks it from here', async () => {
    const alert = alertSpy();
    addMyExercise('def-comp', 'Bench (comp grip)');
    addLink(GROUP_ID, 'def-comp', 'ge-bench');
    renderEdit('ge-bench');
    const linked = await screen.findByTestId('group-exercise-linked-def-comp');
    expect(linked).toHaveTextContent(/Bench \(comp grip\)/);
    expect(linked).toHaveTextContent(/Total load|Per side/);
    fireEvent.press(screen.getByTestId('group-exercise-unlink-def-comp'));
    expect(alert).toHaveBeenCalled();
    await pressAlertButton(alert, 'Unlink');
    expect(await screen.findByTestId('group-exercise-link-none')).toBeTruthy();
    expect(mockRouter.back).not.toHaveBeenCalled();
  });

  it('offers Link on an active exercise none of mine is linked to, opening the pick sheet', async () => {
    addMyExercise('seed_barbell_bench_press', 'Barbell Bench Press');
    renderEdit('ge-bench');
    fireEvent.press(await screen.findByTestId('group-exercise-link-button'));
    expect(await screen.findByTestId('group-pick-sheet')).toBeTruthy();
  });
});

describe('Every exercise write: offline refusal and server failure', () => {
  const pickBench = () => {
    fireEvent.press(screen.getByTestId('group-exercise-source-catalogue'));
    fireEvent.changeText(screen.getByTestId('group-standard-exercise-search'), 'barbell bench');
    fireEvent.press(screen.getByTestId('group-standard-exercise-seed_barbell_bench_press'));
  };

  const pressSubmit = async () => {
    await act(async () => {
      fireEvent.press(screen.getByTestId('group-exercise-form-submit'));
    });
  };

  it('archive: a server failure shows inline and changes nothing', async () => {
    const alert = alertSpy();
    api.archiveCompetitionExercise.mockRejectedValue(new GroupApiError('NETWORK', 'Network request failed.'));
    await openExercisesAs('owner');
    fireEvent.press(screen.getByTestId('group-exercise-archive-button-ge-row'));
    await pressAlertButton(alert, 'Archive');
    expect(api.archiveCompetitionExercise).toHaveBeenCalledWith(GROUP_ID, 'ge-row',true);
    expect(screen.getByTestId('group-exercises-action-feedback')).toHaveTextContent(GROUP_WRITE_UNREACHABLE_MESSAGE);
    expect(screen.getByTestId('group-exercise-link-status-ge-row')).not.toHaveTextContent(/Archived/);
  });

  it('unarchive: refused offline with no RPC', async () => {
    await openExercisesAs('owner');
    emitNetInfo(false);
    showArchived();
    await act(async () => {
      fireEvent.press(screen.getByTestId('group-exercise-archive-button-ge-old'));
    });
    expect(api.archiveCompetitionExercise).not.toHaveBeenCalled();
    expect(screen.getByTestId('group-exercises-action-feedback')).toHaveTextContent(GROUP_OFFLINE_ACTION_MESSAGE);
  });

  it('a demoted admin loses Add exercise and the row actions after FORBIDDEN', async () => {
    api.archiveCompetitionExercise.mockRejectedValue(new GroupApiError('FORBIDDEN', 'forbidden'));
    await openExercisesAs('admin');
    // Demoted on the server meanwhile: the refresh after the refusal returns a member.
    api.getGroup.mockResolvedValue(detailFor('member'));
    showArchived();
    await act(async () => {
      fireEvent.press(screen.getByTestId('group-exercise-archive-button-ge-old'));
    });
    await waitFor(() => expect(screen.queryByTestId('group-exercises-add-button')).toBeNull());
    expect(screen.queryAllByTestId(/^group-exercise-archive-button-/)).toEqual([]);
  });

  it('catalogue add: refused offline with no RPC, keeping the pick', async () => {
    renderWithTheme(<NewGroupExerciseRoute />);
    await screen.findByTestId('group-exercise-source-row');
    emitNetInfo(false);
    pickBench();
    await pressSubmit();
    expect(api.createCompetitionExercise).not.toHaveBeenCalled();
    expect(screen.getByTestId('group-exercise-form-error')).toHaveTextContent(GROUP_OFFLINE_ACTION_MESSAGE);
    expect(screen.getByTestId('group-exercise-form-name-input').props.value).toBe('Barbell Bench Press');
  });

  it('catalogue add: a server failure shows "nothing changed" and stays', async () => {
    api.createCompetitionExercise.mockRejectedValue(new GroupApiError('NETWORK', 'Network request failed.'));
    renderWithTheme(<NewGroupExerciseRoute />);
    await screen.findByTestId('group-exercise-source-row');
    pickBench();
    await pressSubmit();
    expect(screen.getByTestId('group-exercise-form-error')).toHaveTextContent(GROUP_WRITE_UNREACHABLE_MESSAGE);
    expect(mockRouter.back).not.toHaveBeenCalled();
  });

  describe('rename', () => {
    beforeEach(() => {
      seedCache(groupCacheKeys.group(GROUP_ID), detailFor('owner'));
      seedCache(groupCacheKeys.groupExercises(GROUP_ID), LIST);
      mockParams = { groupId: GROUP_ID, exerciseId: 'ge-row' };
    });

    it('is refused offline with no RPC and keeps the edit', async () => {
      renderWithTheme(<EditGroupExerciseRoute />);
      const nameInput = await screen.findByTestId('group-exercise-form-name-input');
      emitNetInfo(false);
      fireEvent.changeText(nameInput, 'Seated Cable Row');
      await pressSubmit();
      expect(api.updateCompetitionExercise).not.toHaveBeenCalled();
      expect(screen.getByTestId('group-exercise-form-error')).toHaveTextContent(GROUP_OFFLINE_ACTION_MESSAGE);
      expect(screen.getByTestId('group-exercise-form-name-input').props.value).toBe('Seated Cable Row');
    });

    it('shows a transport failure as "nothing changed" and stays', async () => {
      api.updateCompetitionExercise.mockRejectedValue(new GroupApiError('NETWORK', 'Network request failed.'));
      renderWithTheme(<EditGroupExerciseRoute />);
      await screen.findByTestId('group-exercise-form');
      await pressSubmit();
      expect(screen.getByTestId('group-exercise-form-error')).toHaveTextContent(GROUP_WRITE_UNREACHABLE_MESSAGE);
      expect(mockRouter.back).not.toHaveBeenCalled();
    });
  });
});

describe('Link your exercise (E0.4, link-only pick sheet)', () => {
  const liveLinks = () =>
    fixture.database
      .select()
      .from(exerciseGroupLinks)
      .all()
      .filter((row) => row.deletedAt === null);

  it.each<GroupRole>(['member', 'admin', 'owner'])(
    '%s: offered on an active row none of mine is linked to, not on a linked or an archived row',
    async (role) => {
      addMyExercise('def-comp', 'Bench (comp grip)');
      addLink(GROUP_ID, 'def-comp', 'ge-bench');
      await openExercisesAs(role);
      expect(await screen.findByTestId('group-exercise-link-button-ge-row')).toBeTruthy();
      expect(screen.queryByTestId('group-exercise-link-button-ge-bench')).toBeNull();
      expect(screen.queryByTestId('group-exercise-link-button-ge-old')).toBeNull();
    },
  );

  it('links my suggested exercise with "Link", starts no session, and the row reads Linked', async () => {
    addMyExercise('seed_barbell_bench_press', 'Barbell Bench Press');
    await openExercisesAs('member');
    fireEvent.press(await screen.findByTestId('group-exercise-link-button-ge-bench'));
    expect(await screen.findByTestId('group-pick-sheet')).toBeTruthy();
    // The copy's source seed is my exercise: suggested and preselected.
    expect(screen.getByTestId('group-pick-sheet-option-suggested').props.accessibilityState).toMatchObject({ checked: true });
    expect(screen.getByTestId('group-pick-sheet-confirm')).toHaveTextContent('Link');

    await act(async () => {
      fireEvent.press(screen.getByTestId('group-pick-sheet-confirm'));
    });

    expect(liveLinks()).toEqual([
      expect.objectContaining({ id: `${GROUP_ID}:seed_barbell_bench_press`, groupId: GROUP_ID, groupExerciseId: 'ge-bench' }),
    ]);
    expect(fixture.database.select().from(sessions).all()).toHaveLength(0);
    expect(screen.queryByTestId('group-pick-sheet')).toBeNull();
    await waitFor(() =>
      expect(screen.getByTestId('group-exercise-link-status-ge-bench')).toHaveTextContent(/^Linked$/),
    );
    expect(screen.queryByTestId('group-exercise-link-button-ge-bench')).toBeNull();
    expect(screen.getByTestId('group-exercises-action-feedback')).toHaveTextContent('Linked Barbell Bench Press to Bench Press.');
  });

  it('links offline: a local write needs no connection', async () => {
    addMyExercise('seed_barbell_bench_press', 'Barbell Bench Press');
    await openExercisesAs('member');
    emitNetInfo(false);
    fireEvent.press(await screen.findByTestId('group-exercise-link-button-ge-bench'));
    await act(async () => {
      fireEvent.press(screen.getByTestId('group-pick-sheet-confirm'));
    });
    expect(liveLinks()).toHaveLength(1);
    await waitFor(() =>
      expect(screen.getByTestId('group-exercise-link-status-ge-bench')).toHaveTextContent(/^Linked$/),
    );
  });

  it('Add as new opens the prefilled editor and creates my exercise with its link, adding nothing to a session', async () => {
    const create = jest.mocked(createExerciseWithGroupLink);
    create.mockResolvedValue({
      exercise: { bodyweightContribution: 0, splitByGym: false, restTimerSec: null, id: 'ex-new', name: 'Bench Press', loadInputMode: 'total_load', deletedAt: null, mappings: [] },
      link: {} as never,
    });
    await openExercisesAs('member');
    fireEvent.press(await screen.findByTestId('group-exercise-link-button-ge-bench'));
    // None of my exercises matches, so Add as new is preselected.
    expect(screen.getByTestId('group-pick-sheet-option-add-new').props.accessibilityState).toMatchObject({ checked: true });
    mockRouter.push.mockImplementationOnce((href: unknown) => exerciseEditorPage.push(href));
    mockRouter.back.mockImplementationOnce(() => exerciseEditorPage.back());
    fireEvent.press(screen.getByTestId('group-pick-sheet-confirm'));

    // The editor page opens to create my exercise, prefilled from the group's.
    const [href] = exerciseEditorHrefs(mockRouter.push);
    expect(exerciseEditorParams(href).exerciseDefinitionId).toBeNull();
    expect(readExerciseEditorRequest(exerciseEditorParams(href).request)?.title).toBe('Add as new exercise');
    expect(await screen.findByTestId('exercise-editor-name-input')).toHaveProp('value', 'Bench Press');
    await act(async () => {
      fireEvent.press(screen.getByLabelText('Save exercise definition'));
    });
    expect(exerciseEditorPage.isOpen()).toBe(false);

    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        bodyweightContribution: 0,
        name: 'Bench Press',
        loadInputMode: 'total_load',
        mappings: expect.arrayContaining([expect.objectContaining({ muscleGroupId: 'chest', role: 'primary' })]),
      }),
      { groupId: GROUP_ID, groupExerciseId: 'ge-bench' },
    );
    expect(fixture.database.select().from(sessions).all()).toHaveLength(0);
    expect(screen.getByTestId('group-exercises-action-feedback')).toHaveTextContent('Linked Bench Press to Bench Press.');
  });
});

describe('Link your exercise: failure and "Choose another" (review follow-up)', () => {
  const liveLinks = () =>
    fixture.database
      .select()
      .from(exerciseGroupLinks)
      .all()
      .filter((row) => row.deletedAt === null);

  it('a failed link shows inline in the sheet, keeps it open, and writes nothing', async () => {
    addMyExercise('seed_barbell_bench_press', 'Barbell Bench Press');
    jest.spyOn(linksRepo, 'linkExercise').mockRejectedValueOnce(new Error('Disk is full.'));
    await openExercisesAs('member');
    fireEvent.press(await screen.findByTestId('group-exercise-link-button-ge-bench'));
    await act(async () => {
      fireEvent.press(screen.getByTestId('group-pick-sheet-confirm'));
    });
    expect(screen.getByTestId('group-pick-sheet-error')).toHaveTextContent('Disk is full.');
    expect(screen.getByTestId('group-pick-sheet')).toBeTruthy();
    expect(liveLinks()).toHaveLength(0);
    expect(screen.queryByTestId('group-exercises-action-feedback')).toBeNull();
    expect(screen.getByTestId('group-exercise-link-button-ge-bench')).toBeTruthy();
  });

  it('Choose another: my exercise already linked in this group is unavailable; another links, and the first stays put', async () => {
    addMyExercise('def-a', 'Bench A');
    addMyExercise('def-b', 'Sled B');
    addLink(GROUP_ID, 'def-a', 'ge-bench');
    await openExercisesAs('member');
    fireEvent.press(await screen.findByTestId('group-exercise-link-button-ge-row'));
    fireEvent.press(screen.getByTestId('group-pick-sheet-option-other'));
    const taken = screen.getByTestId('group-pick-sheet-choice-def-a');
    expect(taken.props.accessibilityState).toMatchObject({ disabled: true });
    expect(taken.props.accessibilityLabel).toBe('Bench A, already linked in Garage Gym');
    fireEvent.press(screen.getByTestId('group-pick-sheet-choice-def-b'));
    await act(async () => {
      fireEvent.press(screen.getByTestId('group-pick-sheet-confirm'));
    });
    expect(liveLinks().map((link) => [link.exerciseDefinitionId, link.groupExerciseId]).sort()).toEqual([
      ['def-a', 'ge-bench'],
      ['def-b', 'ge-row'],
    ]);
  });
});

describe('Add / edit exercise: stale prefill and late navigation (review follow-up)', () => {
  const deferred = <T,>() => {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>((res) => {
      resolve = res;
    });
    return { promise, resolve };
  };

  const FRESH_ROW: CompetitionExerciseWire = { ...ROW, name: 'Seated Row',rules: { ...ROW.rules,load_input_mode: 'total_load' } };

  const renderEditWithPendingList = () => {
    seedCache(groupCacheKeys.group(GROUP_ID), detailFor('owner'));
    seedCache(groupCacheKeys.groupExercises(GROUP_ID), LIST);
    const fresh = deferred<CompetitionExerciseListWire>();
    api.listCompetitionExercises.mockReturnValue(fresh.promise);
    mockParams = { groupId: GROUP_ID, exerciseId: 'ge-row' };
    renderWithTheme(<EditGroupExerciseRoute />);
    return fresh;
  };

  it('the rename form adopts a fresher list that lands after the cached render, so Save sends the fresh fields', async () => {
    api.updateCompetitionExercise.mockResolvedValue({ contract_version: 4, exercise: FRESH_ROW });
    const fresh = renderEditWithPendingList();
    expect((await screen.findByTestId('group-exercise-form-name-input')).props.value).toBe('Cable Row');

    await act(async () => {
      fresh.resolve({ contract_version: 4, exercises: [BENCH, FRESH_ROW, OLD] });
    });
    await waitFor(() => expect(screen.getByTestId('group-exercise-form-name-input').props.value).toBe('Seated Row'));
    expect(screen.getByTestId('group-exercise-form-load-mode-total_load').props.accessibilityState).toMatchObject({ selected: true });

    await act(async () => {
      fireEvent.press(screen.getByTestId('group-exercise-form-submit'));
    });
    expect(api.updateCompetitionExercise).toHaveBeenCalledWith({ groupId: GROUP_ID,exerciseId: 'ge-row',revision: 1, name: 'Seated Row',
      mode: 'total_load',contribution: 0,metric: 'e1rm' });
  });

  it('keeps what the user typed when a fresher list lands afterwards', async () => {
    const fresh = renderEditWithPendingList();
    fireEvent.changeText(await screen.findByTestId('group-exercise-form-name-input'), 'My Row');
    await act(async () => {
      fresh.resolve({ contract_version: 4, exercises: [BENCH, FRESH_ROW, OLD] });
    });
    expect(screen.getByTestId('group-exercise-form-name-input').props.value).toBe('My Row');
  });

  it('a new exercise route with the same revision cannot inherit another exercise’s dirty draft',async()=>{
    api.updateCompetitionExercise.mockResolvedValue({ contract_version: 4,exercise: BENCH });
    mockParams={ groupId: GROUP_ID,exerciseId: 'ge-row' };
    renderWithTheme(<EditGroupExerciseRoute />);
    fireEvent.changeText(await screen.findByTestId('group-exercise-form-name-input'),'Typed for Row');
    mockParams={ groupId: GROUP_ID,exerciseId: 'ge-bench' };
    screen.rerender(<EditGroupExerciseRoute />);
    await waitFor(()=>expect(screen.getByTestId('group-exercise-form-name-input').props.value).toBe('Bench Press'));
    fireEvent.press(screen.getByTestId('group-exercise-form-submit'));
    await waitFor(()=>expect(api.updateCompetitionExercise).toHaveBeenCalledWith(expect.objectContaining({
      exerciseId: 'ge-bench',name: 'Bench Press',revision: 1 })));
  });

  it('add: a save that finishes after the user left does not navigate back again', async () => {
    const pending = deferred<{ contract_version: 4; exercise: CompetitionExerciseWire }>();
    api.createCompetitionExercise.mockReturnValue(pending.promise);
    renderWithTheme(<NewGroupExerciseRoute />);
    await screen.findByTestId('group-exercise-source-row');
    fireEvent.press(screen.getByTestId('group-exercise-source-custom'));
    fireEvent.changeText(screen.getByTestId('group-exercise-form-name-input'), 'Sled Push');
    fireEvent.press(screen.getByTestId('group-exercise-form-submit'));
    expect(api.createCompetitionExercise).toHaveBeenCalled();
    // The user taps the header Back while the request is in flight.
    screen.unmount();
    await act(async () => {
      pending.resolve({ contract_version: 4, exercise: ROW });
    });
    expect(mockRouter.back).not.toHaveBeenCalled();
  });

  it('rename: a save that finishes after the user left does not navigate back again', async () => {
    const pending = deferred<{ contract_version: 4; exercise: CompetitionExerciseWire }>();
    api.updateCompetitionExercise.mockReturnValue(pending.promise);
    seedCache(groupCacheKeys.group(GROUP_ID), detailFor('owner'));
    seedCache(groupCacheKeys.groupExercises(GROUP_ID), LIST);
    mockParams = { groupId: GROUP_ID, exerciseId: 'ge-row' };
    renderWithTheme(<EditGroupExerciseRoute />);
    await screen.findByTestId('group-exercise-form');
    fireEvent.press(screen.getByTestId('group-exercise-form-submit'));
    expect(api.updateCompetitionExercise).toHaveBeenCalled();
    screen.unmount();
    await act(async () => {
      pending.resolve({ contract_version: 4, exercise: ROW });
    });
    expect(mockRouter.back).not.toHaveBeenCalled();
  });
});

describe('Unlink from the group exercise list', () => {
  const deferred = <T,>() => {
    let resolve!: (value: T) => void;
    let reject!: (reason: Error) => void;
    const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
    return { promise, resolve, reject };
  };
  const prepare = () => {
    addMyExercise('def-a', 'My Bench');
    addLink(GROUP_ID, 'def-a', 'ge-bench');
  };
  const unlinkButton = () => screen.getByTestId('group-exercise-unlink-button-ge-bench');
  const openConfirmation = async () => {
    const spy = alertSpy();
    fireEvent.press(unlinkButton());
    return spy;
  };
  const dismissChooser = () => screen.UNSAFE_getAllByType(Modal).find((node) => node.props.testID === 'group-unlink-chooser-modal')!.props.onDismiss;
  const choose = (id: string) => {
    const dismiss = dismissChooser();
    fireEvent.press(screen.getByTestId(`group-unlink-choice-${id}`));
    // iOS presents the alert only once the native chooser has dismissed.
    act(() => dismiss());
  };

  it.each<GroupRole>(['member', 'admin', 'owner'])('%s can cancel, then remove exactly their link without navigating', async (role) => {
    prepare();
    addLink('another-group', 'def-a', 'ge-bench');
    await openExercisesAs(role);
    await screen.findByTestId('group-exercise-unlink-button-ge-bench');
    const spy = await openConfirmation();
    expect(spy.mock.calls[0][0]).toBe('Unlink “My Bench”?');
    expect(spy.mock.calls[0][1]).toContain('both All and Certified leaderboards');
    expect(spy.mock.calls[0][1]).toContain('Past activity and existing certifications will be kept.');
    await pressAlertButton(spy, 'Cancel');
    expect(await linksRepo.listLinks()).toHaveLength(2);
    fireEvent.press(unlinkButton());
    await pressAlertButton(spy, 'Unlink');
    await waitFor(() => expect(screen.getByTestId('group-exercise-link-status-ge-bench')).toHaveTextContent('Not linked'));
    expect(screen.getByTestId('group-exercise-link-button-ge-bench')).toBeTruthy();
    expect(screen.getByTestId('group-exercises-action-feedback')).toHaveTextContent('Unlinked “My Bench” from “Bench Press”.');
    expect((await linksRepo.listLinks()).map((link) => link.groupId)).toEqual(['another-group']);
    expect(mockRouter.push).not.toHaveBeenCalled();
  });

  it('chooses by stable ID among duplicate, missing, and deleted names; cancel and reopen use refreshed links', async () => {
    addMyExercise('def-a', 'Same name');
    addMyExercise('def-b', 'Same name');
    addLink(GROUP_ID, 'def-a', 'ge-bench');
    addLink(GROUP_ID, 'def-b', 'ge-bench');
    addMyExercise('missing-id', 'Unavailable');
    const listCatalog = exerciseCatalogRepo.listExerciseCatalogExercises;
    jest.spyOn(exerciseCatalogRepo, 'listExerciseCatalogExercises').mockImplementation(async (options) =>
      (await listCatalog(options)).filter((exercise) => exercise.id !== 'missing-id'));
    addLink(GROUP_ID, 'missing-id', 'ge-bench');
    fixture.database.update(exerciseDefinitions).set({ deletedAt: new Date(T0) }).run();
    await openExercisesAs('member');
    await screen.findByTestId('group-exercise-unlink-button-ge-bench');
    const spy = alertSpy();
    fireEvent.press(unlinkButton());
    expect(screen.getByText('Your linked exercises')).toBeTruthy();
    expect(screen.getByText('Bench Press · Garage Gym')).toBeTruthy();
    expect(screen.getByText(/Unnamed personal exercise/)).toBeTruthy();
    expect(screen.getByTestId('group-unlink-choice-def-a').props.accessibilityLabel).toContain('def-a');
    expect(screen.getByTestId('group-unlink-choice-def-b').props.accessibilityLabel).toContain('def-b');
    choose('def-b');
    await pressAlertButton(spy, 'Cancel');
    expect(await linksRepo.listLinks()).toHaveLength(3);
    fireEvent.press(unlinkButton());
    choose('def-b');
    await pressAlertButton(spy, 'Unlink');
    expect((await linksRepo.listLinks()).map((link) => link.exerciseDefinitionId)).toEqual(['def-a', 'missing-id']);
    fireEvent.press(unlinkButton());
    expect(screen.queryByTestId('group-unlink-choice-def-b')).toBeNull();
    choose('missing-id');
    expect(spy.mock.calls.at(-1)?.[0]).toMatch(/Unnamed personal exercise/);
    await pressAlertButton(spy, 'Unlink');
    expect((await linksRepo.listLinks()).map((link) => link.exerciseDefinitionId)).toEqual(['def-a']);
  });

  it('returns VoiceOver focus to the row after a confirmed unlink', async () => {
    // Jest has no native views: a handle for the row the flow registered stands in.
    const handle = jest.spyOn(jest.requireActual<typeof import('react-native')>('react-native'), 'findNodeHandle').mockReturnValue(101);
    const focus = jest.spyOn(AccessibilityInfo, 'setAccessibilityFocus').mockImplementation(() => undefined);
    addMyExercise('def-a', 'My Bench');
    addLink(GROUP_ID, 'def-a', 'ge-bench');
    await openExercisesAs('member');
    const spy = alertSpy();
    fireEvent.press(await screen.findByTestId('group-exercise-unlink-button-ge-bench'));
    await pressAlertButton(spy, 'Unlink');
    await waitFor(() => expect(focus).toHaveBeenCalledWith(101));
    expect(await screen.findByTestId('group-exercise-link-button-ge-bench')).toBeTruthy();
    handle.mockRestore();
  });

  it('dismissing the chooser does not open a confirmation or write', async () => {
    prepare();
    addMyExercise('def-b', 'Other');
    addLink(GROUP_ID, 'def-b', 'ge-bench');
    await openExercisesAs('owner');
    await screen.findByTestId('group-exercise-unlink-button-ge-bench');
    const spy = alertSpy();
    fireEvent.press(unlinkButton());
    const dismiss = dismissChooser();
    // No Cancel (G5): the backdrop dismisses the chooser.
    fireEvent.press(screen.getByTestId('group-unlink-chooser-backdrop', { includeHiddenElements: true }));
    act(() => dismiss());
    expect(spy).not.toHaveBeenCalled();
    expect(await linksRepo.listLinks()).toHaveLength(2);
  });

  it('stale confirmation cannot remove a retargeted mapping', async () => {
    prepare();
    await openExercisesAs('member');
    await screen.findByTestId('group-exercise-unlink-button-ge-bench');
    const spy = await openConfirmation();
    await linksRepo.linkExercise('def-a', GROUP_ID, 'ge-row');
    await pressAlertButton(spy, 'Unlink');
    expect(await linksRepo.listLinks()).toEqual([expect.objectContaining({ groupExerciseId: 'ge-row' })]);
    expect(screen.getByTestId('group-exercises-action-feedback')).toHaveTextContent(/link changed.*Nothing was unlinked/i);
    expect(screen.getByTestId('group-exercise-link-status-ge-row')).toHaveTextContent(/^Linked$/);
  });

  it('a failed write leaves the link visible and can be retried from its control', async () => {
    prepare();
    await openExercisesAs('member');
    await screen.findByTestId('group-exercise-unlink-button-ge-bench');
    const write = jest.spyOn(linksRepo, 'unlinkExercise').mockRejectedValueOnce(new Error('Disk unavailable'));
    const spy = await openConfirmation();
    await pressAlertButton(spy, 'Unlink');
    expect(screen.getByTestId('group-exercises-action-feedback')).toHaveTextContent(/Couldn't unlink.*Try again/);
    expect(await linksRepo.listLinks()).toHaveLength(1);
    fireEvent.press(unlinkButton());
    await pressAlertButton(spy, 'Unlink');
    expect(write).toHaveBeenCalledTimes(2);
    expect(await linksRepo.listLinks()).toEqual([]);
  });

  it('pending submission disables repeat taps, including a duplicate native alert callback', async () => {
    prepare();
    await openExercisesAs('member');
    await screen.findByTestId('group-exercise-unlink-button-ge-bench');
    const pending = deferred<boolean>();
    const write = jest.spyOn(linksRepo, 'unlinkExercise').mockReturnValue(pending.promise);
    const spy = await openConfirmation();
    await pressAlertButton(spy, 'Unlink');
    expect(unlinkButton()).toBeDisabled();
    await pressAlertButton(spy, 'Unlink');
    fireEvent.press(unlinkButton());
    expect(write).toHaveBeenCalledTimes(1);
    await act(async () => pending.resolve(true));
  });

  it('does not offer link or unlink while the local read is loading; read errors have a retry', async () => {
    prepare();
    const pending = deferred<Awaited<ReturnType<typeof linksRepo.listLinks>>>();
    const read = jest.spyOn(linksRepo, 'listLinks').mockReturnValueOnce(pending.promise);
    await openExercisesAs('member');
    expect(screen.queryByTestId('group-exercise-unlink-button-ge-bench')).toBeNull();
    expect(screen.queryByTestId('group-exercise-link-button-ge-bench')).toBeNull();
    await act(async () => pending.reject(new Error('Read failed')));
    expect(screen.getByTestId('group-exercises-links-error')).toBeTruthy();
    expect(screen.queryByTestId('group-exercise-link-status-ge-bench')).toBeNull();
    await act(async () => fireEvent.press(screen.getByTestId('group-exercises-links-retry')));
    expect(await screen.findByTestId('group-exercise-unlink-button-ge-bench')).toBeTruthy();
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('a read failure after a committed unlink keeps success and a separate unknown-status error', async () => {
    prepare();
    await openExercisesAs('member');
    await screen.findByTestId('group-exercise-unlink-button-ge-bench');
    const spy = await openConfirmation();
    jest.spyOn(linksRepo, 'listLinks').mockRejectedValueOnce(new Error('Read failed'));
    await pressAlertButton(spy, 'Unlink');
    expect(screen.getByTestId('group-exercises-action-feedback')).toHaveTextContent(/Unlinked “My Bench”/);
    expect(screen.getByTestId('group-exercises-links-error')).toBeTruthy();
    expect(screen.queryByTestId('group-exercise-link-status-ge-bench')).toBeNull();
    expect(await linksRepo.listLinks()).toEqual([]);
  });

  it('unlinks offline and keeps the marker and reconnect notice', async () => {
    prepare();
    seedCache(groupCacheKeys.group(GROUP_ID), detailFor('member'));
    seedCache(groupCacheKeys.groupExercises(GROUP_ID), LIST);
    mockInitialOnline = false;
    api.getGroup.mockRejectedValue(new GroupApiError('NETWORK', 'offline'));
    api.listCompetitionExercises.mockRejectedValue(new GroupApiError('NETWORK', 'offline'));
    await openExercisesAs('member');
    await screen.findByTestId('group-exercise-unlink-button-ge-bench');
    const spy = await openConfirmation();
    await pressAlertButton(spy, 'Unlink');
    expect(await linksRepo.listLinks()).toEqual([]);
    expect(screen.getByTestId('groups-offline-banner')).toBeTruthy();
    expect(screen.getByTestId('group-exercises-action-feedback')).toHaveTextContent(/Leaderboards will update after you reconnect and sync/);
  });

  it('archived links remain removable and the confirmation explains the frozen board', async () => {
    addMyExercise('def-a', 'My Squat');
    addLink(GROUP_ID, 'def-a', 'ge-old');
    await openExercisesAs('member');
    showArchived();
    const button = await screen.findByTestId('group-exercise-unlink-button-ge-old');
    const spy = alertSpy();
    fireEvent.press(button);
    expect(spy.mock.calls[0][1]).toContain('Archived leaderboards stay unchanged');
    await pressAlertButton(spy, 'Unlink');
    expect(await linksRepo.listLinks()).toEqual([]);
    expect(screen.queryByTestId('group-exercise-link-button-ge-old')).toBeNull();
  });
});

describe('Design language', () => {
  type TestNode = typeof screen.UNSAFE_root;
  /** testIDs of the host views drawn on the `accent` ground (G6: at most one per screen or sheet). */
  const accentGrounds = (root: TestNode): string[] =>
    root
      .findAll((node: TestNode) => typeof node.type === 'string')
      .filter((node: TestNode) => (StyleSheet.flatten(node.props.style) as ViewStyle | undefined)?.backgroundColor === roles.accent)
      .map((node: TestNode) => String(node.props.testID));

  it('the Exercises section draws no accent: Add exercise is a tinted outline, Archived a Tag', async () => {
    await openExercisesAs('owner');
    const section = screen.getByTestId('group-screen-exercises');
    expect(accentGrounds(section)).toEqual([]);
    // The secondary: an accent tint, never the accent ground itself.
    expect(StyleSheet.flatten(screen.getByTestId('group-exercises-add-button').props.style)).toMatchObject({
      backgroundColor: roles.accentWash,
    });
    showArchived();
    expect(screen.getByTestId('group-exercise-archived-ge-old')).toHaveTextContent('Archived');
  });

  it('the pick sheet has one accent, its confirm, and radio rows with no ground change', async () => {
    addMyExercise('seed_barbell_bench_press', 'Barbell Bench Press');
    await openExercisesAs('member');
    fireEvent.press(await screen.findByTestId('group-exercise-link-button-ge-bench'));
    const sheet = await screen.findByTestId('group-pick-sheet');
    expect(accentGrounds(sheet)).toEqual(['group-pick-sheet-confirm']);
    const suggested = screen.getByTestId('group-pick-sheet-option-suggested');
    expect(suggested.props.accessibilityRole).toBe('radio');
    expect(StyleSheet.flatten(suggested.props.style)?.backgroundColor).toBeUndefined();
    expect(screen.getByTestId('group-pick-sheet-option-add-new').props.accessibilityState).toEqual({ checked: false });
  });

  it('Add exercise: the picked personal exercise is the checked radio, and the submit the one accent', async () => {
    addMyExercise('ex-bench', 'Barbell Bench Press');
    addMyExercise('ex-squat', 'Back Squat');
    __resetExerciseCatalogCacheForTests();
    renderWithTheme(<NewGroupExerciseRoute />);
    await screen.findByTestId('group-exercise-source-row');
    expect(accentGrounds(screen.UNSAFE_root)).toEqual([]);

    fireEvent.changeText(screen.getByTestId('group-personal-exercise-search'), 'Bench');
    fireEvent.press(screen.getByTestId('group-personal-exercise-ex-bench'));

    expect(screen.getByTestId('group-personal-exercise-ex-bench').props.accessibilityState).toEqual({ checked: true });
    expect(accentGrounds(screen.UNSAFE_root)).toEqual(['group-exercise-form-submit']);
  });

  it('Add exercise: the picked standard exercise is the checked radio, and the submit the one accent', async () => {
    renderWithTheme(<NewGroupExerciseRoute />);
    await screen.findByTestId('group-exercise-source-row');
    expect(accentGrounds(screen.UNSAFE_root)).toEqual([]);
    fireEvent.press(screen.getByTestId('group-exercise-source-catalogue'));
    fireEvent.changeText(screen.getByTestId('group-standard-exercise-search'), 'barbell bench');
    fireEvent.press(screen.getByTestId('group-standard-exercise-seed_barbell_bench_press'));

    expect(screen.getByTestId('group-standard-exercise-seed_barbell_bench_press').props.accessibilityState).toEqual({ checked: true });
    const others = screen
      .getAllByTestId(/^group-standard-exercise-seed_/)
      .filter((node) => node.props.testID !== 'group-standard-exercise-seed_barbell_bench_press');
    expect(others.length).toBeGreaterThan(0);
    for (const node of others) expect(node.props.accessibilityState).toEqual({ checked: false });
    expect(accentGrounds(screen.UNSAFE_root)).toEqual(['group-exercise-form-submit']);
  });
});
