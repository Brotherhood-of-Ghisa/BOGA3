/* eslint-disable import/first */

/**
 * Group write flows (groups contract): create with the username gate, join (incl. the deep-link code param),
 * invite / share / regenerate, the group page's in-place details and settings,
 * member actions per role, and leave.
 * Every write's offline attempt is refused with no RPC. The
 * RPCs and the profile API are mocked; the cache is the real `group_cache` on
 * the in-memory SQLite fixture.
 */

import * as mockReact from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { Alert, Share, StyleSheet, type AlertButton } from 'react-native';

import { competitionExercise } from './helpers/competition-fixtures';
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
      return () => {
        mockNetInfoListeners.delete(listener);
      };
    },
  },
}));

const mockRouter = { push: jest.fn(), replace: jest.fn(), back: jest.fn(), dismissTo: jest.fn() };
let mockParams: Record<string, string> = {};
jest.mock('expo-router', () => ({
  useRouter: () => mockRouter,
  useLocalSearchParams: () => mockParams,
  useFocusEffect: (callback: () => void | (() => void)) => {
    mockReact.useEffect(() => callback(), [callback]);
  },
  Stack: { Screen: () => null },
}));

const mockUseAuth = jest.fn();
jest.mock('@/src/auth', () => ({ useAuth: () => mockUseAuth() }));

jest.mock('@/src/auth/profile', () => ({ loadUserProfile: jest.fn(), saveUsername: jest.fn() }));

jest.mock('@/src/groups/api', () => {
  const streamRead = jest.fn();
  return {
  ...jest.requireActual('@/src/groups/api'),
  ...jest.requireActual('./helpers/cow-fixtures').coWReadMocks(),
  listMyGroups: jest.fn(),
  getGroup: jest.fn(),
  listCompetitionExercises: jest.fn(),
  getCompetitionStream: streamRead,
  createGroup: jest.fn(),
  updateGroup: jest.fn(),
  getGroupInviteCode: jest.fn(),
  regenerateGroupInviteCode: jest.fn(),
  previewGroupInvite: jest.fn(),
  joinGroup: jest.fn(),
  leaveGroup: jest.fn(),
  removeGroupMember: jest.fn(),
  setGroupMemberRole: jest.fn(),
  transferGroupOwnership: jest.fn(),
  getPredictionSetting: jest.fn(),
  setPredictionSetting: jest.fn(),
  };
});

import * as profileApi from '@/src/auth/profile';
import {
  GROUP_OFFLINE_ACTION_MESSAGE,
  GroupApiError,
  groupCacheKeys,
  readGroupCache,
  writeGroupCache,
  type GroupGetResult,
  type GroupRole,
  type GroupSummary,
} from '@/src/groups';
import * as groupsApi from '@/src/groups/api';
import { uiFonts, uiTypography } from '@/components/ui/tokens';

import GroupsTabRoute from '../app/(tabs)/groups';
import GroupScreenRoute from '../app/group/[groupId]/index';
import GroupMembersRoute from '../app/group/[groupId]/members';
import GroupInviteRoute from '../app/group/[groupId]/invite';
import JoinGroupRoute from '../app/group/join';
import MyGroupsRoute from '../app/group/mine';
import NewGroupRoute from '../app/group/new';

const api = groupsApi as jest.Mocked<typeof groupsApi>;
const profile = profileApi as jest.Mocked<typeof profileApi>;

const USER_ID = 'user-me';
const GROUP_ID = 'group-a';

const profileWith = (username: string | null) => ({
  profile: { id: USER_ID, username, createdAt: '', updatedAt: '' },
  wasProvisioned: false,
});

const summary = (my_role: GroupRole): GroupSummary => ({
  group_id: GROUP_ID,
  name: 'Garage Gym',
  description: 'Early crew',
  member_count: 4,
  my_role,
  bodyweight_calculations_enabled: false,
});

/** `group_get` from my view: me with `myRole`, plus one member of every other role. */
const detailFor = (myRole: GroupRole): GroupGetResult => {
  const others = [
    { user_id: 'u-owner', username: 'olga', role: 'owner' as const },
    { user_id: 'u-admin', username: 'bea', role: 'admin' as const },
    { user_id: 'u-member', username: 'alex', role: 'member' as const },
  ].filter((member) => member.role !== myRole || member.role === 'member');
  return { group: summary(myRole), members: [{ user_id: USER_ID, username: 'me', role: myRole }, ...others] };
};

const emitNetInfo = (isConnected: boolean) => {
  act(() => {
    for (const listener of mockNetInfoListeners) listener({ isConnected });
  });
};

const alertSpy = () => jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);

/** Presses the named button of the latest `Alert.alert`. */
const pressAlertButton = async (spy: jest.SpyInstance, text: string) => {
  const buttons = spy.mock.calls.at(-1)?.[2] as AlertButton[];
  await act(async () => {
    buttons.find((button) => button.text === text)?.onPress?.();
  });
};

beforeEach(() => {
  jest.clearAllMocks();
  jest.restoreAllMocks();
  fixture = createInMemoryDatabase();
  mockNetInfoListeners.clear();
  mockParams = {};
  mockUseAuth.mockReturnValue({ isConfigured: true, user: { id: USER_ID } });
  profile.loadUserProfile.mockResolvedValue(profileWith('me'));
  profile.saveUsername.mockResolvedValue(profileWith('alex').profile);
  api.listMyGroups.mockResolvedValue({ groups: [summary('owner')] });
  api.getCompetitionStream.mockResolvedValue({ contract_version: 4,items: [], next_cursor: null, has_more: false });
  api.getGroup.mockResolvedValue(detailFor('owner'));
  api.listCompetitionExercises.mockResolvedValue({ contract_version: 4,exercises: [] });
  api.getGroupInviteCode.mockResolvedValue({ code: 'ABCD2345' });
  api.getPredictionSetting.mockResolvedValue({ group_id: GROUP_ID, enabled: false });
});

afterEach(() => {
  fixture.close();
});

/** Drain the screen's reads inside act. Every RPC and cache read here resolves in
 * microtasks, so act's drain covers the whole My groups → stream list mount →
 * stream read chain, however long it takes. The file's first Groups mount loads
 * the list/header module graph (seconds on a cold transform cache), which a
 * findBy would race against its wall clock. A read that never settles leaves
 * the state missing and the next getBy fails loud. */
const settleReads = () => act(async () => {});

describe('Groups tab and My groups actions', () => {
  it('keeps Join / Create off the Groups screen and on My groups', async () => {
    render(<GroupsTabRoute />);
    await settleReads();
    expect(api.getCompetitionStream).toHaveBeenCalledTimes(1);
    // The screen opens At a glance; the Stream is the page to its left.
    fireEvent.press(screen.getByTestId('groups-tab-stream'));
    expect(screen.getByTestId('groups-stream-empty')).toBeTruthy();
    expect(screen.queryByTestId('groups-create-button')).toBeNull();
    expect(screen.queryByTestId('groups-join-button')).toBeNull();

    screen.unmount();
    render(<MyGroupsRoute />);
    fireEvent.press(await screen.findByTestId('group-mine-create-button'));
    expect(mockRouter.push).toHaveBeenLastCalledWith('/group/new');
    fireEvent.press(screen.getByTestId('group-mine-join-button'));
    expect(mockRouter.push).toHaveBeenLastCalledWith('/group/join');
  });

  it('puts Create / Join in the empty state instead of the header when there are no groups', async () => {
    api.listMyGroups.mockResolvedValue({ groups: [] });
    render(<GroupsTabRoute />);
    const empty = within(await screen.findByTestId('groups-empty-state'));
    fireEvent.press(empty.getByTestId('groups-empty-create-button'));
    expect(mockRouter.push).toHaveBeenLastCalledWith('/group/new');
    fireEvent.press(empty.getByTestId('groups-empty-join-button'));
    expect(mockRouter.push).toHaveBeenLastCalledWith('/group/join');

    screen.unmount();
    render(<MyGroupsRoute />);
    fireEvent.press(await screen.findByTestId('group-mine-empty-create-button'));
    expect(mockRouter.push).toHaveBeenLastCalledWith('/group/new');
  });
});

describe('Create group (flow 1)', () => {
  const fillAndSubmit = async (name: string, description = '') => {
    fireEvent.changeText(screen.getByTestId('group-form-name-input'), name);
    fireEvent.changeText(screen.getByTestId('group-form-description-input'), description);
    await act(async () => {
      fireEvent.press(screen.getByTestId('group-form-submit'));
    });
  };

  it('shows the username gate first when the username is blank, then creates and opens the group as owner', async () => {
    profile.loadUserProfile.mockResolvedValue(profileWith('  '));
    api.createGroup.mockResolvedValue({ group_id: 'g-new' });
    render(<NewGroupRoute />);

    await screen.findByTestId('group-username-gate');
    expect(screen.queryByTestId('group-form')).toBeNull();
    expect(screen.queryByText(/see you by your username/)).toBeNull();
    fireEvent.press(screen.getByTestId('group-username-save'));
    expect(screen.getByTestId('group-username-error').props.children).toBe('Enter a username.');
    expect(profile.saveUsername).not.toHaveBeenCalled();

    fireEvent.changeText(screen.getByTestId('group-username-input'), ' alex ');
    await act(async () => {
      fireEvent.press(screen.getByTestId('group-username-save'));
    });
    expect(profile.saveUsername).toHaveBeenCalledWith(USER_ID, 'alex');

    await screen.findByTestId('group-form');
    await fillAndSubmit('  Garage Gym ', '   ');
    expect(api.createGroup).toHaveBeenCalledWith({ name: 'Garage Gym', description: null });
    expect(mockRouter.replace).toHaveBeenCalledWith('/group/g-new');
  });

  it('validates name and description inline without calling the server', async () => {
    render(<NewGroupRoute />);
    await screen.findByTestId('group-form');
    await fillAndSubmit('   ');
    expect(screen.getByTestId('group-form-name-error').props.children).toBe('Enter a group name.');
    await fillAndSubmit('x'.repeat(51), 'y'.repeat(281));
    expect(screen.getByTestId('group-form-name-error').props.children).toBe('Use 50 characters or fewer.');
    expect(screen.getByTestId('group-form-description-error').props.children).toBe('Use 280 characters or fewer.');
    expect(api.createGroup).not.toHaveBeenCalled();
  });

  it('refuses offline with a clear error and creates nothing', async () => {
    render(<NewGroupRoute />);
    await screen.findByTestId('group-form');
    emitNetInfo(false);
    await fillAndSubmit('Garage Gym');
    expect(screen.getByTestId('group-form-error')).toHaveTextContent(GROUP_OFFLINE_ACTION_MESSAGE);
    expect(api.createGroup).not.toHaveBeenCalled();
    expect(mockRouter.replace).not.toHaveBeenCalled();
  });

  it('re-opens the gate on the server USERNAME_REQUIRED and keeps the draft', async () => {
    api.createGroup
      .mockRejectedValueOnce(new GroupApiError('USERNAME_REQUIRED', 'username required'))
      .mockResolvedValue({ group_id: 'g-new' });
    render(<NewGroupRoute />);
    await screen.findByTestId('group-form');
    await fillAndSubmit('Garage Gym');
    expect(await screen.findByTestId('group-username-gate-notice')).toHaveTextContent('Set a username before creating a group.');

    fireEvent.changeText(screen.getByTestId('group-username-input'), 'alex');
    await act(async () => {
      fireEvent.press(screen.getByTestId('group-username-save'));
    });
    expect(screen.getByTestId('group-form-name-input').props.value).toBe('Garage Gym');
  });

  it('shows a transport failure as a clear "nothing changed" error', async () => {
    api.createGroup.mockRejectedValue(new GroupApiError('NETWORK', 'Network request failed.'));
    render(<NewGroupRoute />);
    await screen.findByTestId('group-form');
    await fillAndSubmit('Garage Gym');
    expect(screen.getByTestId('group-form-error')).toHaveTextContent(/Nothing was changed/);
  });
});

describe('Join group (flow 3)', () => {
  const preview = { group_id: GROUP_ID, name: 'Garage Gym', member_count: 3, already_member: false };

  it('prefills the deep-link code param, previews it, and joins', async () => {
    mockParams = { code: 'ABCD2345' };
    api.previewGroupInvite.mockResolvedValue(preview);
    api.joinGroup.mockResolvedValue({ group_id: GROUP_ID, joined: true });
    render(<JoinGroupRoute />);

    expect(await screen.findByTestId('group-join-preview-name')).toHaveTextContent('Garage Gym');
    expect(screen.getByTestId('group-join-code-input').props.value).toBe('ABCD2345');
    expect(screen.getByTestId('group-join-preview-meta')).toHaveTextContent('3 members');
    // Words in the body face; only the count takes Plex Mono.
    expect(StyleSheet.flatten(screen.getByTestId('group-join-preview-meta').props.style).fontFamily).toBe(uiFonts.body.family);
    expect(within(screen.getByTestId('group-join-preview-meta')).getByText('3')).toHaveStyle({ fontFamily: uiFonts.figure.family });
    expect(api.previewGroupInvite).toHaveBeenCalledWith('ABCD2345');

    await act(async () => {
      fireEvent.press(screen.getByTestId('group-join-submit'));
    });
    expect(api.joinGroup).toHaveBeenCalledWith('ABCD2345');
    expect(mockRouter.replace).toHaveBeenCalledWith(`/group/${GROUP_ID}`);
  });

  it('shows "This invite code isn\'t valid" for an unknown or regenerated code', async () => {
    api.previewGroupInvite.mockRejectedValue(new GroupApiError('INVITE_INVALID', 'invite code not valid'));
    render(<JoinGroupRoute />);
    await screen.findByTestId('group-join-form');
    fireEvent.changeText(screen.getByTestId('group-join-code-input'), 'OLDC0DE1');
    await act(async () => {
      fireEvent.press(screen.getByTestId('group-join-preview-button'));
    });
    expect(screen.getByTestId('group-join-error')).toHaveTextContent("This invite code isn't valid.");
    expect(screen.queryByTestId('group-join-preview')).toBeNull();
  });

  it('opens the group without joining when already a member', async () => {
    mockParams = { code: 'ABCD2345' };
    api.previewGroupInvite.mockResolvedValue({ ...preview, already_member: true });
    render(<JoinGroupRoute />);
    expect(await screen.findByText("3 members · You're already a member")).toBeTruthy();
    fireEvent.press(screen.getByTestId('group-join-submit'));
    expect(mockRouter.replace).toHaveBeenCalledWith(`/group/${GROUP_ID}`);
    expect(api.joinGroup).not.toHaveBeenCalled();
  });

  it('runs the username gate before the code preview', async () => {
    mockParams = { code: 'ABCD2345' };
    profile.loadUserProfile.mockResolvedValue(profileWith(null));
    api.previewGroupInvite.mockResolvedValue(preview);
    render(<JoinGroupRoute />);
    await screen.findByTestId('group-username-gate');
    expect(api.previewGroupInvite).not.toHaveBeenCalled();
    fireEvent.changeText(screen.getByTestId('group-username-input'), 'alex');
    await act(async () => {
      fireEvent.press(screen.getByTestId('group-username-save'));
    });
    expect(await screen.findByTestId('group-join-preview')).toBeTruthy();
  });

  it('refuses to join offline and changes nothing', async () => {
    mockParams = { code: 'ABCD2345' };
    api.previewGroupInvite.mockResolvedValue(preview);
    render(<JoinGroupRoute />);
    await screen.findByTestId('group-join-preview');
    emitNetInfo(false);
    await act(async () => {
      fireEvent.press(screen.getByTestId('group-join-submit'));
    });
    expect(screen.getByTestId('group-join-error')).toHaveTextContent(GROUP_OFFLINE_ACTION_MESSAGE);
    expect(api.joinGroup).not.toHaveBeenCalled();
    expect(mockRouter.replace).not.toHaveBeenCalled();
  });

  it('drops the preview when the code is regenerated between preview and join', async () => {
    mockParams = { code: 'ABCD2345' };
    api.previewGroupInvite.mockResolvedValue(preview);
    api.joinGroup.mockRejectedValue(new GroupApiError('INVITE_INVALID', 'invite code not valid'));
    render(<JoinGroupRoute />);
    await screen.findByTestId('group-join-preview');
    await act(async () => {
      fireEvent.press(screen.getByTestId('group-join-submit'));
    });
    expect(screen.getByTestId('group-join-error')).toHaveTextContent("This invite code isn't valid.");
    expect(screen.queryByTestId('group-join-preview')).toBeNull();
  });
});

describe('Invite (flow 2)', () => {
  beforeEach(() => {
    mockParams = { groupId: GROUP_ID };
  });

  it('shows the code and shares it with the boga3:// link', async () => {
    const share = jest.spyOn(Share, 'share').mockResolvedValue({ action: 'sharedAction', activityType: undefined });
    render(<GroupInviteRoute />);
    expect(await screen.findByTestId('group-invite-code')).toHaveTextContent('ABCD2345');
    // The code is a headline figure, untracked like every other.
    const codeStyle = StyleSheet.flatten(screen.getByTestId('group-invite-code').props.style);
    expect(codeStyle).toMatchObject({ fontFamily: uiFonts.figure.family, fontWeight: '700', fontSize: uiTypography.size.xxl });
    expect(codeStyle.letterSpacing).toBeUndefined();
    expect(screen.getByTestId('group-invite-link')).toHaveTextContent('boga3://group/join?code=ABCD2345');
    await waitFor(() => expect(screen.getByText('Invite friends to Garage Gym')).toBeTruthy());
    expect(screen.queryByText(/Anyone with this code can join/)).toBeNull();
    await act(async () => {
      fireEvent.press(screen.getByTestId('group-invite-share'));
    });
    expect(share).toHaveBeenCalledWith({
      message: 'Join my group "Garage Gym" on BOGA.\nInvite code: ABCD2345\nboga3://group/join?code=ABCD2345',
    });
  });

  it('regenerates only after confirmation, and shows the new code', async () => {
    const alert = alertSpy();
    api.regenerateGroupInviteCode.mockResolvedValue({ code: 'NEWC0DE9' });
    render(<GroupInviteRoute />);
    await screen.findByTestId('group-invite-code');

    fireEvent.press(screen.getByTestId('group-invite-regenerate'));
    expect(alert.mock.calls[0][1]).toMatch(/The old code stops working/);
    await pressAlertButton(alert, 'Cancel');
    expect(api.regenerateGroupInviteCode).not.toHaveBeenCalled();

    fireEvent.press(screen.getByTestId('group-invite-regenerate'));
    await pressAlertButton(alert, 'Regenerate');
    expect(api.regenerateGroupInviteCode).toHaveBeenCalledWith(GROUP_ID);
    expect(screen.getByTestId('group-invite-code')).toHaveTextContent('NEWC0DE9');
    expect(screen.getByTestId('group-invite-feedback')).toHaveTextContent('New code ready. The old code no longer works.');
  });

  it('refuses to regenerate offline and keeps the old code', async () => {
    const alert = alertSpy();
    render(<GroupInviteRoute />);
    await screen.findByTestId('group-invite-code');
    emitNetInfo(false);
    fireEvent.press(screen.getByTestId('group-invite-regenerate'));
    await pressAlertButton(alert, 'Regenerate');
    expect(api.regenerateGroupInviteCode).not.toHaveBeenCalled();
    expect(screen.getByTestId('group-invite-code')).toHaveTextContent('ABCD2345');
    expect(screen.getByTestId('group-invite-feedback')).toHaveTextContent(GROUP_OFFLINE_ACTION_MESSAGE);
  });

  it('never shows the code to a member', async () => {
    writeGroupCache(fixture.database, {
      cacheKey: groupCacheKeys.group(GROUP_ID),
      userId: USER_ID,
      payload: detailFor('member'),
      fetchedAtMs: 0,
    });
    api.getGroup.mockResolvedValue(detailFor('member'));
    render(<GroupInviteRoute />);
    expect(await screen.findByTestId('group-invite-forbidden')).toBeTruthy();
    expect(screen.queryByTestId('group-invite-code')).toBeNull();
  });

  it('shows the forbidden state when the server refuses the code', async () => {
    api.getGroupInviteCode.mockRejectedValue(new GroupApiError('FORBIDDEN', 'forbidden'));
    render(<GroupInviteRoute />);
    expect(await screen.findByTestId('group-invite-forbidden')).toBeTruthy();
  });
});

describe('Group page: details edited in place (flow 5)', () => {
  beforeEach(() => {
    mockParams = { groupId: GROUP_ID };
  });

  const renderAs = async (role: GroupRole) => {
    api.getGroup.mockResolvedValue(detailFor(role));
    render(<GroupScreenRoute />);
    return screen.findByTestId('group-details-name-input');
  };

  it.each<GroupRole>(['owner', 'admin'])('%s: leaving a changed field saves it with the saved switch, and re-reads the group', async (role) => {
    api.updateGroup.mockResolvedValue({ group: summary(role) });
    const name = await renderAs(role);
    expect(name.props.value).toBe('Garage Gym');
    expect(screen.getByTestId('group-details-description-input').props.value).toBe('Early crew');
    const reads = api.getGroup.mock.calls.length;
    fireEvent.changeText(name, '  Garage Gym 2 ');
    await act(async () => fireEvent(name, 'blur'));
    expect(api.updateGroup).toHaveBeenCalledWith(GROUP_ID, { name: 'Garage Gym 2', description: 'Early crew', bodyweightCalculationsEnabled: false });
    await waitFor(() => expect(api.getGroup.mock.calls.length).toBeGreaterThan(reads));
    expect(mockRouter.back).not.toHaveBeenCalled();
  });

  it('shows no character counts, and a too-long name or description errs as it is typed', async () => {
    const name = await renderAs('owner');
    expect(screen.queryByText(/Up to 50 characters/)).toBeNull();
    expect(screen.queryByText(/\/280/)).toBeNull();
    fireEvent.changeText(name, 'x'.repeat(51));
    expect(screen.getByTestId('group-details-name-error')).toHaveTextContent('Use 50 characters or fewer.');
    fireEvent.changeText(screen.getByTestId('group-details-description-input'), 'y'.repeat(281));
    expect(screen.getByTestId('group-details-description-error')).toHaveTextContent('Use 280 characters or fewer.');
    fireEvent.changeText(name, '');
    expect(screen.queryByTestId('group-details-name-error')).toBeNull();
  });

  it('writes nothing when a field is left unchanged or invalid', async () => {
    const name = await renderAs('owner');
    await act(async () => fireEvent(name, 'blur'));
    fireEvent.changeText(name, '   ');
    await act(async () => fireEvent(name, 'blur'));
    expect(screen.getByTestId('group-details-name-error')).toHaveTextContent('Enter a group name.');
    expect(api.updateGroup).not.toHaveBeenCalled();
  });

  it('clears the description when it is emptied', async () => {
    api.updateGroup.mockResolvedValue({ group: summary('owner') });
    await renderAs('owner');
    const description = screen.getByTestId('group-details-description-input');
    fireEvent.changeText(description, ' ');
    await act(async () => fireEvent(description, 'blur'));
    expect(api.updateGroup).toHaveBeenCalledWith(GROUP_ID, expect.objectContaining({ name: 'Garage Gym', description: null }));
  });

  it('refuses offline, keeps the typed text and changes nothing', async () => {
    const name = await renderAs('owner');
    emitNetInfo(false);
    fireEvent.changeText(name, 'Typed while offline');
    await act(async () => fireEvent(name, 'blur'));
    expect(screen.getByTestId('group-details-error')).toHaveTextContent(GROUP_OFFLINE_ACTION_MESSAGE);
    expect(api.updateGroup).not.toHaveBeenCalled();
    expect(screen.getByTestId('group-details-name-input')).toHaveProp('value', 'Typed while offline');
  });

  it('shows a refused write under the fields and keeps the text', async () => {
    api.updateGroup.mockRejectedValue(new GroupApiError('FORBIDDEN', 'forbidden'));
    const name = await renderAs('admin');
    fireEvent.changeText(name, 'Renamed');
    await act(async () => fireEvent(name, 'blur'));
    expect(screen.getByTestId('group-details-error')).toHaveTextContent(/not allowed to do that any more/);
    expect(screen.getByTestId('group-details-name-input')).toHaveProp('value', 'Renamed');
  });

  it('member: reads name and description as text, and gets no owner/admin settings', async () => {
    api.getGroup.mockResolvedValue(detailFor('member'));
    render(<GroupScreenRoute />);
    expect(await screen.findByTestId('group-details-name')).toHaveTextContent(/Garage Gym/);
    expect(screen.getByTestId('group-details-description')).toHaveTextContent(/Early crew/);
    expect(screen.queryByTestId('group-details-name-input')).toBeNull();
    expect(screen.queryByTestId('group-settings-bodyweight')).toBeNull();
    expect(screen.queryByTestId('group-settings-predictions')).toBeNull();
    expect(screen.queryByTestId('group-settings-predictions-status')).toBeNull();
  });

  it('follows a newer read until a field is typed in, and never writes the older copy back', async () => {
    writeGroupCache(fixture.database, { cacheKey: groupCacheKeys.group(GROUP_ID), userId: USER_ID, fetchedAtMs: 0, payload: detailFor('owner') });
    let finish!: (value: GroupGetResult) => void;
    api.getGroup.mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
    api.updateGroup.mockResolvedValue({ group: { ...summary('owner'), name: 'Renamed by Bea', description: 'Early crew, 6am' } });
    render(<GroupScreenRoute />);
    const name = await screen.findByTestId('group-details-name-input');
    expect(name).toHaveProp('value', 'Garage Gym');
    const renamed = detailFor('owner');
    renamed.group = { ...renamed.group, name: 'Renamed by Bea' };
    api.getGroup.mockResolvedValue(renamed);
    await act(async () => finish(renamed));
    await waitFor(() => expect(screen.getByTestId('group-details-name-input')).toHaveProp('value', 'Renamed by Bea'));
    await act(async () => fireEvent(screen.getByTestId('group-details-name-input'), 'blur'));
    expect(api.updateGroup).not.toHaveBeenCalled();
    const description = screen.getByTestId('group-details-description-input');
    fireEvent.changeText(description, 'Early crew, 6am');
    await act(async () => fireEvent(description, 'blur'));
    expect(api.updateGroup).toHaveBeenCalledWith(GROUP_ID, { name: 'Renamed by Bea', description: 'Early crew, 6am', bodyweightCalculationsEnabled: false });
  });

  it('runs a field save and the switch one after the other, each onto the newest group', async () => {
    let releaseFirst!: () => void;
    api.updateGroup
      .mockImplementationOnce((_id, input) => new Promise((resolve) => {
        releaseFirst = () => resolve({ group: { ...summary('owner'), name: input.name, description: input.description, bodyweight_calculations_enabled: input.bodyweightCalculationsEnabled } });
      }))
      .mockImplementation(async (_id, input) => ({ group: { ...summary('owner'), name: input.name, description: input.description, bodyweight_calculations_enabled: input.bodyweightCalculationsEnabled } }));
    const name = await renderAs('owner');
    await act(async () => fireEvent.press(screen.getByTestId('group-settings-bodyweight')));
    fireEvent.changeText(name, 'Garage Gym 2');
    await act(async () => { fireEvent(name, 'blur'); });
    expect(api.updateGroup).toHaveBeenCalledTimes(1);
    await act(async () => releaseFirst());
    await waitFor(() => expect(api.updateGroup).toHaveBeenCalledTimes(2));
    expect(api.updateGroup).toHaveBeenNthCalledWith(1, GROUP_ID, { name: 'Garage Gym', description: 'Early crew', bodyweightCalculationsEnabled: true });
    expect(api.updateGroup).toHaveBeenNthCalledWith(2, GROUP_ID, { name: 'Garage Gym 2', description: 'Early crew', bodyweightCalculationsEnabled: true });
  });

  it('saves a typed change when the page closes before the field is left', async () => {
    api.updateGroup.mockResolvedValue({ group: summary('owner') });
    const name = await renderAs('owner');
    fireEvent.changeText(name, 'Typed then Back');
    screen.unmount();
    await act(async () => {});
    expect(api.updateGroup).toHaveBeenCalledWith(GROUP_ID, { name: 'Typed then Back', description: 'Early crew', bodyweightCalculationsEnabled: false });
  });

  it('writes nothing on closing when the typed text is invalid', async () => {
    const name = await renderAs('owner');
    fireEvent.changeText(name, '  ');
    screen.unmount();
    await act(async () => {});
    expect(api.updateGroup).not.toHaveBeenCalled();
  });
});

describe('Group page: Bodyweight calculations', () => {
  beforeEach(() => {
    mockParams = { groupId: GROUP_ID };
  });

  it('writes the switch in one press with the saved details, without waiting for the exercises', async () => {
    api.listCompetitionExercises.mockReturnValue(new Promise(() => {}));
    api.updateGroup.mockResolvedValue({ group: { ...summary('owner'), bodyweight_calculations_enabled: true } });
    render(<GroupScreenRoute />);
    const toggle = await screen.findByTestId('group-settings-bodyweight');
    await act(async () => fireEvent.press(toggle));
    expect(api.updateGroup).toHaveBeenCalledTimes(1);
    expect(api.updateGroup).toHaveBeenCalledWith(GROUP_ID, { name: 'Garage Gym', description: 'Early crew', bodyweightCalculationsEnabled: true });
  });

  it('shows a failed write and leaves the switch where the server has it', async () => {
    api.updateGroup.mockRejectedValue(new GroupApiError('INTERNAL', 'boom'));
    render(<GroupScreenRoute />);
    const toggle = await screen.findByTestId('group-settings-bodyweight');
    await act(async () => fireEvent.press(toggle));
    expect(screen.getByTestId('group-settings-bodyweight-error')).toBeTruthy();
    expect(screen.getByTestId('group-settings-bodyweight')).toHaveProp('accessibilityState', { checked: false });
  });
});

describe('Group page: Members, Your membership and Exercise library', () => {
  beforeEach(() => {
    mockParams = { groupId: GROUP_ID };
  });

  const renderAs = async (role: GroupRole) => {
    api.getGroup.mockResolvedValue(detailFor(role));
    render(<GroupScreenRoute />);
    await screen.findByTestId('group-membership-row');
  };

  it('opens the member list and the exercise library', async () => {
    await renderAs('member');
    expect(screen.getByTestId('group-screen-members-link')).toHaveTextContent(/4 members/);
    fireEvent.press(screen.getByTestId('group-screen-members-link'));
    expect(mockRouter.push).toHaveBeenLastCalledWith(`/group/${GROUP_ID}/members`);
    fireEvent.press(screen.getByTestId('group-screen-exercise-library-link'));
    expect(mockRouter.push).toHaveBeenLastCalledWith(`/group/${GROUP_ID}/exercises`);
  });

  it.each<[GroupRole, string]>([['owner', 'Owner'], ['admin', 'Admin'], ['member', 'Member']])('%s: shows the role', async (role, label) => {
    await renderAs(role);
    expect(screen.getByTestId('group-membership-role')).toHaveTextContent(label);
  });

  it('owner: Leave shows but is disabled, with the short transfer notice', async () => {
    const alert = alertSpy();
    await renderAs('owner');
    const leave = screen.getByTestId('group-membership-leave-button');
    expect(leave).toBeDisabled();
    fireEvent.press(leave);
    expect(alert).not.toHaveBeenCalled();
    expect(screen.getByTestId('group-membership-row')).toHaveTextContent(/Transfer ownership before leaving/);
    expect(screen.queryByText(/Open Members/)).toBeNull();
  });

  it('draws the role in strong ink', async () => {
    await renderAs('member');
    expect(StyleSheet.flatten(screen.getByTestId('group-membership-role').props.style)).toMatchObject({ fontWeight: '600' });
  });

  it('Leave confirms, evicts the group cache, and returns to the Groups tab', async () => {
    const alert = alertSpy();
    api.leaveGroup.mockResolvedValue({ group_id: GROUP_ID });
    await renderAs('admin');
    await waitFor(() => expect(readGroupCache(fixture.database, groupCacheKeys.group(GROUP_ID), USER_ID)).not.toBeNull());

    fireEvent.press(screen.getByTestId('group-membership-leave-button'));
    expect(alert).toHaveBeenLastCalledWith('Leave Garage Gym?', expect.any(String), expect.any(Array));
    await pressAlertButton(alert, 'Cancel');
    expect(api.leaveGroup).not.toHaveBeenCalled();

    fireEvent.press(screen.getByTestId('group-membership-leave-button'));
    api.getGroup.mockRejectedValue(new GroupApiError('NOT_FOUND','group not found'));
    await pressAlertButton(alert, 'Leave');
    expect(api.leaveGroup).toHaveBeenCalledWith(GROUP_ID);
    expect(mockRouter.dismissTo).toHaveBeenCalledWith('/groups');
    expect(readGroupCache(fixture.database, groupCacheKeys.group(GROUP_ID), USER_ID)).toBeNull();
  });

  it('refuses to leave offline and stays', async () => {
    const alert = alertSpy();
    await renderAs('member');
    emitNetInfo(false);
    fireEvent.press(screen.getByTestId('group-membership-leave-button'));
    await pressAlertButton(alert, 'Leave');
    expect(api.leaveGroup).not.toHaveBeenCalled();
    expect(mockRouter.dismissTo).not.toHaveBeenCalled();
    expect(screen.getByTestId('group-membership-leave-error')).toHaveTextContent(GROUP_OFFLINE_ACTION_MESSAGE);
  });
});

const metaFor = (role: GroupRole) =>
  role === 'owner' ? "4 members · You're the owner" : role === 'admin' ? "4 members · You're an admin" : "4 members · You're a member";

describe('Members screen: role-gated Invite (flow 4)', () => {
  beforeEach(() => {
    mockParams = { groupId: GROUP_ID };
  });

  it.each<GroupRole>(['owner', 'admin'])('%s: Invite pushes its route', async (role) => {
    api.getGroup.mockResolvedValue(detailFor(role));
    render(<GroupMembersRoute />);
    await screen.findByText(metaFor(role));
    fireEvent.press(screen.getByTestId('group-members-invite-button'));
    expect(mockRouter.push).toHaveBeenLastCalledWith(`/group/${GROUP_ID}/invite`);
  });

  it('member: no Invite', async () => {
    api.getGroup.mockResolvedValue(detailFor('member'));
    render(<GroupMembersRoute />);
    await screen.findByText(metaFor('member'));
    expect(screen.queryByTestId('group-members-invite-button')).toBeNull();
  });
});

describe('Members screen: role-gated member actions (flow 4)', () => {
  beforeEach(() => {
    mockParams = { groupId: GROUP_ID };
  });

  const renderAs = async (role: GroupRole) => {
    api.getGroup.mockResolvedValue(detailFor(role));
    render(<GroupMembersRoute />);
    await screen.findByText(metaFor(role));
  };

  const sheetActions = () =>
    within(screen.getByTestId('group-member-actions-sheet'))
      .queryAllByTestId(/^group-member-action-/)
      .map((node) => (node.props.testID as string).replace('group-member-action-', ''));

  const openSheet = (userId: string) => fireEvent.press(screen.getByTestId(`group-member-row-${userId}`));
  // No Cancel (G5): the backdrop dismisses the sheet.
  const dismissSheet = () =>
    fireEvent.press(screen.getByTestId('group-member-actions-sheet-backdrop', { includeHiddenElements: true }));

  it('owner: each other member offers exactly the §4.3 actions', async () => {
    await renderAs('owner');

    openSheet('u-admin');
    expect(sheetActions()).toEqual(['remove-admin', 'transfer-ownership', 'remove']);
    dismissSheet();
    openSheet('u-member');
    expect(sheetActions()).toEqual(['make-admin', 'transfer-ownership', 'remove']);
    dismissSheet();
    openSheet(USER_ID);
    expect(screen.queryByTestId('group-member-actions-sheet')).toBeNull();
  });

  it('admin: can remove members only', async () => {
    await renderAs('admin');
    openSheet('u-member');
    expect(sheetActions()).toEqual(['remove']);
    dismissSheet();
    for (const userId of ['u-owner', USER_ID]) {
      openSheet(userId);
      expect(screen.queryByTestId('group-member-actions-sheet')).toBeNull();
    }
  });

  it('member: no member actions, and no Leave here', async () => {
    await renderAs('member');
    expect(screen.queryByTestId('group-members-leave-button')).toBeNull();
    for (const userId of ['u-owner', 'u-admin', 'u-member']) {
      openSheet(userId);
      expect(screen.queryByTestId('group-member-actions-sheet')).toBeNull();
    }
  });

  it('Make admin runs without confirmation and refreshes the list in place', async () => {
    api.setGroupMemberRole.mockResolvedValue(detailFor('owner'));
    await renderAs('owner');
    const reads = api.getGroup.mock.calls.length;
    openSheet('u-member');
    await act(async () => {
      fireEvent.press(screen.getByTestId('group-member-action-make-admin'));
    });
    expect(api.setGroupMemberRole).toHaveBeenCalledWith(GROUP_ID, 'u-member', 'admin');
    expect(screen.getByTestId('group-members-action-feedback')).toHaveTextContent('alex is now an admin.');
    await waitFor(() => expect(api.getGroup.mock.calls.length).toBeGreaterThan(reads));
  });

  it('Remove and Transfer ask for confirmation first', async () => {
    const alert = alertSpy();
    api.removeGroupMember.mockResolvedValue(detailFor('owner'));
    api.transferGroupOwnership.mockResolvedValue(detailFor('admin'));
    await renderAs('owner');

    openSheet('u-member');
    fireEvent.press(screen.getByTestId('group-member-action-remove'));
    expect(alert).toHaveBeenLastCalledWith('Remove alex?', expect.any(String), expect.any(Array));
    await pressAlertButton(alert, 'Cancel');
    expect(api.removeGroupMember).not.toHaveBeenCalled();

    openSheet('u-member');
    fireEvent.press(screen.getByTestId('group-member-action-remove'));
    await pressAlertButton(alert, 'Remove');
    expect(api.removeGroupMember).toHaveBeenCalledWith(GROUP_ID, 'u-member');
    expect(screen.getByTestId('group-members-action-feedback')).toHaveTextContent('alex was removed.');

    openSheet('u-admin');
    fireEvent.press(screen.getByTestId('group-member-action-transfer-ownership'));
    await pressAlertButton(alert, 'Transfer');
    expect(api.transferGroupOwnership).toHaveBeenCalledWith(GROUP_ID, 'u-admin');
  });

  it('shows FORBIDDEN inline and refreshes the group', async () => {
    api.setGroupMemberRole.mockRejectedValue(new GroupApiError('FORBIDDEN', 'forbidden'));
    await renderAs('owner');
    const reads = api.getGroup.mock.calls.length;
    openSheet('u-admin');
    await act(async () => {
      fireEvent.press(screen.getByTestId('group-member-action-remove-admin'));
    });
    expect(screen.getByTestId('group-members-action-feedback')).toHaveTextContent(/not allowed to do that any more/);
    await waitFor(() => expect(api.getGroup.mock.calls.length).toBeGreaterThan(reads));
  });

  it('refuses a member action offline with no RPC', async () => {
    const alert = alertSpy();
    await renderAs('owner');
    emitNetInfo(false);
    openSheet('u-member');
    fireEvent.press(screen.getByTestId('group-member-action-remove'));
    await pressAlertButton(alert, 'Remove');
    expect(api.removeGroupMember).not.toHaveBeenCalled();
    expect(screen.getByTestId('group-members-action-feedback')).toHaveTextContent(GROUP_OFFLINE_ACTION_MESSAGE);
  });

});

describe('Members screen: lost access and missing data', () => {
  beforeEach(() => {
    mockParams = { groupId: GROUP_ID };
  });

  it("NOT_FOUND shows \"You're no longer a member\", hides the list, and evicts the cached group", async () => {
    writeGroupCache(fixture.database, { cacheKey: groupCacheKeys.group(GROUP_ID), userId: USER_ID, payload: detailFor('member'), fetchedAtMs: 1 });
    api.getGroup.mockRejectedValue(new GroupApiError('NOT_FOUND', 'group not found'));
    render(<GroupMembersRoute />);
    expect(await screen.findByTestId('group-members-lost-access')).toBeTruthy();
    expect(screen.queryByTestId('group-members-list')).toBeNull();
    await waitFor(() => expect(readGroupCache(fixture.database, groupCacheKeys.group(GROUP_ID), USER_ID)).toBeNull());
  });

  it('shows the offline empty state when the read fails with NETWORK and nothing is cached', async () => {
    api.getGroup.mockRejectedValue(new GroupApiError('NETWORK', 'Network request failed.'));
    render(<GroupMembersRoute />);
    expect(await screen.findByTestId('group-members-offline-empty-state')).toBeTruthy();
  });

  it('shows the error state with Retry on a non-network failure', async () => {
    api.getGroup.mockRejectedValueOnce(new GroupApiError('INTERNAL', 'Something broke.'));
    render(<GroupMembersRoute />);
    expect(await screen.findByTestId('group-members-error-state')).toBeTruthy();
    await act(async () => {
      fireEvent.press(screen.getByTestId('group-members-error-state-retry'));
    });
    expect(await screen.findByTestId('group-members-list')).toBeTruthy();
  });
});
