/* eslint-disable import/first */

import * as mockReact from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { Alert, Modal } from 'react-native';

import { createInMemoryDatabase, type InMemoryDatabaseFixture } from './helpers/in-memory-db';

let fixture: InMemoryDatabaseFixture;
const mockCurrentDatabase = () => fixture.database;

jest.mock('@/src/data/bootstrap', () => ({
  bootstrapLocalDataLayer: () => Promise.resolve(mockCurrentDatabase()),
}));

jest.mock('@/src/sync/write-nudge', () => ({ notifyLocalWrite: jest.fn() }));

let mockConnected: boolean | null = true;
jest.mock('@react-native-community/netinfo', () => ({
  __esModule: true,
  default: {
    addEventListener: (listener: (state: { isConnected: boolean | null }) => void) => {
      listener({ isConnected: mockConnected });
      return () => undefined;
    },
  },
}));

const mockRouter = { push: jest.fn(), replace: jest.fn(), back: jest.fn() };
jest.mock('expo-router', () => ({
  useRouter: () => mockRouter,
  useFocusEffect: (callback: () => void | (() => void)) => {
    mockReact.useEffect(() => callback(), [callback]);
  },
}));

jest.mock('@/src/groups/api', () => ({
  ...jest.requireActual('@/src/groups/api'),
  listGroupSharedLibrary: jest.fn(),
  listCompetitionExercises: jest.fn(async () => ({ contract_version: 4, exercises: [] })),
  adoptGroupSharedExercise: jest.fn(),
  listGroupExerciseVotes: jest.fn(),
  setGroupExerciseVote: jest.fn(),
  publishGroupSharedExercise: jest.fn(),
  deleteGroupSharedExercise: jest.fn(),
}));

import * as groupsApi from '@/src/groups/api';
import type { LocalDatabase } from '@/src/data/bootstrap';
import { StreamSharedExerciseCard } from '@/components/groups/stream-shared-exercise-card';
import { GroupSharedExercisesList } from '@/components/groups/group-shared-exercises-list';
import { readExerciseEditorRequest, resetExerciseEditorOpenGuard } from '@/components/exercise-catalog/exercise-editor-request';
import { seedSystemExerciseCatalog } from '@/src/data/exercise-catalog-seeds';
import { __resetExerciseCatalogCacheForTests } from '@/src/exercise-catalog/cache';
import { listLinks } from '@/src/data/exercise-group-links';
import { saveExerciseCatalogExercise, listExerciseCatalogExercises } from '@/src/data/exercise-catalog';
import { applyBroadTemplate, setMuscleTracked } from '@/src/data/muscle-report-settings';
import { invalidateExerciseCatalogCache } from '@/src/exercise-catalog/invalidation';
import type { CompetitionStreamSharedExerciseWire, GroupSharedLibraryItem } from '@/src/groups/competition-wire';

const SAMPLE_SHARED_ITEM: CompetitionStreamSharedExerciseWire = {
  kind: 'shared_exercise',
  key: 'shared_exercise:ev1',
  sort_at_ms: Date.now(),
  id: 'shared-ex-1',
  group_id: 'group-1',
  shared_by: { user_id: 'user-other', username: 'lifter_joe' },
  exercise: {
    group_exercise_id: 'ge-1',
    group_exercise_name: 'Bench Press (Competition)',
    name: 'Paused Bench Press',
    load_input_mode: 'total_load',
    bodyweight_contribution: 0,
    mappings: [{ muscle_group_id: 'chest', weight: 1, role: 'primary' }],
    created_at_ms: Date.now(),
  },
};

describe('StreamSharedExerciseCard', () => {
  beforeEach(async () => {
    fixture = createInMemoryDatabase();
    await seedSystemExerciseCatalog(fixture.database as unknown as LocalDatabase);
    __resetExerciseCatalogCacheForTests();
    jest.clearAllMocks();
  });

  afterEach(() => {
    fixture.close();
  });

  it('imports a timed share from Stream without copying its legacy competition association', async () => {
    render(
      <StreamSharedExerciseCard
        item={{ ...SAMPLE_SHARED_ITEM, exercise: { ...SAMPLE_SHARED_ITEM.exercise, recording_mode: 'hold' } }}
        onAdded={jest.fn()}
        showGroupName={false}
        userId="user-me"
      />,
    );

    expect(screen.getByText('lifter_joe shared an exercise')).toBeTruthy();
    expect(screen.getByText('Paused Bench Press')).toBeTruthy();
    fireEvent.press(screen.getByTestId('group-stream-shared-exercise-shared-ex-1-add-btn'));
    await screen.findByTestId('group-stream-shared-exercise-shared-ex-1-feedback');
    expect(await listExerciseCatalogExercises()).toEqual(expect.arrayContaining([
      expect.objectContaining({ name: 'Paused Bench Press', recordingMode: 'hold' }),
    ]));
    expect(await listLinks()).toEqual([]);
  });

  it('keeps an already owned exercise out of the Stream import actions, even with a legacy association', async () => {
    await saveExerciseCatalogExercise({ name: SAMPLE_SHARED_ITEM.exercise.name, mappings: [{ muscleGroupId: 'chest', weight: 1, role: 'primary' }] });
    render(<StreamSharedExerciseCard item={SAMPLE_SHARED_ITEM} showGroupName={false} userId="user-me" />);
    expect(await screen.findByText('Already in your exercises')).toBeTruthy();
    expect(screen.queryByText('Link to leaderboard')).toBeNull();
    expect(await listLinks()).toEqual([]);
  });

  it('projects muscles through user muscle setup: merges broad entries and hides untracked muscles', async () => {
    // Set broad preset (merges 'chest' and 'serratus_anterior' into 'Chest') and untrack 'quads'
    await applyBroadTemplate();
    await setMuscleTracked(['quads'], false);
    await invalidateExerciseCatalogCache();

    const itemWithMultipleMuscles: CompetitionStreamSharedExerciseWire = {
      ...SAMPLE_SHARED_ITEM,
      id: 'shared-ex-muscles',
      exercise: {
        ...SAMPLE_SHARED_ITEM.exercise,
        mappings: [
          { muscle_group_id: 'chest', weight: 1, role: 'primary' },
          { muscle_group_id: 'serratus_anterior', weight: 0.5, role: 'secondary' },
          { muscle_group_id: 'quads', weight: 0.5, role: 'secondary' },
        ],
      },
    };

    render(
      <StreamSharedExerciseCard
        item={itemWithMultipleMuscles}
        onAdded={jest.fn()}
        showGroupName={false}
        userId="user-me"
      />,
    );

    await waitFor(() => {
      // 'Chest' should be shown once as the merged muscle pill
      expect(screen.getAllByText('Chest')).toHaveLength(1);
    });
    // Raw anatomy entry 'serratus_anterior' should not be shown
    expect(screen.queryByText('serratus_anterior')).toBeNull();
    expect(screen.queryByText('Serratus Anterior')).toBeNull();
    // Untracked 'quads' / 'Quads' should not be shown
    expect(screen.queryByText('Quads')).toBeNull();
    expect(screen.queryByText('quads')).toBeNull();
  });

  it('renders no actions and no redundant status tag when viewer is the author', async () => {
    // Save matching exercise in catalog as it naturally exists for the author
    await saveExerciseCatalogExercise({
      name: 'Paused Bench Press',
      loadInputMode: 'total_load',
      mappings: [{ muscleGroupId: 'chest', weight: 1, role: 'primary' }],
    });

    render(
      <StreamSharedExerciseCard
        item={SAMPLE_SHARED_ITEM}
        onAdded={jest.fn()}
        showGroupName={false}
        userId="user-other" // Same as SAMPLE_SHARED_ITEM.shared_by.user_id
      />,
    );

    expect(screen.getByText('You shared an exercise')).toBeTruthy();
    expect(screen.getByText('Paused Bench Press')).toBeTruthy();

    // Author should see NO actions
    expect(screen.queryByTestId('group-stream-shared-exercise-shared-ex-1-add-btn')).toBeNull();
    expect(screen.queryByTestId('group-stream-shared-exercise-shared-ex-1-add-new-btn')).toBeNull();
    expect(screen.queryByTestId('group-stream-shared-exercise-shared-ex-1-link-existing-btn')).toBeNull();
    expect(screen.queryByTestId('group-stream-shared-exercise-shared-ex-1-customize-btn')).toBeNull();
    expect(screen.queryByTestId('group-stream-shared-exercise-shared-ex-1-status-exists')).toBeNull();
  });

  it('shows Already in your exercises and no Add button when matching exercise exists and there is no leaderboard', async () => {
    await saveExerciseCatalogExercise({
      name: 'Standalone Press',
      loadInputMode: 'total_load',
      mappings: [{ muscleGroupId: 'chest', weight: 1, role: 'primary' }],
    });

    const itemWithoutLeaderboard: CompetitionStreamSharedExerciseWire = {
      ...SAMPLE_SHARED_ITEM,
      id: 'shared-standalone-1',
      exercise: {
        ...SAMPLE_SHARED_ITEM.exercise,
        name: 'Standalone Press',
        group_exercise_id: null,
        group_exercise_name: null,
      },
    };

    render(
      <StreamSharedExerciseCard
        item={itemWithoutLeaderboard}
        onAdded={jest.fn()}
        showGroupName={false}
        userId="user-me"
      />,
    );

    await waitFor(() => {
      expect(screen.getByTestId('group-stream-shared-exercise-shared-standalone-1-status-exists')).toBeTruthy();
    });

    // Should NOT offer "Add another" or "Add as new" or "Add to my exercises"
    expect(screen.queryByTestId('group-stream-shared-exercise-shared-standalone-1-add-btn')).toBeNull();
    expect(screen.queryByTestId('group-stream-shared-exercise-shared-standalone-1-add-new-btn')).toBeNull();
    expect(screen.queryByTestId('group-stream-shared-exercise-shared-standalone-1-add-another-btn')).toBeNull();
  });
});

describe('Shared library', () => {
  const api = jest.mocked(groupsApi);
  const item: GroupSharedLibraryItem = {
    id: SAMPLE_SHARED_ITEM.id, group_id: SAMPLE_SHARED_ITEM.group_id, shared_by: SAMPLE_SHARED_ITEM.shared_by,
    exercise: SAMPLE_SHARED_ITEM.exercise, recording_mode: 'hold', deleted_at_ms: null,
  };
  const payload = { contract_version: 4 as const, group_id: 'group-1', shared_exercises: [item] };
  const tally = { exercise_id: item.id, keep_count: 3, review_count: 1, my_vote: null };
  const onShareDismiss = jest.fn();
  const options = {
    query: '', sort: { field: 'name' as const, descending: false }, setSort: jest.fn(),
    inactive: false, active: true, offline: false, refreshGroup: jest.fn(async () => {}), registerRefresh: jest.fn<void, [(() => Promise<void>) | null]>(),
  };
  const mount = (role: 'owner' | 'admin' | 'member' = 'member', inactive = false, shareOpen = false) =>
    render(<GroupSharedExercisesList userId="user-me" summary={{ group_id: 'group-1', name: 'Gym', description: null,
      member_count: 2, my_role: role, bodyweight_calculations_enabled: false }}
      options={{ ...options, inactive }} shareOpen={shareOpen} onShareDismiss={onShareDismiss} />);

  const openMenu = async () => fireEvent.press(await screen.findByTestId('group-shared-exercise-shared-ex-1-options'));
  const choose = (label: string) => {
    const modal = screen.UNSAFE_getAllByType(Modal).find(node => node.props.testID === 'group-library-row-menu-modal' && node.props.visible);
    fireEvent.press(screen.getByText(label));
    act(() => modal?.props.onDismiss?.());
  };

  beforeEach(async () => {
    fixture = createInMemoryDatabase();
    await seedSystemExerciseCatalog(fixture.database as unknown as LocalDatabase);
    __resetExerciseCatalogCacheForTests();
    resetExerciseEditorOpenGuard();
    jest.clearAllMocks();
    api.listGroupSharedLibrary.mockResolvedValue(payload);
    api.listGroupExerciseVotes.mockResolvedValue({ contract_version: 4, group_id: 'group-1', votes: [tally] });
  });

  afterEach(() => fixture.close());

  it('opens read-only details from the name and imports a personal copy from the menu', async () => {
    mount();
    fireEvent.press(await screen.findByTestId('group-shared-exercise-shared-ex-1-open'));
    expect(mockRouter.push).toHaveBeenCalledWith({ pathname: '/group/[groupId]/shared/[exerciseId]',
      params: { groupId: 'group-1', exerciseId: item.id } });
    await openMenu();
    choose('Add to my exercises');
    await screen.findByTestId('group-shared-exercises-feedback');
    expect(await listExerciseCatalogExercises()).toEqual(expect.arrayContaining([
      expect.objectContaining({ name: item.exercise.name, recordingMode: 'hold' }),
    ]));
    expect(await listLinks()).toEqual([]);
  });

  it('imports a personal copy directly from the inline row Add button and hides it once added', async () => {
    mount();
    fireEvent.press(await screen.findByTestId('group-shared-exercise-shared-ex-1-quick-add-btn'));
    await screen.findByTestId('group-shared-exercises-feedback');
    expect(await listExerciseCatalogExercises()).toEqual(expect.arrayContaining([
      expect.objectContaining({ name: item.exercise.name, recordingMode: 'hold' }),
    ]));
    await waitFor(() => {
      expect(screen.queryByTestId('group-shared-exercise-shared-ex-1-quick-add-btn')).toBeNull();
    });
    expect(screen.getByText('In your exercises')).toBeTruthy();
  });

  it('opens Customize… from the row menu with prefilled shared exercise data', async () => {
    mount();
    await openMenu();
    choose('Customize…');
    await waitFor(() => {
      expect(mockRouter.push).toHaveBeenCalledWith(expect.stringContaining('/exercise-edit?request='));
    });
    const href = mockRouter.push.mock.lastCall?.[0] as string;
    const token = new URLSearchParams(href.split('?')[1]).get('request');
    const request = readExerciseEditorRequest(token);
    expect(request?.title).toBe('Customize shared exercise');
    expect(request?.prefill).toEqual(expect.objectContaining({
      name: item.exercise.name,
      recordingMode: 'hold',
      loadInputMode: 'total_load',
      mappings: [{ muscleGroupId: 'chest', weight: 1, role: 'primary' }],
    }));
  });

  it('falls back to Customize shared exercise when a shared snapshot has unknown muscles', async () => {
    api.listGroupSharedLibrary.mockResolvedValue({
      ...payload,
      shared_exercises: [{
        ...item,
        exercise: {
          ...item.exercise,
          mappings: [{ muscle_group_id: 'unknown_muscle', weight: 1, role: 'primary' }],
        },
      }],
    });
    mount();
    fireEvent.press(await screen.findByTestId('group-shared-exercise-shared-ex-1-quick-add-btn'));
    await waitFor(() => {
      expect(mockRouter.push).toHaveBeenCalledWith(expect.stringContaining('/exercise-edit?request='));
    });
    const href = mockRouter.push.mock.lastCall?.[0] as string;
    const token = new URLSearchParams(href.split('?')[1]).get('request');
    const request = readExerciseEditorRequest(token);
    expect(request?.title).toBe('Customize shared exercise');
    expect(request?.prefill?.mappings).toEqual([]);
  });

  it('shows the shared tally and sends the shared vote directly from the menu', async () => {
    mount();
    await openMenu();
    const vote = { ...tally, keep_count: 4, my_vote: 'keep' as const };
    api.setGroupExerciseVote.mockResolvedValue({ contract_version: 4, group_id: 'group-1', vote });
    api.listGroupExerciseVotes.mockResolvedValue({ contract_version: 4, group_id: 'group-1', votes: [vote] });
    fireEvent.press(await screen.findByLabelText(`Upvote ${item.exercise.name}, 3 upvotes`));
    expect(await screen.findByLabelText(`Upvote ${item.exercise.name}, 4 upvotes`)).toHaveProp('accessibilityState',
      expect.objectContaining({ selected: true }));
    expect(api.setGroupExerciseVote).toHaveBeenCalledWith('group-1', item.id, 'keep', true);
  });

  it('offers adoption of a new share to managers and reviews name collisions', async () => {
    api.listGroupSharedLibrary.mockResolvedValue({ ...payload, shared_exercises: [
      { ...item, exercise: { ...item.exercise, group_exercise_id: null, group_exercise_name: null } },
    ] });
    api.adoptGroupSharedExercise.mockRejectedValue(new groupsApi.GroupApiError('DUPLICATE', 'a group exercise already uses this name'));
    mount('admin');
    await openMenu();
    choose('Adopt');
    expect(await screen.findByText('Name already in Group')).toBeTruthy();
    expect(api.adoptGroupSharedExercise).toHaveBeenCalledWith('group-1', item.id, undefined);
  });

  it('lets a manager inspect a deleted share without permitting new actions', async () => {
    api.listGroupSharedLibrary.mockResolvedValue({ ...payload, shared_exercises: [{ ...item, deleted_at_ms: Date.now() }] });
    mount('owner', true);
    await screen.findByTestId('group-shared-exercise-shared-ex-1-open');
    expect(screen.queryByTestId('group-shared-exercise-shared-ex-1-quick-add-btn')).toBeNull();
    await openMenu();
    expect(screen.getByText('Details')).toBeTruthy();
    expect(screen.queryByText('Adopt')).toBeNull();
    expect(screen.queryByText('Vote')).toBeNull();
    expect(screen.queryByText('Add to my exercises')).toBeNull();
    expect(screen.queryByText('Customize…')).toBeNull();
  });

  it('confirms deletion of an active shared item', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    mount('owner');
    await openMenu();
    choose('Delete');
    expect(alert).toHaveBeenCalledWith('Delete shared exercise?', item.exercise.name, expect.any(Array));
    expect(api.deleteGroupSharedExercise).not.toHaveBeenCalled();
    alert.mockRestore();
  });

  it('does not restore a deleted share when a pre-delete library read finishes later', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    mount('owner');
    await openMenu();
    let resolveOldRead: (value: typeof payload) => void = () => {};
    api.listGroupSharedLibrary.mockImplementationOnce(() => new Promise(resolve => { resolveOldRead = resolve; }));
    const refresh = options.registerRefresh.mock.lastCall?.[0];
    act(() => { void refresh?.(); });
    expect(api.listGroupSharedLibrary).toHaveBeenCalledTimes(2);
    api.listGroupSharedLibrary.mockResolvedValue({ ...payload, shared_exercises: [] });
    api.deleteGroupSharedExercise.mockResolvedValue({
      contract_version: 4, group_id: 'group-1', shared_exercise_id: item.id, deleted: true,
    });
    choose('Delete');
    const buttons = alert.mock.lastCall?.[2];
    await act(async () => { buttons?.find(button => button.text === 'Delete')?.onPress?.(); });
    expect(await screen.findByText('No shared exercises yet')).toBeTruthy();
    await act(async () => { resolveOldRead(payload); });
    expect(screen.queryByTestId('group-shared-exercise-shared-ex-1-open')).toBeNull();
    alert.mockRestore();
  });

  it('opens the personal share picker', async () => {
    mount('member', false, true);
    expect(await screen.findByTestId('group-share-exercise-sheet')).toBeTruthy();
    expect(await screen.findByLabelText('Filter personal exercises')).toBeTruthy();
  });
});
