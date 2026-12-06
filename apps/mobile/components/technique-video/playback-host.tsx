import { usePathname } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { AppState, Keyboard, Platform, StyleSheet, View } from 'react-native';
import { FullWindowOverlay } from 'react-native-screens';

import { useAuth } from '@/src/auth';
import { isTechniquePlaybackRevoked, subscribeCompetitionCache } from '@/src/groups/cache';
import { GROUP_RESOURCE_POLL_INTERVAL_MS } from '@/src/groups/use-group-resource';
import { useTechniqueVideoLibrary } from '@/src/groups/use-technique-videos';
import { readSessionUserId } from '@/src/sync/sync-gate-decision';

import { supportsTechniqueVideo, TechniqueVideoContext, type TechniqueClip, type TechniqueVideoAccess } from './playback-context';
import { TechniqueVideoPlayer } from './player';
import { isTechniqueClip } from './youtube-embed';

type Selection = { clip: TechniqueClip; access?: TechniqueVideoAccess; userId: string | null; serial: number };

export function TechniqueVideoHost({ children }: { children: ReactNode }) {
  const { session } = useAuth();
  const userId = readSessionUserId(session);
  const [selection, setSelection] = useState<Selection | null>(null);
  const nextSerial = useRef(0);
  const [covers, setCovers] = useState(0);
  const current = selection?.userId === userId ? selection : null;
  if (selection && !current) setSelection(null);

  const play = useCallback((clip: TechniqueClip, access?: TechniqueVideoAccess) => {
    if (!supportsTechniqueVideo() || !isTechniqueClip(clip) || (access && !userId)) return;
    if (Platform.OS === 'android') Keyboard.dismiss();
    setSelection({ clip, access, userId, serial: ++nextSerial.current });
  }, [userId]);
  const stop = useCallback((groupId: string, clipId?: string) => {
    setSelection(previous => previous?.access?.groupId === groupId &&
      (clipId === undefined || previous.access.clipId === clipId) ? null : previous);
  }, []);
  const serial = current?.serial;
  const close = useCallback(() => {
    setSelection(previous => previous?.serial === serial ? null : previous);
  }, [serial]);
  const cover = useCallback(() => {
    setCovers(count => count + 1);
    return () => setCovers(count => count - 1);
  }, []);

  // The logger can regain native focus when Android leaves YouTube fullscreen.
  const blocksLoggerKeyboard = Platform.OS === 'android' && current !== null;
  const coversOverlays = covers > 0 || current !== null;
  const context = useMemo(() => ({ play, cover, stop, blocksLoggerKeyboard, coversOverlays }),
    [play, cover, stop, blocksLoggerKeyboard, coversOverlays]);
  const activeVideo = current ? <ActiveVideo key={current.serial} clip={current.clip}
    covered={covers > 0} close={close} /> : null;

  return (
    <TechniqueVideoContext.Provider value={context}>
      {children}
      {current?.access && userId ? (
        <VideoAccessGate key={current.serial} access={current.access} userId={userId} onRevoked={close}>
          {activeVideo}
        </VideoAccessGate>
      ) : activeVideo}
    </TechniqueVideoContext.Provider>
  );
}

function VideoAccessGate({ access, userId, children, onRevoked }: {
  access: TechniqueVideoAccess;
  userId: string;
  children: ReactNode;
  onRevoked: () => void;
}) {
  const library = useTechniqueVideoLibrary(access, userId, false);
  const accessRevoked = useSyncExternalStore(subscribeCompetitionCache, () => isTechniquePlaybackRevoked(userId, access, access.clipId));
  const { refresh } = library;
  useEffect(() => {
    void refresh();
    const app = AppState.addEventListener('change', state => {
      if (state === 'active') void refresh();
    });
    const interval = setInterval(() => void refresh(), GROUP_RESOURCE_POLL_INTERVAL_MS);
    return () => {
      app.remove();
      clearInterval(interval);
    };
  }, [refresh]);

  const confirmed = library.dataReadEpoch >= 0;
  const clipExists = library.data?.clips.some(clip => clip.id === access.clipId);
  const rejected = library.error?.invalidPayload || library.error?.code === 'UPDATE_REQUIRED';
  const revoked = accessRevoked || library.lostAccess || library.offline || rejected || (confirmed && !clipExists);
  const [started, setStarted] = useState(false);
  const canStart = confirmed && Boolean(clipExists);
  const cannotStart = !started && !confirmed && Boolean(library.error);
  if (canStart && !revoked && !started) setStarted(true);
  useEffect(() => {
    if (revoked || cannotStart) onRevoked();
  }, [revoked, cannotStart, onRevoked]);
  return (started || canStart) && !revoked ? children : null;
}

const subscribeToAppState = (onChange: () => void) => {
  const subscription = AppState.addEventListener('change', onChange);
  return () => subscription.remove();
};
// iOS briefly becomes inactive when transitioning between native players.
const isAppVisible = () => AppState.currentState === 'active' || AppState.currentState === 'inactive';

const NATIVE_MODAL_PATH = /^\/session\/[^/]+\/add-exercise$/;

function ActiveVideo({ clip, covered, close }: {
  clip: TechniqueClip;
  covered: boolean;
  close: () => void;
}) {
  const path = usePathname();
  const appVisible = useSyncExternalStore(subscribeToAppState, isAppVisible);
  const player = <TechniqueVideoPlayer clip={clip}
    covered={covered || !appVisible || NATIVE_MODAL_PATH.test(path)} onClose={close} />;
  if (Platform.OS === 'ios') {
    return <FullWindowOverlay unstable_accessibilityContainerViewIsModal={false}>{player}</FullWindowOverlay>;
  }
  // Android's WebChromeClient puts its fullscreen view above the Activity.
  return <View pointerEvents="box-none" style={styles.androidOverlay}>{player}</View>;
}

const styles = StyleSheet.create({
  androidOverlay: { ...StyleSheet.absoluteFill, zIndex: 1 },
});
