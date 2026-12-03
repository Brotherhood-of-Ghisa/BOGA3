/* eslint-disable import/first */
import * as mockReact from 'react';
import { act, fireEvent, fireEventAsync, screen, waitFor, within } from '@testing-library/react-native';
import { Alert, Modal } from 'react-native';
import { createInMemoryDatabase, type InMemoryDatabaseFixture } from './helpers/in-memory-db';
import { competitionGroupDetail, competitionExercise } from './helpers/competition-fixtures';
import { meetDetailFixture, meetFixture, meetResultsFixture, meetStreamFixture } from './helpers/meet-fixtures';
let mockFixture: InMemoryDatabaseFixture;
let mockParams: Record<string, string> = { groupId: 'g1', meetId: 'm1' };
let mockOnline = true;
const mockListeners = new Set<(v: { isConnected: boolean; isInternetReachable: boolean }) => void>();
const mockRouter = { push: jest.fn(), replace: jest.fn(), back: jest.fn() };
jest.mock('@/src/data/bootstrap', () => ({ bootstrapLocalDataLayer: () => Promise.resolve(mockFixture.database) }));
jest.mock('@/src/auth', () => ({ useAuth: () => ({ isConfigured: true, user: { id: 'u1' } }) }));
jest.mock('@react-native-community/netinfo', () => ({ __esModule: true, default: { addEventListener: (listener: (v: { isConnected: boolean; isInternetReachable: boolean }) => void) => {
  mockListeners.add(listener); listener({ isConnected: mockOnline, isInternetReachable: mockOnline }); return () => mockListeners.delete(listener);
} } }));
const mockScreenTitles: (string | undefined)[] = [];
jest.mock('expo-router', () => ({ useRouter: () => mockRouter, useLocalSearchParams: () => mockParams, Stack: { Screen: ({ options }: { options?: { title?: string; headerRight?: () => unknown } }) => { mockScreenTitles.push(options?.title); return options?.headerRight?.() ?? null; } }, useFocusEffect: (callback: () => void | (() => void)) => mockReact.useEffect(callback, [callback]) }));
jest.mock('expo-location', () => ({ geocodeAsync: jest.fn(), reverseGeocodeAsync: jest.fn(), getForegroundPermissionsAsync: jest.fn() }));
jest.mock('@/src/groups/api', () => ({ ...jest.requireActual('@/src/groups/api'), getGroup: jest.fn(), listMeets: jest.fn(), getMeet: jest.fn(), getCoWCalendar: jest.fn(),
  getMeetResults: jest.fn(), listCompetitionExercises: jest.fn(), createMeet: jest.fn(), updateMeet: jest.fn(), cancelMeet: jest.fn(), setMeetJoined: jest.fn(), saveMeetChallenge: jest.fn(), removeMeetChallenge: jest.fn(), setMeetSelection: jest.fn(), openMeetBallot: jest.fn(), submitMeetBallot: jest.fn() }));
const mockRunSyncCycle = jest.fn();
jest.mock('@/src/sync/cycle', () => ({ runSyncCycle: () => mockRunSyncCycle() }));
jest.mock('@/src/sync/write-nudge', () => ({ notifyLocalWrite: jest.fn() }));
import * as groupApi from '@/src/groups/api';
import { sessionMeetLinks, sessions } from '@/src/data/schema';
import * as Location from 'expo-location';
import { forgetGroupCacheMemory, groupCacheKeys, writeGroupCache } from '@/src/groups/cache';
import MeetRoute from '@/app/group/[groupId]/meets/[meetId]';
import MeetScheduleRoute from '@/app/group/[groupId]/meets/schedule';
import MeetsRoute from '@/app/group/[groupId]/meets';
import { MeetStreamCard } from '@/components/groups/meet-stream-card';
import { DEFAULT_APPEARANCE, type AppearanceChoice } from '@/components/ui/theme-presets';
import { renderWithTheme, rolesFor, switchTheme } from './helpers/theme';
const api = groupApi as jest.Mocked<typeof groupApi>;
// Let the independent group and meet reads settle before interacting with the page.
async function renderMeet() {
  const view = renderWithTheme(<MeetRoute />);
  await act(async () => undefined);
  return view;
}
const online = (value: boolean) => act(() => { mockOnline = value; mockListeners.forEach(listener => listener({ isConnected: value, isInternetReachable: value })); });
beforeEach(() => {
  mockFixture = createInMemoryDatabase(); forgetGroupCacheMemory(); jest.clearAllMocks(); mockRunSyncCycle.mockReset().mockResolvedValue('converged'); mockListeners.clear(); mockOnline = true; mockParams = { groupId: 'g1', meetId: 'm1' };
  api.getGroup.mockResolvedValue({ ...competitionGroupDetail, group: { ...competitionGroupDetail.group, my_role: 'owner' } }); api.getMeet.mockResolvedValue(meetDetailFixture());
  api.getMeetResults.mockResolvedValue({ ...meetResultsFixture({ state: 'scheduled' }), challenges: [], sessions: [], records: [] });
  api.listMeets.mockResolvedValue({ upcoming: [meetFixture()], past: [], next_cursor: null });
  api.getCoWCalendar.mockResolvedValue({ time_zone: 'Europe/London', revision: 1, next_week_start: '2027-01-04' });
  api.listCompetitionExercises.mockResolvedValue({ contract_version: 4, exercises: [competitionExercise] });
  api.setMeetJoined.mockResolvedValue({ meet_id: 'm1', joined: true });
  api.saveMeetChallenge.mockResolvedValue({ challenge: meetDetailFixture().challenges[0] });
  api.updateMeet.mockResolvedValue({ meet: meetFixture({ version: 2 }) });
});
afterEach(async () => {
  // Let pending mocked reads finish with this test's SQLite fixture.
  await act(async () => undefined);
  mockFixture.close();
  jest.restoreAllMocks();
});
it('renders the cached browser offline with its navigation and admin schedule action', async () => {
  writeGroupCache(mockFixture.database, { cacheKey: groupCacheKeys.meets('g1'), userId: 'u1', payload: { upcoming: [meetFixture()], past: [], next_cursor: null }, fetchedAtMs: Date.now() });
  writeGroupCache(mockFixture.database, { cacheKey: groupCacheKeys.group('g1'), userId: 'u1', payload: competitionGroupDetail, fetchedAtMs: Date.now() });
  mockOnline = false; renderWithTheme(<MeetsRoute />);
  fireEvent.press(await screen.findByTestId('meet-summary-m1')); expect(mockRouter.push).toHaveBeenCalledWith('/group/g1/meets/m1');
  expect(await screen.findByText(/Offline/)).toBeTruthy(); const count = api.listMeets.mock.calls.length; fireEvent(screen.getByTestId('meets-screen'), 'refresh'); await act(async () => undefined); expect(api.listMeets).toHaveBeenCalledTimes(count);
});
it.each(['owner', 'member'] as const)('lays the Meets page out in three sections, the square schedule + for admins only (%s)', async role => {
  api.getGroup.mockResolvedValue({ ...competitionGroupDetail, group: { ...competitionGroupDetail.group, my_role: role } });
  renderWithTheme(<MeetsRoute />); await screen.findByTestId('meet-summary-m1');
  const headings = screen.getAllByRole('header').map(node => node.props.children);
  expect(headings).toEqual(['Next meet', 'Medals', 'Past meets']);
  await waitFor(() => expect(!!screen.queryByTestId('meets-schedule')).toBe(role === 'owner'));
  if (role === 'owner') {
    expect(screen.getByLabelText('Schedule meet')).toBeTruthy();
    fireEvent.press(screen.getByTestId('meets-schedule')); expect(mockRouter.push).toHaveBeenCalledWith('/group/g1/meets/schedule');
  }
});
it('reads each meet card title first, then its device-time window, then venue, naming only live, settling and cancelled states', async () => {
  const now = Date.now(); const hour = 3_600_000;
  const live = meetFixture({ meet_id: 'live', state: 'live', title: 'Squat Off', starts_at_ms: now - hour, ends_at_ms: now + hour, cutoff_at_ms: now + 25 * hour });
  const soon = meetFixture({ meet_id: 'soon', title: 'Overhead Open', starts_at_ms: now + 48 * hour, ends_at_ms: now + 51 * hour, cutoff_at_ms: now + 75 * hour });
  const final = meetFixture({ meet_id: 'final', state: 'final', title: 'Deadlift Day', starts_at_ms: now - 100 * hour, ends_at_ms: now - 97 * hour, cutoff_at_ms: now - 73 * hour });
  const settling = meetFixture({ meet_id: 'settling', state: 'finalizing', title: 'Row Race', starts_at_ms: now - 5 * hour, ends_at_ms: now - 2 * hour, cutoff_at_ms: now + 22 * hour });
  const cancelled = meetFixture({ meet_id: 'cancelled', title: 'Bench Bash', starts_at_ms: now - 200 * hour, ends_at_ms: now - 197 * hour, cutoff_at_ms: now - 173 * hour, cancelled_at_ms: now - 300 * hour, state: 'cancelled' });
  api.listMeets.mockResolvedValue({ upcoming: [live, soon], past: [settling, final, cancelled], next_cursor: null });
  renderWithTheme(<MeetsRoute />); const liveCard = await screen.findByTestId('meet-summary-live');
  const lines = (id: string) => within(screen.getByTestId(`meet-summary-${id}`)).getAllByText(/./).map(node => node.props.children);
  expect(lines('soon').slice(0, 3)).toEqual(['Overhead Open', expect.stringMatching(/^\w{3} .+ · \d\d:\d\d – /), 'The gym']);
  expect(within(liveCard).getByTestId('meet-summary-live-live-mark')).toBeTruthy();
  expect(within(liveCard).getByTestId('meet-summary-live-live')).toHaveTextContent(/^Live · ends \d\d:\d\d$/);
  expect(liveCard.props.accessibilityLabel).toMatch(/, Live · ends \d\d:\d\d$/);
  expect(screen.queryByTestId('meet-summary-soon-live-mark')).toBeNull();
  expect(screen.getByTestId('meet-summary-cancelled-tag')).toHaveTextContent('Cancelled');
  expect(screen.getByTestId('meet-summary-settling-tag')).toHaveTextContent(/^Standings so far · final at/);
  for (const id of ['soon', 'final']) expect(screen.queryByTestId(`meet-summary-${id}-tag`)).toBeNull();
  for (const word of ['Scheduled', 'Final']) expect(screen.queryByText(word)).toBeNull();
  expect(screen.getByTestId('meet-summary-final').props.accessibilityLabel).toContain('Final');
});
it('joins online and refuses the write when offline', async () => {
  const detail = meetDetailFixture(); detail.viewer.joined = false; api.getMeet.mockResolvedValue(detail);
  await renderMeet();
  const join = () => screen.getByRole('button', { name: 'Join meet' });
  await waitFor(() => expect(join()).toBeEnabled());
  await fireEventAsync.press(join());
  expect(api.setMeetJoined).toHaveBeenCalledWith('g1', 'm1', true);

  online(false);
  await fireEventAsync.press(await screen.findByRole('button', { name: 'Join meet' }));
  await screen.findByText(/Connect to the internet/);
  expect(api.setMeetJoined).toHaveBeenCalledTimes(1);
});
it('keeps conflicting input, requires status review and rebases only explicitly', async () => {
  api.updateMeet.mockRejectedValueOnce(new groupApi.GroupApiError('CONFLICT', 'changed'));
  renderWithTheme(<MeetScheduleRoute />); const title = await screen.findByTestId('meet-form-title');
  fireEvent.changeText(title, 'My retained title'); fireEvent.press(screen.getByTestId('meet-form-submit'));
  await screen.findByText(/Your input is kept/); expect(screen.getByTestId('meet-form-title').props.value).toBe('My retained title');
  expect(screen.getByTestId('meet-form-submit')).toBeDisabled(); fireEvent.press(screen.getByText('Check status'));
  await screen.findByText('Review your input before saving again.'); expect(screen.getByTestId('meet-form-title').props.value).toBe('My retained title');
  fireEvent.press(screen.getByTestId('meet-form-submit')); await waitFor(() => expect(mockRouter.replace).toHaveBeenCalledWith('/group/g1/meets/m1'));
});
it('saves typed text without coordinates offline/no-match and discards stale geocoding', async () => {
  let resolve!: (value: { latitude: number; longitude: number }[]) => void;
  jest.mocked(Location.geocodeAsync).mockImplementationOnce(() => new Promise(r => { resolve = r; }));
  jest.mocked(Location.reverseGeocodeAsync).mockResolvedValue([]);
  renderWithTheme(<MeetScheduleRoute />); const address = await screen.findByTestId('meet-form-address');
  fireEvent.changeText(address, 'Old address'); fireEvent(address, 'blur'); await waitFor(() => expect(Location.geocodeAsync).toHaveBeenCalled());
  fireEvent.changeText(address, 'New address'); await act(async () => resolve([{ latitude: 51, longitude: 0 }]));
  fireEvent.press(screen.getByTestId('meet-form-submit'));
  await waitFor(() => expect(api.updateMeet).toHaveBeenCalledWith('g1', 'm1', 1, expect.objectContaining({ address: 'New address', latitude: null, longitude: null })));
});
it('keeps challenge choices with DUPLICATE, and locks meet fields after end', async () => {
  const detail = meetDetailFixture(); const end = Date.now() - 1000; detail.meet = meetFixture({ starts_at_ms: end - 10800000, ends_at_ms: end, cutoff_at_ms: end + 86400000, state: 'finalizing' });
  api.getMeet.mockResolvedValue(detail); api.saveMeetChallenge.mockRejectedValueOnce(new groupApi.GroupApiError('DUPLICATE', 'already exists'));
  renderWithTheme(<MeetScheduleRoute />); expect(await screen.findByTestId('meet-form-title')).toBeDisabled();
  expect(screen.queryByTestId('meet-form-submit')).toBeNull(); await waitFor(() => expect(screen.getByTestId('meet-add-challenge')).toBeEnabled()); fireEvent.press(screen.getByTestId('meet-add-challenge'));
  fireEvent.press(await screen.findByText('Pull-up')); fireEvent.press(screen.getByText('Save challenge'));
  await screen.findByText('This exercise and metric already has a challenge.'); expect(screen.getByText('Save challenge')).toBeTruthy();
});
it.each(['scheduled', 'on', 'results', 'cancelled', 'results_refreshed', 'challenge_changed'] as const)('renders %s stream card and exact meet link', event => {
  renderWithTheme(<MeetStreamCard item={meetStreamFixture(event)} groupId="g1" />); fireEvent.press(screen.getByTestId('meet-stream-0001'));
  expect(mockRouter.push).toHaveBeenCalledWith('/group/g1/meets/m1');
});
it('does not evict the group when a meet target disappears', async () => {
  api.getMeet.mockRejectedValueOnce(new groupApi.GroupApiError('NOT_FOUND', 'meet not found'));
  writeGroupCache(mockFixture.database, { cacheKey: groupCacheKeys.group('g1'), userId: 'u1', payload: competitionGroupDetail, fetchedAtMs: Date.now() });
  await renderMeet(); await screen.findByText('Meet unavailable');
  expect(mockFixture.client.prepare('select cache_key from group_cache where cache_key = ?').get(groupCacheKeys.group('g1'))).toMatchObject({ cache_key: groupCacheKeys.group('g1') });
});

it('lists every roster row as going: joined, link-only and former members', async () => {
  const detail = meetDetailFixture();
  detail.roster = [...detail.roster,
    { member: { user_id: 'u2', username: 'Sam' }, joined: false, joined_at_ms: null, linked: true, current_member: true },
    { member: { user_id: 'u3', username: 'Kim' }, joined: true, joined_at_ms: 1700000001000, linked: false, current_member: false }];
  api.getMeet.mockResolvedValue(detail); await renderMeet();
  expect(await screen.findByTestId('meet-going-u1')).toHaveTextContent('Alex');
  expect(screen.getByTestId('meet-going-u2')).toHaveTextContent('Sam');
  expect(screen.getByTestId('meet-going-u3')).toHaveTextContent('Kim · Former member');
  expect(screen.queryByText('No one yet')).toBeNull();
});
// Leave sits in the ⋮ sheet; its confirmation waits for the sheet to finish dismissing.
const pressLeave = async () => {
  await screen.findByTestId('meet-options');
  await fireEventAsync.press(screen.getByTestId('meet-options'));
  await waitFor(() => expect(screen.getByTestId('meet-leave')).toBeEnabled());
  await fireEventAsync.press(screen.getByTestId('meet-leave'));
  await act(async () => {
    screen.UNSAFE_getAllByType(Modal).find(modal => modal.props.testID === 'meet-options-sheet-modal')!.props.onDismiss();
  });
};
it('confirms Leave and refuses its online RPC when offline', async () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  try {
    await renderMeet(); await pressLeave();
    expect(api.setMeetJoined).not.toHaveBeenCalled();
    const confirm = () => alert.mock.calls.at(-1)![2]!.find(button => button.text === 'Leave meet')!.onPress!();
    await act(async () => confirm()); expect(api.setMeetJoined).toHaveBeenCalledWith('g1', 'm1', false);
    online(false); await pressLeave(); await act(async () => confirm());
    await screen.findByText(/Connect to the internet/); expect(api.setMeetJoined).toHaveBeenCalledTimes(1);
  } finally { alert.mockRestore(); }
});
describe('Leave also detaches this member\'s sessions', () => {
  const seedLinks = () => {
    const db = mockFixture.database; const at = new Date();
    for (const id of ['s1', 's2']) db.insert(sessions).values({ id, status: 'completed', startedAt: new Date(1800000000000), completedAt: new Date(1800003600000) }).run();
    for (const [id, sessionId, meetId] of [['m1:s1', 's1', 'm1'], ['m1:s2', 's2', 'm1'], ['other:s1', 's1', 'other']])
      db.insert(sessionMeetLinks).values({ id, sessionId, meetId, createdAt: at, updatedAt: at }).run();
  };
  const liveIds = () => mockFixture.database.select().from(sessionMeetLinks).all().filter(l => l.deletedAt === null).map(l => l.id);
  const leave = async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    try {
      jest.spyOn(Date, 'now').mockReturnValue(1799999000000);
      await renderMeet(); await pressLeave();
      expect(alert.mock.calls.at(-1)![1]).toBe('Your sessions will be removed from this meet.');
      expect(liveIds()).toHaveLength(3);
      await act(async () => alert.mock.calls.at(-1)![2]!.find(button => button.text === 'Leave meet')!.onPress!());
    } finally { alert.mockRestore(); }
  };
  afterEach(() => jest.restoreAllMocks());
  it('tombstones the links this device holds for that meet after the online leave, and no other meet\'s', async () => {
    seedLinks(); await leave();
    await waitFor(() => expect(liveIds()).toEqual(['other:s1']));
    expect(api.setMeetJoined).toHaveBeenCalledWith('g1', 'm1', false); expect(mockRunSyncCycle).toHaveBeenCalledTimes(2);
    expect(screen.queryByTestId('meet-leave-note')).toBeNull();
  });
  it('still detaches what is here when the pull fails, and says other devices\' sessions may still count', async () => {
    seedLinks(); mockRunSyncCycle.mockRejectedValue(new Error('offline')); await leave();
    await waitFor(() => expect(liveIds()).toEqual(['other:s1']));
    expect(await screen.findByTestId('meet-leave-note')).toHaveTextContent(/another device may still count/);
  });
  it('leaves the links alone when the online leave is refused', async () => {
    seedLinks(); api.setMeetJoined.mockRejectedValue(new groupApi.GroupApiError('CONFLICT', 'changed')); await leave();
    await screen.findByText(/This meet changed/); expect(liveIds()).toHaveLength(3); expect(mockRunSyncCycle).not.toHaveBeenCalled();
  });
});
it('retires each saved staged challenge after partial failure and reconciles uncertain rows before retry', async () => {
  mockParams = { groupId: 'g1' };
  api.listCompetitionExercises.mockResolvedValue({ contract_version: 4, exercises: [competitionExercise, { ...competitionExercise, group_exercise_id: 'ge2', name: 'Bench' }] });
  const persisted = meetDetailFixture(); persisted.challenges = [];
  api.createMeet.mockImplementation(async (_groupId, id, fields) => { persisted.meet = { ...meetFixture(), ...fields, cutoff_at_ms: fields.ends_at_ms + 86400_000, meet_id: id }; return { meet: persisted.meet }; });
  api.getMeet.mockImplementation(async () => persisted);
  let requests = 0;
  api.saveMeetChallenge.mockImplementation(async input => {
    const saved = { ...meetDetailFixture().challenges[0], challenge_id: input.challengeId, meet_id: input.meetId,
      group_exercise_id: input.exerciseId, exercise_name: input.exerciseId === 'ge2' ? 'Bench' : 'Pull-up', metric: input.metric };
    persisted.challenges = [...persisted.challenges, saved]; requests++;
    if (requests === 2) throw new groupApi.GroupApiError('NETWORK', 'Lost reply');
    return { challenge: saved };
  });
  renderWithTheme(<MeetScheduleRoute />); fireEvent.changeText(await screen.findByTestId('meet-form-venue'), 'My gym');
  for (const name of ['Pull-up', 'Bench']) {
    await waitFor(() => expect(screen.getByText('Add challenge')).toBeEnabled()); fireEvent.press(screen.getByText('Add challenge'));
    fireEvent.press(await screen.findByText(name)); fireEvent.press(screen.getByText('Save challenge'));
    await waitFor(() => expect(screen.queryByText('Save challenge')).toBeNull());
  }
  fireEvent.press(screen.getByTestId('meet-form-submit'));
  await screen.findByText(/Couldn't confirm the change/);
  // First confirmed row is now persisted; unresolved local intent is locked.
  expect(screen.getByTestId('meet-form-submit')).toBeDisabled();
  fireEvent.press(screen.getByText('Check status'));
  await waitFor(() => expect(mockRouter.replace).toHaveBeenCalled());
  expect(api.createMeet).toHaveBeenCalledTimes(1); expect(api.saveMeetChallenge).toHaveBeenCalledTimes(2);
  expect(persisted.challenges.map(c => c.exercise_name)).toEqual(['Pull-up', 'Bench']);
});

it('removes confirmed and unsaved challenges through their respective server and draft actions after a partial save', async () => {
  mockParams = { groupId: 'g1' };
  api.listCompetitionExercises.mockResolvedValue({ contract_version: 4, exercises: [competitionExercise, { ...competitionExercise, group_exercise_id: 'ge2', name: 'Bench' }] });
  const persisted = meetDetailFixture(); persisted.challenges = [];
  api.createMeet.mockImplementation(async (_groupId, id, fields) => { persisted.meet = { ...meetFixture(), ...fields, cutoff_at_ms: fields.ends_at_ms + 86400_000, meet_id: id }; return { meet: persisted.meet }; });
  api.updateMeet.mockImplementation(async (_groupId, _id, _version, fields) => ({ meet: { ...persisted.meet, ...fields } }));
  api.getMeet.mockImplementation(async () => ({ ...persisted, challenges: [...persisted.challenges] }));
  api.saveMeetChallenge.mockImplementation(async input => {
    if (input.exerciseId === 'ge2') throw new groupApi.GroupApiError('VALIDATION', 'archived meanwhile');
    const saved = { ...meetDetailFixture().challenges[0], challenge_id: input.challengeId, meet_id: input.meetId };
    persisted.challenges.push(saved); return { challenge: saved };
  });
  api.removeMeetChallenge.mockImplementation(async (_groupId, _meetId, id) => { persisted.challenges = persisted.challenges.filter(c => c.challenge_id !== id); return { challenge_id: id, removed: true }; });
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  try {
    renderWithTheme(<MeetScheduleRoute />); fireEvent.changeText(await screen.findByTestId('meet-form-venue'), 'My gym');
    for (const name of ['Pull-up', 'Bench']) {
      await waitFor(() => expect(screen.getByText('Add challenge')).toBeEnabled()); fireEvent.press(screen.getByText('Add challenge'));
      fireEvent.press(await screen.findByText(name)); fireEvent.press(screen.getByText('Save challenge'));
      await waitFor(() => expect(screen.queryByText('Save challenge')).toBeNull());
    }
    fireEvent.press(screen.getByTestId('meet-form-submit')); await screen.findByText('Check the fields and try again.');
    const savedId = persisted.challenges[0].challenge_id;
    const savedRow = await screen.findByTestId(`meet-challenge-${savedId}`);
    expect(screen.queryByTestId(`meet-staged-${savedId}`)).toBeNull();
    const draftRow = screen.getAllByTestId(/^meet-staged-/)[0]; fireEvent.press(within(draftRow).getByLabelText(/^Remove challenge/));
    expect(api.removeMeetChallenge).not.toHaveBeenCalled();
    fireEvent.press(within(savedRow).getByLabelText(/^Remove challenge/));
    await act(async () => { alert.mock.calls.at(-1)![2]!.find(b => b.text === 'Remove')!.onPress!(); });
    await waitFor(() => expect(screen.queryByTestId(`meet-challenge-${savedId}`)).toBeNull());
    fireEvent.press(screen.getByTestId('meet-form-submit')); await waitFor(() => expect(mockRouter.replace).toHaveBeenCalled());
    expect(persisted.challenges).toEqual([]); expect(api.createMeet).toHaveBeenCalledTimes(1);
  } finally { alert.mockRestore(); }
});

it('repaints page headings and empty-state copy with page inks on Ink + paper', async () => {
  api.listMeets.mockResolvedValue({ upcoming: [], past: [], next_cursor: null });
  renderWithTheme(<MeetsRoute />); await screen.findByText('Nothing scheduled');
  const appearance: AppearanceChoice = { theme: 'ink-paper', mode: 'light', custom: null };
  try {
    await switchTheme(appearance); const roles = rolesFor(appearance);
    for (const heading of ['Next meet', 'Medals', 'Past meets']) expect(screen.getByText(heading)).toHaveStyle({ color: roles.pageInk });
    expect(screen.getByText('Nothing scheduled')).toHaveStyle({ color: roles.pageInk });
    expect(screen.getByText('No past meets')).toHaveStyle({ color: roles.pageInk });
  } finally { await switchTheme(DEFAULT_APPEARANCE); }
});

it('keeps the schedule time zone readable on the contrasting page ground', async () => {
  renderWithTheme(<MeetScheduleRoute />); await screen.findByTestId('meet-form-title');
  const appearance: AppearanceChoice = { theme: 'ink-paper', mode: 'light', custom: null };
  try { await switchTheme(appearance); expect(screen.getByTestId('meet-form-zone')).toHaveTextContent('Group time · Europe/London'); expect(screen.getByTestId('meet-form-zone')).toHaveStyle({ color: rolesFor(appearance).pageInkMuted }); }
  finally { await switchTheme(DEFAULT_APPEARANCE); }
});
describe('meet page layout', () => {
  it('titles the native header with the meet, not the page; the window in device time with no zone, and Maps as a square', async () => {
    await renderMeet();
    expect(await screen.findByTestId('meet-when')).toHaveTextContent(/08:00 – 11:00$/);
    expect(mockScreenTitles.at(-1)).toBe('Saturday lifts');
    expect(screen.queryByText('Saturday lifts')).toBeNull();
    expect(screen.queryByText(/Europe\/London/)).toBeNull();
    expect(screen.getByTestId('meet-entry-note')).toHaveTextContent('Use the side door');
    expect(screen.getByLabelText('Open in Maps')).toBeTruthy();
  });
  it('says a joined member is going and moves Leave behind ⋮; Join stays on the page until joined', async () => {
    await renderMeet();
    expect(await screen.findByTestId('meet-caption')).toHaveTextContent("Scheduled · You're going");
    expect(screen.queryByTestId('meet-join-leave')).toBeNull();
    fireEvent.press(screen.getByTestId('meet-options')); expect(await screen.findByTestId('meet-leave')).toBeTruthy();
    screen.unmount();
    const detail = meetDetailFixture(); detail.viewer = { role: 'member', joined: false }; api.getMeet.mockResolvedValue(detail);
    await renderMeet();
    expect(await screen.findByTestId('meet-join-leave')).toHaveTextContent('Join meet');
    expect(screen.getByTestId('meet-caption')).toHaveTextContent(/^Scheduled$/);
    expect(screen.queryByTestId('meet-options')).toBeNull();
  });
  it('shows ⋮ with only Leave to a joined plain member', async () => {
    const detail = meetDetailFixture(); detail.viewer = { role: 'member', joined: true }; api.getMeet.mockResolvedValue(detail);
    await renderMeet(); fireEvent.press(await screen.findByTestId('meet-options'));
    expect(await screen.findByTestId('meet-leave')).toBeTruthy();
    expect(screen.queryByText('Edit meet')).toBeNull(); expect(screen.queryByText('Cancel meet')).toBeNull();
  });
  it('counts Going and Challenges in one header style and frames a challenge’s edit and remove on its title row', async () => {
    await renderMeet();
    expect(await screen.findByText('Going · 1')).toBeTruthy(); expect(screen.getByText('Challenges · 1')).toBeTruthy();
    const row = screen.getByTestId('meet-challenge-c1');
    expect(within(row).getByText('Squat')).toBeTruthy(); expect(within(row).getByText('Best 1RM')).toBeTruthy();
    expect(within(row).getByLabelText('Edit challenge Squat')).toBeTruthy(); expect(within(row).getByLabelText('Remove challenge Squat')).toBeTruthy();
    expect(screen.getByLabelText('Add challenge')).toBeTruthy();
  });
});
describe('meet form layout', () => {
  const start = 1800000000000; // Fri 15 Jan 2027 08:00 in Europe/London
  it('takes one date with start and end on a row, rolling an earlier end to the next day', async () => {
    renderWithTheme(<MeetScheduleRoute />); await screen.findByTestId('meet-form-end');
    expect(screen.queryByTestId('meet-form-endDate')).toBeNull(); expect(screen.queryByTestId('meet-form-ends')).toBeNull();
    fireEvent.changeText(screen.getByTestId('meet-form-end'), '06:00');
    expect(screen.getByTestId('meet-form-ends')).toHaveTextContent(/^Ends Sat .*16.* · 06:00 \(next day\)$/);
    fireEvent.press(screen.getByTestId('meet-form-submit'));
    await waitFor(() => expect(api.updateMeet).toHaveBeenCalledWith('g1', 'm1', 1, expect.objectContaining({ starts_at_ms: start, ends_at_ms: start + 22 * 3600_000 })));
  });
  it('schedules a new meet with no end line and saves start + 3 hours', async () => {
    // A morning clock: from 21:00 the default start + 3 hours rolls past midnight and draws the end line.
    jest.spyOn(Date, 'now').mockReturnValue(new Date(2030, 0, 15, 10, 0).getTime());
    mockParams = { groupId: 'g1' }; api.createMeet.mockResolvedValue({ meet: meetFixture() });
    renderWithTheme(<MeetScheduleRoute />); fireEvent.changeText(await screen.findByTestId('meet-form-venue'), 'My gym');
    expect(screen.queryByTestId('meet-form-ends')).toBeNull();
    fireEvent.press(screen.getByTestId('meet-form-submit'));
    await waitFor(() => expect(api.createMeet).toHaveBeenCalled());
    const fields = api.createMeet.mock.calls[0][2]; expect(fields.ends_at_ms - fields.starts_at_ms).toBe(3 * 3600_000); expect(fields.starts_at_ms % 60_000).toBe(0);
  });
  it('keeps an older meet longer than a day as stored, read-only, until the end time changes', async () => {
    const detail = meetDetailFixture(); detail.meet = meetFixture({ ends_at_ms: start + 30 * 3600_000, cutoff_at_ms: start + 54 * 3600_000 }); api.getMeet.mockResolvedValue(detail);
    renderWithTheme(<MeetScheduleRoute />);
    expect(await screen.findByTestId('meet-form-ends')).toHaveTextContent(/^Ends Sat .*16.* · 14:00$/);
    fireEvent.changeText(screen.getByTestId('meet-form-title'), 'Renamed'); fireEvent.press(screen.getByTestId('meet-form-submit'));
    await waitFor(() => expect(api.updateMeet).toHaveBeenCalledWith('g1', 'm1', 1, expect.objectContaining({ title: 'Renamed', ends_at_ms: start + 30 * 3600_000 })));
  });
  it('lists saved challenges once, in one card closed by an Add challenge row, and offers Maps once the address resolves', async () => {
    jest.mocked(Location.geocodeAsync).mockResolvedValueOnce([{ latitude: 51, longitude: 0 } as Location.LocationGeocodedLocation]);
    jest.mocked(Location.reverseGeocodeAsync).mockResolvedValueOnce([]);
    renderWithTheme(<MeetScheduleRoute />);
    const card = await screen.findByTestId('meet-challenges'); expect(screen.getAllByTestId('meet-challenges')).toHaveLength(1);
    expect(screen.getByRole('tab', { name: 'Static List' })).toBeSelected();
    expect(within(card).getByText('Challenges · 1')).toBeTruthy(); expect(within(card).getByTestId('meet-challenge-c1')).toBeTruthy();
    expect(within(card).getByText('Add challenge')).toBeTruthy(); expect(within(card).queryByText(/^Added by/)).toBeNull();
    expect(screen.queryByLabelText('Open in Maps')).toBeNull();
    fireEvent(screen.getByTestId('meet-form-address'), 'blur');
    expect(await screen.findByLabelText('Open in Maps')).toBeTruthy();
  });
});

it('adds a separate Voting tab only for voting mode and locks it after the ballot closes', async () => {
  const fixed = meetDetailFixture();
  const rendered = await renderMeet();
  await screen.findByTestId('meet-tab-challenges');
  expect(screen.queryByTestId('meet-tab-voting')).toBeNull();
  rendered.unmount();

  const now = Date.now();
  api.getMeet.mockResolvedValue({
    ...fixed, selection: { version: 1, ballot: {
      round_id: 'round', winner_count: 1, cutoff_at_ms: now + 60_000, default_cutoff: false, opened_at_ms: now - 5000, closed_at_ms: now - 1000,
      no_votes: false, winner_ids: ['bench'], eligible: true, ranking: [],
      candidates: [{ exercise_id: 'bench', name: 'Bench press', archived: false }],
    } },
  });
  await renderMeet();
  fireEvent.press(await screen.findByTestId('meet-tab-voting'));
  expect(await screen.findByText('Voting closed')).toBeTruthy();
  expect(screen.getByText('Ballot submitted with 0 votes.')).toBeTruthy();
  expect(screen.queryByTestId('meet-open-vote')).toBeNull();
  expect(screen.queryByTestId('meet-submit-vote')).toBeNull();
});

it('lets an organizer choose candidates and explicitly open the vote from Voting', async () => {
  const detail = meetDetailFixture();
  const now = Date.now();
  const ballot = {
    round_id: 'draft', winner_count: 1, cutoff_at_ms: now + 1_800_000, default_cutoff: true,
    opened_at_ms: null, closed_at_ms: null, no_votes: false, winner_ids: [], eligible: true, ranking: null, candidates: [],
  };
  const configured = { version: 1, ballot };
  const saved = { version: 2, ballot: { ...ballot, round_id: 'ready', candidates: [{ exercise_id: competitionExercise.group_exercise_id, name: competitionExercise.name, archived: false }] } };
  const opened = { ...saved, ballot: { ...saved.ballot, opened_at_ms: now } };
  api.getMeet.mockResolvedValue({ ...detail, selection: configured });
  api.setMeetSelection.mockResolvedValueOnce(saved);
  api.openMeetBallot.mockImplementationOnce(async () => {
    api.getMeet.mockResolvedValue({ ...detail, selection: opened });
    return opened;
  });
  await renderMeet();
  fireEvent.press(await screen.findByTestId('meet-tab-voting'));
  await waitFor(() => expect(screen.getByTestId('meet-ballot-candidates')).toBeEnabled());
  expect(screen.getByLabelText('Vote end date')).toHaveProp('placeholder', '15-01-2027');
  expect(screen.getByLabelText('Vote end time')).toHaveProp('placeholder', '08:00');
  fireEvent.press(screen.getByTestId('meet-ballot-candidates'));
  fireEvent.press(await screen.findByTestId(`meet-ballot-candidate-${competitionExercise.group_exercise_id}`));
  fireEvent.press(screen.getByRole('button', { name: 'Done' }));
  expect(api.openMeetBallot).not.toHaveBeenCalled();
  fireEvent.press(screen.getByTestId('meet-open-vote'));
  expect(await screen.findByText('Voting open')).toBeTruthy();
  expect(api.setMeetSelection).toHaveBeenCalledWith('g1', 'm1', 1, {
    candidateIds: [competitionExercise.group_exercise_id], winnerCount: 1, cutoffAtMs: null, votesPerMember: null,
  });
  expect(api.openMeetBallot).toHaveBeenCalledWith('g1', 'm1', 2);
});

function openExerciseBallot() {
  const now = Date.now();
  return { version: 2, ballot: {
    round_id: 'round', winner_count: 1, cutoff_at_ms: now + 60_000, default_cutoff: false, opened_at_ms: now - 1000, closed_at_ms: null,
    no_votes: false, winner_ids: [], eligible: true, ranking: null,
    candidates: [
      { exercise_id: 'bench', name: 'Bench press', archived: false },
      { exercise_id: 'squat', name: 'Squat', archived: false },
      { exercise_id: 'row', name: 'Row', archived: true },
    ],
  } };
}

it.each([
  ['open', null, '16-01-2027', '09:30'],
  ['closed', 1799999900000, '15-01-2027', '08:15'],
] as const)('shows the right default vote end when a meet with a %s ballot moves', async (_state, closedAt, date, time) => {
  const selection = openExerciseBallot();
  api.getMeet.mockResolvedValue({ ...meetDetailFixture(), selection: { ...selection,
    ballot: { ...selection.ballot, default_cutoff: true, closed_at_ms: closedAt, cutoff_at_ms: 1800000900000, votes_per_member: 1 },
  } });
  renderWithTheme(<MeetScheduleRoute />);
  expect(await screen.findByLabelText('Vote end date')).toHaveProp('placeholder', '15-01-2027');
  expect(screen.getByLabelText('Vote end time')).toHaveProp('placeholder', closedAt === null ? '08:00' : '08:15');
  expect(screen.getByLabelText('Votes per member')).toBeDisabled();
  expect(screen.getByLabelText('Votes per member')).toHaveDisplayValue('1');

  fireEvent.changeText(screen.getByTestId('meet-form-date'), '16-01-2027');
  fireEvent.changeText(screen.getByTestId('meet-form-start'), '09:30');

  expect(screen.getByLabelText('Vote end date')).toHaveProp('placeholder', date);
  expect(screen.getByLabelText('Vote end time')).toHaveProp('placeholder', time);
});

it('renumbers every lower choice after removal and frees a slot when the vote limit is reached', async () => {
  const selection = openExerciseBallot();
  selection.ballot.candidates.push(
    { exercise_id: 'cable', name: 'Cable row', archived: false },
    { exercise_id: 'press', name: 'Overhead press', archived: false },
  );
  api.getMeet.mockResolvedValue({ ...meetDetailFixture(), selection: {
    ...selection, ballot: { ...selection.ballot, votes_per_member: 3 },
  } });
  await renderMeet();
  fireEvent.press(await screen.findByTestId('meet-tab-voting'));
  expect(await screen.findByText('Select your chosen exercises')).toBeOnTheScreen();

  const rankRow = (id: string) => within(screen.getByTestId(`meet-rank-${id}`));
  fireEvent.press(screen.getByRole('checkbox', { name: 'Squat', checked: false }));
  fireEvent.press(screen.getByRole('checkbox', { name: 'Bench press', checked: false }));
  fireEvent.press(screen.getByRole('checkbox', { name: 'Cable row', checked: false }));
  expect(rankRow('squat').getByText('1')).toBeOnTheScreen();
  expect(rankRow('bench').getByText('2')).toBeOnTheScreen();
  expect(rankRow('cable').getByText('3')).toBeOnTheScreen();
  expect(screen.getByLabelText('3 of 3 votes selected')).toBeOnTheScreen();
  expect(screen.getByRole('checkbox', { name: 'Overhead press' })).toBeDisabled();

  fireEvent.press(screen.getByRole('checkbox', { name: 'Squat, rank 1', checked: true }));
  expect(rankRow('squat').queryByText('1')).toBeNull();
  expect(rankRow('bench').getByText('1')).toBeOnTheScreen();
  expect(rankRow('cable').getByText('2')).toBeOnTheScreen();
  const press = screen.getByRole('checkbox', { name: 'Overhead press', checked: false });
  expect(press).toBeEnabled();
  fireEvent.press(press);
  expect(rankRow('press').getByText('3')).toBeOnTheScreen();
  expect(screen.queryByText('Your ranking')).toBeNull();
  expect(api.submitMeetBallot).not.toHaveBeenCalled();
});

it.each([
  ['empty', [], 'Only 0 of 2 votes will be cast. Your response is final.'],
  ['partial', ['squat'], 'Only 1 of 2 votes will be cast. Your response is final.'],
  ['full', ['squat', 'bench'], 'Your response is final.'],
] satisfies [string, string[], string][])('submits a %s ranking through the same action and warns about unused votes', async (_kind, choices, warning) => {
  const selection = openExerciseBallot();
  api.getMeet.mockResolvedValue({ ...meetDetailFixture(), selection });
  api.submitMeetBallot.mockResolvedValueOnce({ ...selection, ballot: { ...selection.ballot, ranking: choices } });
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  await renderMeet();
  fireEvent.press(await screen.findByTestId('meet-tab-voting'));
  const submit = await screen.findByTestId('meet-submit-vote');
  for (const choice of choices) fireEvent.press(screen.getByTestId(`meet-rank-${choice}`));
  expect(screen.queryByRole('button', { name: 'Abstain' })).toBeNull();
  expect(submit).toBeEnabled();
  fireEvent.press(submit);
  expect(api.submitMeetBallot).not.toHaveBeenCalled();
  expect(alert).toHaveBeenCalledWith('Submit your vote?', warning,
    [expect.objectContaining({ text: 'Keep editing', style: 'cancel' }), expect.objectContaining({ text: 'Submit vote' })]);
  await act(async () => alert.mock.calls.at(-1)![2]![1].onPress!());
  expect(api.submitMeetBallot).toHaveBeenCalledWith('g1', 'm1', 'round', choices);
});

it.each([['scheduling a meet', false], ['switching an existing meet', true]] as const)(
  'starts Voting with every active group exercise when %s', async (_action, existing) => {
    if (!existing) mockParams = { groupId: 'g1' };
    const catalogue = [
      { ...competitionExercise, group_exercise_id: 'bench' },
      { ...competitionExercise, group_exercise_id: 'squat' },
      { ...competitionExercise, group_exercise_id: 'row', archived_at_ms: 1700000000000 },
    ];
    api.listCompetitionExercises.mockResolvedValue({ contract_version: 4, exercises: catalogue });
    api.createMeet.mockResolvedValueOnce({ meet: meetFixture() });
    api.setMeetSelection.mockResolvedValueOnce({ version: 1, ballot: null });

    renderWithTheme(<MeetScheduleRoute />);
    if (!existing) fireEvent.changeText(await screen.findByTestId('meet-form-venue'), 'Gym');
    fireEvent.press(await screen.findByTestId('meet-selection-voting'));
    fireEvent.changeText(screen.getByLabelText('Votes per member'), '1');
    fireEvent.press(screen.getByTestId('meet-form-submit'));
    await waitFor(() => expect(mockRouter.replace).toHaveBeenCalledWith('/group/g1/meets/m1'));
    expect(api.setMeetSelection).toHaveBeenCalledWith('g1', 'm1', 0, {
      candidateIds: ['bench', 'squat'], winnerCount: 1, cutoffAtMs: null, votesPerMember: 1,
    });
  });

it('keeps the meet draft when votes per member exceeds the candidate count', async () => {
  mockParams = { groupId: 'g1' };
  renderWithTheme(<MeetScheduleRoute />);
  fireEvent.changeText(await screen.findByTestId('meet-form-venue'), 'Gym');
  fireEvent.press(screen.getByTestId('meet-selection-voting'));
  fireEvent.changeText(screen.getByLabelText('Votes per member'), '2');
  fireEvent.press(screen.getByTestId('meet-form-submit'));

  expect(await screen.findByText('Votes per member cannot exceed the number of candidates.')).toBeOnTheScreen();
  expect(screen.getByLabelText('Votes per member')).toHaveDisplayValue('2');
  expect(api.createMeet).not.toHaveBeenCalled();
});
