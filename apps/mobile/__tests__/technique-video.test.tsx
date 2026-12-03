import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { AppState, BackHandler, Dimensions, Keyboard, Linking, Platform, Pressable, StyleSheet, View, type AppStateStatus } from 'react-native';

import { SetLogger } from '@/components/exercise-page/set-logger';
import { TimerFocus } from '@/components/session-recorder/timer-focus';
import { TechniqueVideoHost } from '@/components/technique-video/playback-host';
import { useTechniqueVideo, useTechniqueVideoCover, type TechniqueVideoAccess } from '@/components/technique-video/playback-context';
import { isTechniqueClip, readEmbedMessage, youtubeHtml } from '@/components/technique-video/youtube-embed';
import { groupCacheKeys, retireForbiddenGroupResource } from '@/src/groups/cache';

let mockUserId = 'first';
let mockPath = '/train';
const mockInject = jest.fn();
const mockVideoUnmount = jest.fn();
const mockRefresh = jest.fn(async () => undefined);
const mockAccessResult = () => ({
  data: { clips: [{ id: 'shared' }] as { id: string }[] },
  dataReadEpoch: -1, lostAccess: false, offline: false, error: null,
  refresh: mockRefresh,
});
let mockAccess = mockAccessResult();

jest.mock('@/src/auth', () => ({ useAuth: () => ({ session: { user: { id: mockUserId } } }) }));
jest.mock('expo-application', () => ({ applicationId: 'com.dinoderek.mobile' }));
jest.mock('@/src/utils/isDevMode', () => ({ isDevMode: () => false }));
jest.mock('@/src/groups/use-technique-videos', () => ({
  useTechniqueVideoLibrary: () => mockAccess,
}));
jest.mock('expo-router', () => ({ usePathname: () => mockPath }));
jest.mock('react-native-screens', () => ({
  FullWindowOverlay: jest.requireActual('react-native').View,
}));
jest.mock('react-native-webview', () => {
  const React = jest.requireActual('react');
  const { View: NativeView } = jest.requireActual('react-native');
  return {
    WebView: ({ ref, ...props }: Record<string, unknown>) => {
      React.useImperativeHandle(ref, () => ({ injectJavaScript: mockInject }));
      React.useEffect(() => mockVideoUnmount, []);
      return <NativeView {...props} />;
    },
  };
});

const clip = { videoId: 'M7lc1UVf-VE', startSeconds: 5, endSeconds: 60 };

function Caller({ covered = false, access }: { covered?: boolean; access?: TechniqueVideoAccess }) {
  const video = useTechniqueVideo();
  useTechniqueVideoCover(covered);
  return <Pressable accessibilityLabel="Play fixture" onPress={() => video?.play(clip, access)} />;
}

function Fixture({ covered = false }: { covered?: boolean }) {
  return <TechniqueVideoHost><View><Caller covered={covered} /></View></TechniqueVideoHost>;
}

function ready() {
  fireEvent.press(screen.getByLabelText('Play fixture'));
  fireEvent(screen.getByTestId('technique-video-embed'), 'message', {
    nativeEvent: { data: JSON.stringify({ kind: 'ready' }) },
  });
}

it('keeps the Android embed when returning from native fullscreen and closes it with Back', () => {
  jest.replaceProperty(Platform, 'OS', 'android');
  jest.useFakeTimers();
  const back = jest.spyOn(BackHandler, 'addEventListener').mockReturnValue({ remove: jest.fn() });
  const dismissKeyboard = jest.spyOn(Keyboard, 'dismiss');
  render(
    <TechniqueVideoHost>
      <Caller />
      <SetLogger
        loadContext={{ policy: 'personal', bodyweightContribution: 0, loadInputMode: 'total_load' }}
        number={3} weightValue="82.5" repsValue="5" setType="rir_1"
        onChangeWeight={jest.fn()} onChangeReps={jest.fn()} onCycleEffort={jest.fn()}
        onOpenEffort={jest.fn()} onCommit={jest.fn()}
      />
    </TechniqueVideoHost>,
  );
  ready();
  expect(dismissKeyboard).toHaveBeenCalledTimes(1);
  expect(screen.getByTestId('exercise-set-logger-weight')).toHaveProp('showSoftInputOnFocus', false);
  const embed = screen.getByTestId('technique-video-embed');
  expect(embed.props.source.html).toContain('playsinline:1');
  const pressBack = () => back.mock.calls.at(-1)?.[1]({ type: 'hardwareBackPress', timeStamp: Date.now() });
  present('fullscreen');
  act(() => { pressBack(); });
  expect(mockInject).toHaveBeenLastCalledWith('document.exitFullscreen?.(); true;');
  present('inline');
  act(() => { jest.advanceTimersByTime(1501); });
  expect(screen.getByTestId('technique-video-embed')).toBe(embed);
  expect(screen.getByTestId('exercise-set-logger-reps')).toHaveProp('showSoftInputOnFocus', false);
  act(() => { pressBack(); });
  expect(screen.queryByTestId('technique-video-embed')).toBeNull();
  expect(screen.getByTestId('exercise-set-logger-reps')).toHaveProp('showSoftInputOnFocus', true);
  expect(screen.getByTestId('exercise-set-logger-reps')).toHaveProp('value', '5');
});

function present(mode: string) {
  const embed = screen.getByTestId('technique-video-embed', { includeHiddenElements: true });
  fireEvent(embed, 'message', { nativeEvent: { data: JSON.stringify({ kind: 'presentation', value: mode }) } });
}

beforeEach(() => {
  mockUserId = 'first';
  mockPath = '/train';
  mockInject.mockClear();
  mockVideoUnmount.mockClear();
  mockRefresh.mockClear();
  mockAccess = mockAccessResult();
  jest.replaceProperty(AppState, 'currentState', 'active');
});

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

it('keeps the same player through tabs and clears it when the signed-in account changes', () => {
  const app = render(<Fixture />);
  ready();
  mockPath = '/today';
  app.rerender(<Fixture />);
  expect(screen.getByTestId('technique-video-embed')).toBeVisible();
  expect(mockVideoUnmount).not.toHaveBeenCalled();

  mockUserId = 'second';
  app.rerender(<Fixture />);
  expect(screen.queryByTestId('technique-video-embed')).toBeNull();
  expect(mockVideoUnmount).toHaveBeenCalledTimes(1);
});

it('confirms a shared clip before playback and stops it when a fresh list removes the share', () => {
  const tree = () => <TechniqueVideoHost><Caller access={{ groupId: 'group', exerciseId: 'bench', clipId: 'shared' }} /></TechniqueVideoHost>;
  const app = render(tree());
  fireEvent.press(screen.getByLabelText('Play fixture'));
  expect(mockRefresh).toHaveBeenCalledTimes(1);
  expect(screen.queryByTestId('technique-video-embed')).toBeNull();

  mockAccess = { ...mockAccess, dataReadEpoch: 0 };
  app.rerender(tree());
  expect(screen.getByTestId('technique-video-embed')).toBeVisible();

  mockAccess = { ...mockAccess, data: { clips: [] } };
  app.rerender(tree());
  expect(screen.queryByTestId('technique-video-embed')).toBeNull();
  expect(mockVideoUnmount).toHaveBeenCalledTimes(1);
});

it('closes shared playback when another screen learns that the library is no longer available', () => {
  const access = { groupId: 'group-revoked', exerciseId: 'bench', clipId: 'shared' };
  mockAccess = { ...mockAccess, dataReadEpoch: 0 };
  render(<TechniqueVideoHost><Caller access={access} /></TechniqueVideoHost>);
  fireEvent.press(screen.getByLabelText('Play fixture'));
  expect(screen.getByTestId('technique-video-embed')).toBeVisible();

  act(() => retireForbiddenGroupResource(mockUserId, groupCacheKeys.techniqueVideos(access.groupId, access.exerciseId)));
  expect(screen.queryByTestId('technique-video-embed')).toBeNull();
  expect(mockVideoUnmount).toHaveBeenCalledTimes(1);
});

it('pauses when covered and waits for a deliberate resume without recreating WebKit', () => {
  const app = render(<Fixture />);
  ready();
  expect(mockInject).toHaveBeenLastCalledWith('window.bogaVideoVisible(true); true;');
  app.rerender(<Fixture covered />);
  expect(screen.queryByTestId('technique-video-embed')).toBeNull();
  expect(mockInject).toHaveBeenLastCalledWith('window.bogaVideoVisible(false); true;');

  app.rerender(<Fixture />);
  fireEvent.press(screen.getByText('Resume video'));
  expect(mockInject).toHaveBeenLastCalledWith('window.bogaVideoVisible(true); true;');
  expect(mockVideoUnmount).not.toHaveBeenCalled();
  fireEvent.press(screen.getByLabelText('Close video'));
  expect(mockVideoUnmount).toHaveBeenCalledTimes(1);
});

it('keeps the embed hidden through a Picture in Picture restore and preserves native playback', () => {
  jest.useFakeTimers();
  render(<Fixture />);
  ready();
  present('fullscreen');
  present('picture-in-picture');
  mockInject.mockClear();

  present('inline');
  expect(screen.queryByLabelText('Close video')).toBeNull();
  expect(screen.queryByText('Resume video')).toBeNull();
  present('fullscreen');
  act(() => jest.runOnlyPendingTimers());
  expect(screen.getByTestId('technique-video-embed')).toBeVisible();
  expect(mockInject).not.toHaveBeenCalled();
  expect(mockVideoUnmount).not.toHaveBeenCalled();
});

it.each(['fullscreen', 'picture-in-picture'])('removes the player after a settled exit from %s', mode => {
  jest.useFakeTimers();
  render(<Fixture />);
  ready();
  present(mode);
  present('inline');
  expect(screen.queryByLabelText('Close video')).toBeNull();
  act(() => jest.runOnlyPendingTimers());
  expect(screen.queryByTestId('technique-video-embed', { includeHiddenElements: true })).toBeNull();
  expect(mockVideoUnmount).toHaveBeenCalledTimes(1);
});

it('allows resuming a Picture in Picture clip after a sheet interrupted it', () => {
  const app = render(<Fixture />);
  ready();
  present('fullscreen');
  present('picture-in-picture');
  app.rerender(<Fixture covered />);
  expect(mockInject).toHaveBeenLastCalledWith('window.bogaVideoVisible(false); true;');
  expect(screen.queryByText('Resume video')).toBeNull();
  app.rerender(<Fixture />);
  fireEvent.press(screen.getByText('Resume video'));
  expect(mockInject).toHaveBeenLastCalledWith('window.bogaVideoVisible(true); true;');
  expect(mockVideoUnmount).not.toHaveBeenCalled();
});

it('keeps iOS recovery actions when the WebView fails during fullscreen', () => {
  jest.useFakeTimers();
  render(<Fixture />);
  ready();
  present('fullscreen');
  fireEvent(screen.getByTestId('technique-video-embed'), 'contentProcessDidTerminate');
  present('inline');
  act(() => jest.advanceTimersByTime(1501));
  expect(screen.getByText('Could not load the video')).toBeVisible();
  expect(screen.getByText('Open in YouTube')).toBeVisible();
  fireEvent.press(screen.getByText('Retry'));
  expect(screen.getByTestId('technique-video-embed')).toBeVisible();
});

it('limits Android navigation when WebView omits the frame flag', () => {
  jest.replaceProperty(Platform, 'OS', 'android');
  render(<Fixture />);
  ready();
  const allows = screen.getByTestId('technique-video-embed').props.onShouldStartLoadWithRequest;
  expect(allows({ url: 'https://example.test/' })).toBe(false);
  expect(allows({ url: 'https://www.youtube.com/embed/M7lc1UVf-VE?enablejsapi=1' })).toBe(true);
});

it('keeps a new selection when the previous player was waiting for iOS to finish closing', () => {
  jest.useFakeTimers();
  render(<Fixture />);
  ready();
  present('picture-in-picture');
  present('inline');
  ready();
  act(() => jest.runOnlyPendingTimers());
  expect(screen.getByTestId('technique-video-surface')).toBeVisible();
  expect(mockVideoUnmount).toHaveBeenCalledTimes(1);
});

it('loads the embed on a fullscreen surface and ignores an initial inline event', () => {
  jest.useFakeTimers();
  render(<Fixture />);
  ready();
  present('inline');
  act(() => jest.runOnlyPendingTimers());
  const { width, height } = Dimensions.get('window');
  expect(screen.getByTestId('technique-video-viewport')).toHaveStyle({ width, height });
  expect(screen.getByTestId('technique-video-surface')).toHaveStyle(StyleSheet.absoluteFill);
  const embed = screen.getByTestId('technique-video-embed');
  expect(embed).toHaveProp('allowsInlineMediaPlayback', false);
  expect(embed.props.source.html).toContain('playsinline:0');
});

it('offers the selected start time in the YouTube handoff after an embed restriction', () => {
  const openUrl = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
  render(<Fixture />);
  ready();
  fireEvent(screen.getByTestId('technique-video-embed'), 'message', {
    nativeEvent: { data: JSON.stringify({ kind: 'error', value: 150 }) },
  });
  expect(screen.getByText('This video can’t play in BoGa')).toBeVisible();
  fireEvent.press(screen.getByText('Open in YouTube'));
  expect(openUrl).toHaveBeenCalledWith('https://www.youtube.com/watch?v=M7lc1UVf-VE&t=5s');
});

it('pauses in the background and when a native route covers the player', () => {
  let appStateChange: ((state: AppStateStatus) => void) | undefined;
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, listener) => {
    appStateChange = listener;
    return { remove: jest.fn() };
  });
  const app = render(<Fixture />);
  ready();
  act(() => {
    AppState.currentState = 'inactive';
    appStateChange?.('inactive');
  });
  expect(mockInject).toHaveBeenLastCalledWith('window.bogaVideoVisible(true); true;');
  act(() => {
    AppState.currentState = 'background';
    appStateChange?.('background');
  });
  expect(mockInject).toHaveBeenLastCalledWith('window.bogaVideoVisible(false); true;');
  act(() => {
    AppState.currentState = 'active';
    appStateChange?.('active');
  });
  fireEvent.press(screen.getByText('Resume video'));

  mockPath = '/session/active/add-exercise';
  app.rerender(<Fixture />);
  expect(mockInject).toHaveBeenLastCalledWith('window.bogaVideoVisible(false); true;');
  expect(screen.queryByText('Resume video')).toBeNull();
  mockPath = '/train';
  app.rerender(<Fixture />);
  expect(screen.getByText('Resume video')).toBeVisible();
  expect(mockVideoUnmount).not.toHaveBeenCalled();
});

it('pauses playback while the fullscreen rest timer covers the workout', () => {
  render(
    <TechniqueVideoHost>
      <Caller />
      <TimerFocus
        onAdjust={jest.fn()}
        onPrimary={jest.fn()}
        onReset={jest.fn()}
        view={{ mode: 'rest', status: 'running', sessionId: 'session', durationSec: 60, remainingSec: 12, formatted: '0:12' }}
      />
    </TechniqueVideoHost>,
  );
  ready();
  fireEvent.press(screen.getByLabelText('Expand rest timer'));
  expect(mockInject).toHaveBeenLastCalledWith('window.bogaVideoVisible(false); true;');
  fireEvent.press(screen.getByLabelText('Collapse rest timer'));
  expect(screen.getByText('Resume video')).toBeVisible();
});

it('passes only the validated YouTube fields through to the embed', () => {
  expect(isTechniqueClip(clip)).toBe(true);
  expect(isTechniqueClip({ ...clip, videoId: clip.videoId + '\n' })).toBe(false);
  expect(isTechniqueClip({ ...clip, startSeconds: 5.1 })).toBe(false);
  expect(isTechniqueClip({ ...clip, endSeconds: 5 })).toBe(false);
  const clipWithScope = { ...clip, groupId: 'private-scope' };
  const html = youtubeHtml('https://com.dinoderek.mobile', clipWithScope);
  expect(html).toContain(JSON.stringify(clip));
  expect(html).not.toContain('private-scope');
  expect(readEmbedMessage('garbage')).toBeNull();
  expect(readEmbedMessage('{"kind":"error","value":"150"}')).toBeNull();
  expect(readEmbedMessage('{"kind":"presentation","value":true}')).toBeNull();
  expect(readEmbedMessage('{"kind":"presentation","value":"picture-in-picture"}')).toEqual({
    kind: 'presentation', mode: 'picture-in-picture',
  });
});
