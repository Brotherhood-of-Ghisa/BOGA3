/* eslint-disable import/first */

/**
 * The Shared library page (`/group/[groupId]/shared`), opened from the group
 * page: it hands the group's name and my role to the shared list, and replaces
 * everything with "no longer a member" when the group read says so. The list
 * itself is `group-shared-exercises.test.tsx`'s.
 */

import * as mockReact from 'react';
import { act, render, screen } from '@testing-library/react-native';

import { createInMemoryDatabase, type InMemoryDatabaseFixture } from './helpers/in-memory-db';

let mockFixture: InMemoryDatabaseFixture;
jest.mock('@/src/data/bootstrap', () => ({ bootstrapLocalDataLayer: () => Promise.resolve(mockFixture.database) }));
jest.mock('@react-native-community/netinfo', () => ({ __esModule: true, default: { addEventListener: () => () => undefined } }));
jest.mock('expo-router', () => ({
  useRouter: () => ({ push: jest.fn(), replace: jest.fn(), back: jest.fn() }),
  useLocalSearchParams: () => ({ groupId: 'group-a' }),
  useFocusEffect: (callback: () => void | (() => void)) => { mockReact.useEffect(() => callback(), [callback]); },
  Stack: { Screen: () => null },
}));
jest.mock('@/src/auth', () => ({ useAuth: () => ({ isConfigured: true, user: { id: 'user-me' } }) }));
jest.mock('@/src/groups/api', () => ({ ...jest.requireActual('@/src/groups/api'), getGroup: jest.fn() }));
const mockListRefresh = jest.fn(async () => undefined);
jest.mock('@/components/groups/group-shared-exercises-list', () => ({
  GroupSharedExercisesList: (props: { groupName: string; myRole: string; userId: string; onRegisterRefresh?: (refresh: () => Promise<void>) => void }) => {
    mockReact.useEffect(() => { props.onRegisterRefresh?.(mockListRefresh); }, [props]);
    return mockReact.createElement(jest.requireActual('react-native').Text, { testID: 'shared-list' }, `${props.groupName}|${props.myRole}|${props.userId}`);
  },
}));

import * as groupsApi from '@/src/groups/api';
import { GroupApiError } from '@/src/groups';
import GroupSharedLibraryRoute from '../app/group/[groupId]/shared';

const api = groupsApi as jest.Mocked<typeof groupsApi>;

beforeEach(() => {
  mockFixture = createInMemoryDatabase();
  api.getGroup.mockReset();
});
afterEach(() => mockFixture.close());

it('shows the shared list for the group, with my role', async () => {
  api.getGroup.mockResolvedValue({
    group: { group_id: 'group-a', name: 'Garage Gym', description: null, member_count: 2, my_role: 'admin', bodyweight_calculations_enabled: false },
    members: [],
  });
  render(<GroupSharedLibraryRoute />);
  expect(await screen.findByTestId('shared-list')).toHaveTextContent('Garage Gym|admin|user-me');
});

it('reloads the group and the shared list on pull-to-refresh', async () => {
  api.getGroup.mockResolvedValue({
    group: { group_id: 'group-a', name: 'Garage Gym', description: null, member_count: 2, my_role: 'member', bodyweight_calculations_enabled: false },
    members: [],
  });
  render(<GroupSharedLibraryRoute />);
  await screen.findByTestId('shared-list');
  const reads = api.getGroup.mock.calls.length;
  mockListRefresh.mockClear();
  const { refreshControl } = screen.getByTestId('group-shared-screen').props;
  await act(async () => { refreshControl.props.onRefresh(); });
  expect(mockListRefresh).toHaveBeenCalledTimes(1);
  expect(api.getGroup.mock.calls.length).toBeGreaterThan(reads);
});

it('replaces the page when the group says I am no longer a member', async () => {
  api.getGroup.mockRejectedValue(new GroupApiError('NOT_FOUND', 'group not found'));
  render(<GroupSharedLibraryRoute />);
  expect(await screen.findByTestId('group-shared-lost-access')).toBeTruthy();
  expect(screen.queryByTestId('shared-list')).toBeNull();
});
