/* eslint-disable import/first */

/**
 * The group page's Time zone row ([[groups.cow-calendar]]): every member reads
 * the calendar's zone; an owner or admin picks one from a searchable sheet,
 * written against the revision read (online only). "Not set" appears only after
 * a successful read says so.
 */

import * as mockReact from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';

import { createInMemoryDatabase, type InMemoryDatabaseFixture } from './helpers/in-memory-db';

let mockFixture: InMemoryDatabaseFixture;
jest.mock('@/src/data/bootstrap', () => ({ bootstrapLocalDataLayer: () => Promise.resolve(mockFixture.database) }));

type MockNetInfoListener = (state: { isConnected: boolean | null }) => void;
const mockNetInfoListeners = new Set<MockNetInfoListener>();
jest.mock('@react-native-community/netinfo', () => ({
  __esModule: true,
  default: { addEventListener: (listener: MockNetInfoListener) => { mockNetInfoListeners.add(listener); return () => { mockNetInfoListeners.delete(listener); }; } },
}));

jest.mock('expo-router', () => ({
  useRouter: () => ({ push: jest.fn(), replace: jest.fn(), back: jest.fn(), dismissTo: jest.fn() }),
  useLocalSearchParams: () => ({ groupId: 'group-a' }),
  useFocusEffect: (callback: () => void | (() => void)) => { mockReact.useEffect(() => callback(), [callback]); },
  Stack: { Screen: () => null },
}));
jest.mock('@/src/auth', () => ({ useAuth: () => ({ isConfigured: true, user: { id: 'user-me' } }) }));
jest.mock('@/src/groups/api', () => ({
  ...jest.requireActual('@/src/groups/api'),
  getGroup: jest.fn(), getPredictionSetting: jest.fn(), getCoWCalendar: jest.fn(), setCoWCalendar: jest.fn(),
}));

// Compiled as the app ships it: the row reads the device zone in render.
jest.mock('@/components/groups/group-time-zone-row', () =>
  jest.requireActual('./helpers/react-compiler').requireWithReactCompiler('components/groups/group-time-zone-row.tsx'));

import * as groupsApi from '@/src/groups/api';
import { GROUP_OFFLINE_ACTION_MESSAGE, GroupApiError, type GroupGetResult, type GroupRole } from '@/src/groups';
import { IANA_TIME_ZONES, timeZoneChoices } from '@/src/groups/time-zones';
import GroupScreenRoute from '../app/group/[groupId]/index';

const api = groupsApi as jest.Mocked<typeof groupsApi>;
const GROUP = 'group-a';
const detail = (role: GroupRole): GroupGetResult => ({
  group: { group_id: GROUP, name: 'Garage Gym', description: null, member_count: 2, my_role: role, bodyweight_calculations_enabled: false },
  members: [{ user_id: 'user-me', username: 'me', role }],
});
const calendar = (time_zone: string | null, revision = 1) => ({ time_zone, revision, next_week_start: time_zone ? '2026-11-30' : null });
const emitNetInfo = (isConnected: boolean) => act(() => { for (const listener of mockNetInfoListeners) listener({ isConnected }); });
const option = (zone: string) => screen.getByTestId(`group-time-zone-option-${zone}`);

beforeEach(() => {
  mockFixture = createInMemoryDatabase();
  mockNetInfoListeners.clear();
  for (const fn of [api.getGroup, api.getPredictionSetting, api.getCoWCalendar, api.setCoWCalendar]) fn.mockReset();
  api.getGroup.mockResolvedValue(detail('owner'));
  api.getPredictionSetting.mockResolvedValue({ group_id: GROUP, enabled: false });
  api.getCoWCalendar.mockResolvedValue(calendar('Europe/London'));
});
afterEach(() => mockFixture.close());

// The list renders lazily, so a test narrows it to the zone it picks.
const openPicker = async (search = '') => {
  fireEvent.press(await screen.findByTestId('group-settings-time-zone'));
  const list = await screen.findByTestId('group-time-zone-list');
  if (search) fireEvent.changeText(screen.getByTestId('group-time-zone-search'), search);
  return list;
};

describe('the zone list', () => {
  it('starts with UTC and holds only names the server shape accepts', () => {
    expect(IANA_TIME_ZONES[0]).toBe('UTC');
    for (const zone of IANA_TIME_ZONES.slice(1)) expect(zone).toMatch(/^[A-Za-z_]+(\/[A-Za-z0-9_+.-]+)+$/);
    expect(new Set(IANA_TIME_ZONES).size).toBe(IANA_TIME_ZONES.length);
  });

  it('offers the current IANA names a device reports, beside the older ICU ones', () => {
    for (const zone of ['Asia/Kolkata', 'Europe/Kyiv', 'Asia/Kathmandu', 'Asia/Ho_Chi_Minh', 'America/Nuuk', 'Asia/Calcutta']) {
      expect(IANA_TIME_ZONES).toContain(zone);
    }
    expect(timeZoneChoices('', 'Asia/Kolkata')[0]).toBe('Asia/Kolkata');
  });

  it('puts the device zone first, and matches a search with spaces as underscores, ignoring case', () => {
    expect(timeZoneChoices('', 'Pacific/Auckland')[0]).toBe('Pacific/Auckland');
    expect(timeZoneChoices('', 'Pacific/Auckland').filter((zone) => zone === 'Pacific/Auckland')).toHaveLength(1);
    expect(timeZoneChoices('', 'Not/AZone')[0]).toBe('UTC');
    expect(timeZoneChoices('  new york ', null)).toEqual(['America/New_York']);
    expect(timeZoneChoices('LONDON', 'Pacific/Auckland')).toEqual(['Europe/London']);
    expect(timeZoneChoices('zzzz', null)).toEqual([]);
  });
});

describe('Group page: the Time zone row', () => {
  it('shows a member the zone, read only', async () => {
    api.getGroup.mockResolvedValue(detail('member'));
    render(<GroupScreenRoute />);
    expect(await screen.findByTestId('group-settings-time-zone')).toHaveTextContent(/Europe\/London/);
    fireEvent.press(screen.getByTestId('group-settings-time-zone'));
    expect(screen.queryByTestId('group-time-zone-list')).toBeNull();
  });

  it('says Not set only after a successful read confirms it', async () => {
    let finish!: (value: ReturnType<typeof calendar>) => void;
    api.getCoWCalendar.mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
    render(<GroupScreenRoute />);
    expect(await screen.findByTestId('group-settings-time-zone-status')).toHaveTextContent(/Loading/);
    expect(screen.queryByText('Not set')).toBeNull();
    api.getCoWCalendar.mockResolvedValue(calendar(null));
    await act(async () => finish(calendar(null)));
    expect(await screen.findByTestId('group-settings-time-zone')).toHaveTextContent(/Not set/);
  });

  it('offers Retry after a failed read, and says Offline when it never loaded', async () => {
    api.getCoWCalendar.mockRejectedValueOnce(new GroupApiError('INTERNAL', 'failed'));
    render(<GroupScreenRoute />);
    fireEvent.press(await screen.findByTestId('group-settings-time-zone-status-retry'));
    expect(await screen.findByTestId('group-settings-time-zone')).toHaveTextContent(/Europe\/London/);
  });

  it('says Offline rather than Not set when the calendar never loaded', async () => {
    api.getCoWCalendar.mockRejectedValue(new GroupApiError('NETWORK', 'down'));
    render(<GroupScreenRoute />);
    await waitFor(() => expect(screen.getByTestId('group-settings-time-zone-status')).toHaveTextContent(/Offline/));
    expect(screen.queryByText('Not set')).toBeNull();
  });

  it.each<GroupRole>(['owner', 'admin'])('%s: picks a zone from the search, writes it against the read revision and closes', async (role) => {
    api.getGroup.mockResolvedValue(detail(role));
    api.getCoWCalendar.mockResolvedValue(calendar('Europe/London', 7));
    render(<GroupScreenRoute />);
    await openPicker();
    expect(option('Europe/London')).toHaveProp('accessibilityState', expect.objectContaining({ checked: true }));
    fireEvent.changeText(screen.getByTestId('group-time-zone-search'), 'auckland');
    api.setCoWCalendar.mockResolvedValue(calendar('Pacific/Auckland', 8));
    api.getCoWCalendar.mockResolvedValue(calendar('Pacific/Auckland', 8));
    await act(async () => fireEvent.press(option('Pacific/Auckland')));
    expect(api.setCoWCalendar).toHaveBeenCalledWith(GROUP, 7, 'Pacific/Auckland');
    await waitFor(() => expect(screen.getByTestId('group-settings-time-zone')).toHaveTextContent(/Pacific\/Auckland/));
    expect(screen.queryByTestId('group-time-zone-list')).toBeNull();
  });

  it('closes without a write when the current zone is picked', async () => {
    render(<GroupScreenRoute />);
    await openPicker('london');
    await act(async () => fireEvent.press(option('Europe/London')));
    expect(api.setCoWCalendar).not.toHaveBeenCalled();
    expect(screen.queryByTestId('group-time-zone-list')).toBeNull();
  });

  it('keeps the sheet open on a conflict, re-reads the revision and saves the next pick against it', async () => {
    render(<GroupScreenRoute />);
    await openPicker('auckland');
    api.setCoWCalendar.mockRejectedValueOnce(new GroupApiError('CONFLICT', 'changed'));
    api.getCoWCalendar.mockResolvedValue(calendar('Europe/Paris', 2));
    await act(async () => fireEvent.press(option('Pacific/Auckland')));
    expect(screen.getByTestId('group-time-zone-error')).toHaveTextContent(/changed while you were choosing/);
    await waitFor(() => expect(screen.getByTestId('group-settings-time-zone')).toHaveTextContent(/Europe\/Paris/));
    api.setCoWCalendar.mockResolvedValue(calendar('Pacific/Auckland', 3));
    await act(async () => fireEvent.press(option('Pacific/Auckland')));
    expect(api.setCoWCalendar).toHaveBeenLastCalledWith(GROUP, 2, 'Pacific/Auckland');
  });

  it('refuses offline: no write, the sheet says why', async () => {
    render(<GroupScreenRoute />);
    await openPicker('auckland');
    emitNetInfo(false);
    await act(async () => fireEvent.press(option('Pacific/Auckland')));
    expect(api.setCoWCalendar).not.toHaveBeenCalled();
    expect(screen.getByTestId('group-time-zone-error')).toHaveTextContent(GROUP_OFFLINE_ACTION_MESSAGE);
  });

  it.each(['FORBIDDEN', 'NOT_FOUND'] as const)('closes and re-reads the group after %s, without another write', async (code) => {
    render(<GroupScreenRoute />);
    await openPicker('auckland');
    const reads = api.getGroup.mock.calls.length;
    api.setCoWCalendar.mockRejectedValueOnce(new GroupApiError(code, 'access changed'));
    await act(async () => fireEvent.press(option('Pacific/Auckland')));
    expect(screen.queryByTestId('group-time-zone-list')).toBeNull();
    await waitFor(() => expect(api.getGroup.mock.calls.length).toBeGreaterThan(reads));
    expect(api.setCoWCalendar).toHaveBeenCalledTimes(1);
  });
});
