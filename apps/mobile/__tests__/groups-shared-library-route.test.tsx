/* eslint-disable import/first */

/**
 * The Shared library page (`/group/[groupId]/shared`), opened from the group
 * page: it hands the group's name and my role to the shared list, and replaces
 * everything with "no longer a member" when the group read says so. The list
 * itself is `group-shared-exercises.test.tsx`'s.
 */

import * as mockReact from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';

import { createInMemoryDatabase, type InMemoryDatabaseFixture } from './helpers/in-memory-db';

let mockFixture: InMemoryDatabaseFixture;
jest.mock('@/src/data/bootstrap', () => ({ bootstrapLocalDataLayer: () => Promise.resolve(mockFixture.database) }));
jest.mock('@/src/sync/write-nudge', () => ({ notifyLocalWrite: jest.fn() }));
jest.mock('@react-native-community/netinfo', () => ({ __esModule: true, default: { addEventListener: () => () => undefined } }));
const mockRouter = { push: jest.fn(), replace: jest.fn(), back: jest.fn() };
jest.mock('expo-router', () => ({
  useRouter: () => mockRouter,
  useLocalSearchParams: () => ({ groupId: 'group-a', exerciseId: 'share-1' }),
  useFocusEffect: (callback: () => void | (() => void)) => { mockReact.useEffect(() => callback(), [callback]); },
  Stack: { Screen: () => null },
}));
jest.mock('@/src/auth', () => ({ useAuth: () => ({ isConfigured: true, user: { id: 'user-me' } }) }));
jest.mock('@/src/groups/api', () => ({ ...jest.requireActual('@/src/groups/api'), getGroup: jest.fn(), listGroupSharedLibrary: jest.fn() }));
const mockListRefresh = jest.fn(async () => undefined);
jest.mock('@/components/groups/group-shared-exercises-list', () => ({
  GroupSharedExercisesList: (props: { summary: { name: string; my_role: string }; userId: string; options: { registerRefresh: (refresh: () => Promise<void>) => void } }) => {
    mockReact.useEffect(() => { props.options.registerRefresh(mockListRefresh); }, [props]);
    return mockReact.createElement(jest.requireActual('react-native').Text, { testID: 'shared-list' }, `${props.summary.name}|${props.summary.my_role}|${props.userId}`);
  },
}));

import * as groupsApi from '@/src/groups/api';
import type { LocalDatabase } from '@/src/data/bootstrap';
import { listExerciseCatalogExercises } from '@/src/data/exercise-catalog';
import { seedSystemExerciseCatalog } from '@/src/data/exercise-catalog-seeds';
import { __resetExerciseCatalogCacheForTests } from '@/src/exercise-catalog/cache';
import { readExerciseEditorRequest, resetExerciseEditorOpenGuard } from '@/components/exercise-catalog/exercise-editor-request';
import { GroupApiError, groupCacheKeys, readGroupCache, writeGroupCache } from '@/src/groups';
import SharedExerciseDetailsRoute from '../app/group/[groupId]/shared/[exerciseId]';
import type { GroupSharedLibraryWire } from '@/src/groups/competition-wire';
import { GroupExerciseLibrary } from '@/components/groups/group-exercise-library';

const api = groupsApi as jest.Mocked<typeof groupsApi>;

beforeEach(async () => {
  mockFixture = createInMemoryDatabase();
  await seedSystemExerciseCatalog(mockFixture.database as unknown as LocalDatabase);
  __resetExerciseCatalogCacheForTests();
  resetExerciseEditorOpenGuard();
  mockRouter.push.mockReset();
  api.getGroup.mockReset();
  api.listGroupSharedLibrary.mockReset();
});
afterEach(() => mockFixture.close());

it('shows the shared list for the group, with my role', async () => {
  api.getGroup.mockResolvedValue({
    group: { group_id: 'group-a', name: 'Garage Gym', description: null, member_count: 2, my_role: 'admin', bodyweight_calculations_enabled: false },
    members: [],
  });
  render(<GroupExerciseLibrary groupId="group-a" initialLibrary="shared" userId="user-me" />);
  expect(await screen.findByTestId('shared-list')).toHaveTextContent('Garage Gym|admin|user-me');
});

it('reloads the group and the shared list on pull-to-refresh', async () => {
  api.getGroup.mockResolvedValue({
    group: { group_id: 'group-a', name: 'Garage Gym', description: null, member_count: 2, my_role: 'member', bodyweight_calculations_enabled: false },
    members: [],
  });
  render(<GroupExerciseLibrary groupId="group-a" initialLibrary="shared" userId="user-me" />);
  await screen.findByTestId('shared-list');
  const reads = api.getGroup.mock.calls.length;
  mockListRefresh.mockClear();
  const { refreshControl } = screen.getByTestId('group-exercise-library').props;
  await act(async () => { refreshControl.props.onRefresh(); });
  expect(mockListRefresh).toHaveBeenCalledTimes(1);
  expect(api.getGroup.mock.calls.length).toBeGreaterThan(reads);
});

it('replaces the page when the group says I am no longer a member', async () => {
  api.getGroup.mockRejectedValue(new GroupApiError('NOT_FOUND', 'group not found'));
  render(<GroupExerciseLibrary groupId="group-a" initialLibrary="shared" userId="user-me" />);
  expect(await screen.findByTestId('group-library-lost-access')).toBeTruthy();
  expect(screen.queryByTestId('shared-list')).toBeNull();
});


it('shows permitted deleted details live and withholds another author’s deleted snapshot on reopen', async () => {
  const author = { user_id: 'user-other', username: 'Sam' };
  const share = {
    id: 'share-1', group_id: 'group-a', shared_by: author, recording_mode: 'hold', deleted_at_ms: 2000,
    exercise: { name: 'Paused pull-up', load_input_mode: 'total_load', bodyweight_contribution: 0, mappings: [],
      group_exercise_id: null, group_exercise_name: null, created_at_ms: 1000 },
  } as const;
  const payload: GroupSharedLibraryWire = { contract_version: 4, group_id: 'group-a',
    shared_exercises: [{ ...share, exercise: { ...share.exercise, mappings: [] } }] };
  const key = groupCacheKeys.sharedLibrary('group-a');
  writeGroupCache(mockFixture.database, { userId: 'user-me', cacheKey: key, fetchedAtMs: 3000, payload });
  expect(readGroupCache(mockFixture.database, key, 'user-me')?.payload).toEqual({ ...payload, shared_exercises: [] });
  api.listGroupSharedLibrary.mockResolvedValueOnce(payload);
  const view = render(<SharedExerciseDetailsRoute />);
  expect(await screen.findByText('Hold')).toBeTruthy();
  view.unmount();

  api.listGroupSharedLibrary.mockResolvedValue({ ...payload, shared_exercises: [] });
  render(<SharedExerciseDetailsRoute />);
  expect(await screen.findByTestId('group-shared-detail-unavailable')).toBeTruthy();
  expect(screen.queryByText('Hold')).toBeNull();
  expect(screen.queryByTestId('group-shared-detail-add-btn')).toBeNull();
});

it('lets a member add or customize an active shared exercise from its details page', async () => {
  const payload: GroupSharedLibraryWire = {
    contract_version: 4,
    group_id: 'group-a',
    shared_exercises: [{
      id: 'share-1',
      group_id: 'group-a',
      shared_by: { user_id: 'user-other', username: 'Sam' },
      recording_mode: 'hold',
      deleted_at_ms: null,
      exercise: {
        name: 'Paused pull-up',
        load_input_mode: 'total_load',
        bodyweight_contribution: 0,
        mappings: [{ muscle_group_id: 'chest', weight: 1, role: 'primary' }],
        group_exercise_id: null,
        group_exercise_name: null,
        created_at_ms: 1000,
      },
    }],
  };
  api.listGroupSharedLibrary.mockResolvedValue(payload);
  render(<SharedExerciseDetailsRoute />);

  fireEvent.press(await screen.findByTestId('group-shared-detail-customize-btn'));
  await waitFor(() => {
    expect(mockRouter.push).toHaveBeenCalledWith(expect.stringContaining('/exercise-edit?request='));
  });
  const href = mockRouter.push.mock.lastCall?.[0] as string;
  const token = new URLSearchParams(href.split('?')[1]).get('request');
  expect(readExerciseEditorRequest(token)?.prefill).toEqual(expect.objectContaining({
    name: 'Paused pull-up',
    recordingMode: 'hold',
    mappings: [{ muscleGroupId: 'chest', weight: 1, role: 'primary' }],
  }));

  fireEvent.press(screen.getByTestId('group-shared-detail-add-btn'));
  await screen.findByTestId('group-shared-detail-feedback');
  expect(await listExerciseCatalogExercises()).toEqual(expect.arrayContaining([
    expect.objectContaining({ name: 'Paused pull-up', recordingMode: 'hold' }),
  ]));
  await waitFor(() => {
    expect(screen.queryByTestId('group-shared-detail-add-btn')).toBeNull();
    expect(screen.queryByTestId('group-shared-detail-customize-btn')).toBeNull();
  });
  expect(screen.getByTestId('group-shared-detail-in-your-exercises')).toBeTruthy();
});
