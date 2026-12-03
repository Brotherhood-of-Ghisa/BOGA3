import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { useEffect as mockUseEffect, useState } from 'react';
import { Pressable } from 'react-native';

import { AddTechniqueVideoSheet } from '@/components/groups/add-technique-video-sheet';
import { GroupTechniqueVideoLibrary } from '@/components/groups/group-technique-video-library';
import { TechniqueVideoSettingRow } from '@/components/groups/technique-video-settings';
import { useLoggerTechniqueVideos } from '@/components/technique-video/logger-video-library';
import { TechniqueVideoContext } from '@/components/technique-video/playback-context';
import { exerciseGroupLinkId } from '@/src/data/exercise-group-links';
import { exerciseDefinitions, exerciseGroupLinks } from '@/src/data/schema';
import { GroupApiError, addTechniqueVideo, getTechniqueVideoSettings, listTechniqueVideos, setTechniqueVideoSettings,
  voteOnTechniqueVideo } from '@/src/groups/api';
import { forgetGroupCacheMemory, groupCacheKeys, writeGroupCache } from '@/src/groups/cache';
import type { GroupTechniqueLibrary, TechniqueVideoSettings } from '@/src/groups/technique-video-wire';

import { createInMemoryDatabase, type InMemoryDatabaseFixture } from './helpers/in-memory-db';
import { waitForGone } from './helpers/wait-for-gone';

let mockDatabase: InMemoryDatabaseFixture;
jest.mock('@/src/data/bootstrap', () => ({
  bootstrapLocalDataLayer: () => Promise.resolve(mockDatabase.database),
}));
jest.mock('@react-native-community/netinfo', () => ({
  __esModule: true,
  default: { addEventListener: () => () => undefined },
}));
jest.mock('expo-router', () => ({
  useFocusEffect: (effect: () => void | (() => void)) => mockUseEffect(effect, [effect]),
}));
jest.mock('@/src/groups/api', () => ({
  ...jest.requireActual('@/src/groups/api'),
  getTechniqueVideoSettings: jest.fn(),
  setTechniqueVideoSettings: jest.fn(),
  addTechniqueVideo: jest.fn(),
  listTechniqueVideos: jest.fn(),
  voteOnTechniqueVideo: jest.fn(),
}));

const target = { groupId: 'technique-ui-group', exerciseId: 'bench' };
const userId = 'technique-ui-user';
const setting: TechniqueVideoSettings = {
  contract_version: 4, group_id: target.groupId, group_name: 'Garage Gym', enabled: true, contribution_cap: 5,
};
const library: GroupTechniqueLibrary = {
  contract_version: 4, group_id: target.groupId, exercise_id: target.exerciseId, archived: false,
  clips: [{
    id: 'clip', youtube_id: 'M7lc1UVf-VE', start_seconds: 5, end_seconds: 20, title: 'Bench setup',
    shared_by: { user_id: 'sharer', username: 'Alex' }, can_remove: false, up_count: 1, down_count: 0, my_vote: 'up',
  }],
};

beforeEach(() => {
  jest.clearAllMocks();
  forgetGroupCacheMemory();
  mockDatabase = createInMemoryDatabase();
  jest.mocked(getTechniqueVideoSettings).mockResolvedValue(setting);
  jest.mocked(listTechniqueVideos).mockResolvedValue(library);
});
afterEach(() => mockDatabase.close());

it('lets a group manager enable technique videos with only an on/off switch', async () => {
  jest.mocked(getTechniqueVideoSettings).mockResolvedValue({ ...setting, enabled: false });
  jest.mocked(setTechniqueVideoSettings).mockImplementation(async () => {
    jest.mocked(getTechniqueVideoSettings).mockResolvedValue(setting);
    return setting;
  });
  render(<TechniqueVideoSettingRow groupId={target.groupId} userId={userId} />);
  const toggle = await screen.findByRole('switch', { name: 'Technique videos', checked: false });
  await act(async () => { fireEvent.press(toggle); });
  await screen.findByRole('switch', { name: 'Technique videos', checked: true });
  expect(setTechniqueVideoSettings).toHaveBeenCalledWith(target.groupId, true);
  expect(screen.queryByText('Videos per member per exercise')).toBeNull();
});

it('opens and clears a selected vote using the confirmed ranking', async () => {
  const play = jest.fn();
  const unvoted = { ...library.clips[0], up_count: 0, my_vote: null };
  jest.mocked(voteOnTechniqueVideo).mockImplementation(async () => {
    jest.mocked(listTechniqueVideos).mockResolvedValue({ ...library, clips: [unvoted] });
    return { contract_version: 4, group_id: target.groupId, exercise_id: target.exerciseId, clip: unvoted };
  });
  render(
    <TechniqueVideoContext.Provider value={{ play, cover: () => () => undefined }}>
      <GroupTechniqueVideoLibrary target={target} userId={userId} />
    </TechniqueVideoContext.Provider>,
  );
  fireEvent.press(await screen.findByTestId('technique-clip-clip'));
  expect(play).toHaveBeenCalledWith({ videoId: 'M7lc1UVf-VE', startSeconds: 5, endSeconds: 20 },
    { ...target, clipId: 'clip' });
  const vote = screen.getByRole('button', { name: 'Upvote Bench setup, 1', selected: true });
  await act(async () => { fireEvent.press(vote); });
  expect(await screen.findByRole('button', { name: 'Upvote Bench setup, 0' })).toBeEnabled();
  expect(voteOnTechniqueVideo).toHaveBeenCalledWith(target, 'clip', null);
});

it('keeps cached counts visible and disables playback and writes after a network failure', async () => {
  writeGroupCache(mockDatabase.database,{
    cacheKey: groupCacheKeys.techniqueVideos(target.groupId,target.exerciseId), userId,
    payload: library, fetchedAtMs: Date.now(),
  });
  jest.mocked(listTechniqueVideos).mockRejectedValue(new GroupApiError('NETWORK', 'Offline'));
  const play = jest.fn();
  render(
    <TechniqueVideoContext.Provider value={{ play, cover: () => () => undefined }}>
      <GroupTechniqueVideoLibrary target={target} userId={userId} />
    </TechniqueVideoContext.Provider>,
  );
  await screen.findByText('Offline · saved votes');
  expect(screen.getByRole('button', { name: 'Upvote Bench setup, 1' })).toBeDisabled();
  fireEvent.press(screen.getByTestId('technique-clip-clip'));
  expect(play).not.toHaveBeenCalled();
  expect(screen.queryByTestId('technique-video-add')).toBeNull();
});

it('blocks another vote when the server accepts a vote but the ranking refresh fails', async () => {
  jest.mocked(voteOnTechniqueVideo).mockImplementation(async () => {
    jest.mocked(listTechniqueVideos).mockRejectedValue(new GroupApiError('INTERNAL', 'Read failed'));
    return { contract_version: 4, group_id: target.groupId, exercise_id: target.exerciseId,
      clip: { ...library.clips[0], up_count: 0, my_vote: null } };
  });
  render(<GroupTechniqueVideoLibrary target={target} userId={userId} />);
  fireEvent.press(await screen.findByRole('button', { name: 'Upvote Bench setup, 1' }));
  await screen.findByRole('button', { name: 'Retry' });
  expect(screen.getByRole('button', { name: 'Upvote Bench setup, 1' })).toBeDisabled();
});

it('hides cached clips when the online read refuses library access', async () => {
  writeGroupCache(mockDatabase.database,{
    cacheKey: groupCacheKeys.techniqueVideos(target.groupId,target.exerciseId), userId,
    payload: library, fetchedAtMs: Date.now(),
  });
  let reject!: (error: Error) => void;
  jest.mocked(listTechniqueVideos).mockImplementation(() => new Promise((_resolve, fail) => { reject = fail; }));
  render(<GroupTechniqueVideoLibrary target={target} userId={userId} />);
  await screen.findByText('Bench setup');
  await waitFor(() => expect(listTechniqueVideos).toHaveBeenCalledWith(target));
  await act(async () => { reject(new GroupApiError('FORBIDDEN', 'Technique videos are turned off')); });
  await waitForGone(() => screen.queryByText('Bench setup'));
});

it('uses the copied timestamp and retains the form after validation and duplicate failures', async () => {
  const onSaved = jest.fn();
  const lookup = jest.spyOn(global, 'fetch').mockRejectedValue(new Error('No metadata'));
  jest.mocked(addTechniqueVideo).mockRejectedValue(new GroupApiError('DUPLICATE', 'This clip is already shared'));
  try {
    render(<AddTechniqueVideoSheet target={target} offline={false} onClose={jest.fn()} onSaved={onSaved} />);
    const link = 'https://youtu.be/M7lc1UVf-VE?t=1m30s';
    fireEvent.changeText(screen.getByTestId('technique-video-link'), link);
    expect(screen.getByTestId('technique-video-start')).toHaveProp('value', '90');
    fireEvent.changeText(screen.getByTestId('technique-video-end'), '89');
    fireEvent.press(screen.getByTestId('technique-video-add-save'));
    expect(screen.getByText('Enter an end time after the start time.')).toBeVisible();
    expect(addTechniqueVideo).not.toHaveBeenCalled();
    fireEvent.changeText(screen.getByTestId('technique-video-end'), '1:40');
    await act(async () => { fireEvent.press(screen.getByTestId('technique-video-add-save')); });
    expect(await screen.findByText('This clip is already shared')).toBeVisible();
    expect(screen.getByTestId('technique-video-link')).toHaveProp('value', link);
    expect(addTechniqueVideo).toHaveBeenCalledWith(target, { videoId: 'M7lc1UVf-VE', startSeconds: 90, endSeconds: 100 }, null);
    expect(onSaved).not.toHaveBeenCalled();
  } finally {
    lookup.mockRestore();
  }
});

function LoggerChooser() {
  const [sheet, setSheet] = useState<'options' | 'video' | null>('options');
  const videos = useLoggerTechniqueVideos('real-session', {
    userId, exerciseId: 'personal-bench', visible: sheet === 'video',
    open: () => setSheet('video'), dismiss: () => setSheet(null),
  });
  return (
    <>
      {sheet === 'options' && videos.onOpen ? <Pressable accessibilityLabel="Open videos" onPress={videos.onOpen} /> : null}
      {sheet === null ? <Pressable accessibilityLabel="Options dismissed" onPress={videos.onOptionsDismissed} /> : null}
      {videos.sheet}
    </>
  );
}

it('loads only enabled groups linked to the current exercise and groups the ranked clips alphabetically', async () => {
  mockDatabase.database.insert(exerciseDefinitions).values({ id: 'personal-bench', name: 'Bench press' }).run();
  const groups = [
    { id: 'a', name: 'Zulu Gym', enabled: true },
    { id: 'z', name: 'Alpha Gym', enabled: true },
    { id: 'off', name: 'Hidden Gym', enabled: false },
  ];
  const now = new Date();
  mockDatabase.database.insert(exerciseGroupLinks).values(groups.map(group => ({
    id: exerciseGroupLinkId(group.id, 'personal-bench'), exerciseDefinitionId: 'personal-bench', groupId: group.id,
    groupExerciseId: 'bench', createdAt: now, updatedAt: now,
  }))).run();
  jest.mocked(getTechniqueVideoSettings).mockImplementation(async groupId => {
    const group = groups.find(candidate => candidate.id === groupId)!;
    return { ...setting, group_id: groupId, group_name: group.name, enabled: group.enabled };
  });
  jest.mocked(listTechniqueVideos).mockImplementation(async ({ groupId }) => ({
    ...library, group_id: groupId, clips: [{ ...library.clips[0], id: groupId }],
  }));
  render(
    <TechniqueVideoContext.Provider value={{ play: jest.fn(), cover: () => () => undefined }}>
      <LoggerChooser />
    </TechniqueVideoContext.Provider>,
  );
  fireEvent.press(await screen.findByLabelText('Open videos'));
  fireEvent.press(screen.getByLabelText('Options dismissed'));
  await screen.findByTestId('technique-clip-a');
  await screen.findByTestId('technique-clip-z');
  expect(screen.getAllByRole('header').map(header => header.props.children)).toEqual([
    'Technique videos', 'Alpha Gym', 'Zulu Gym',
  ]);
  expect(listTechniqueVideos).not.toHaveBeenCalledWith({ groupId: 'off', exerciseId: 'bench' });
});
