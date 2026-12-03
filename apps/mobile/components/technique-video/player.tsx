import { applicationId } from 'expo-application';
import { useEffect, useMemo, useRef, useState } from 'react';
import { BackHandler, Linking, Platform, StyleSheet, View, useWindowDimensions } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { WebView, type WebViewMessageEvent } from 'react-native-webview';

import { IconButton } from '@/components/ui/icon-button';
import { ListRow } from '@/components/ui/list-row';
import { Notice } from '@/components/ui/notice';
import { Screen } from '@/components/ui/screen';
import { makeStyles } from '@/components/ui/theme-context';
import { uiGeometry, uiSpace } from '@/components/ui/tokens';
import { isDevMode } from '@/src/utils/isDevMode';

import type { TechniqueClip } from './playback-context';
import { readEmbedMessage, youtubeHtml, youtubePresentationObserver, youtubeWatchUrl, type VideoPresentation } from './youtube-embed';

type PlayerProps = {
  clip: TechniqueClip;
  covered: boolean;
  onClose: () => void;
};

const IDENTITY = `https://${applicationId}`;
// Restoring fullscreen can briefly report inline during the native animation.
const NATIVE_RETURN_GRACE_MS = 1500;

export function TechniqueVideoPlayer(props: PlayerProps) {
  const [attempt, setAttempt] = useState(0);
  return <YoutubePlayer key={attempt} {...props} retry={() => setAttempt(attempt + 1)} />;
}

function YoutubePlayer({ clip, covered, onClose, retry }: PlayerProps & { retry: () => void }) {
  const styles = useStyles();
  const { width, height } = useWindowDimensions();
  const web = useRef<WebView<unknown>>(null);
  const [ready, setReady] = useState(false);
  const [interrupted, setInterrupted] = useState(false);
  const [failure, setFailure] = useState<number | 'network' | null>(null);
  const [presentation, setPresentation] = useState<VideoPresentation | 'opening'>('opening');
  const [handoffFailed, setHandoffFailed] = useState(false);
  if (covered && ready && !interrupted) setInterrupted(true);
  const canPlay = !covered && !interrupted && failure === null;
  const opening = presentation === 'opening';
  const android = Platform.OS === 'android';
  const leavingNative = !android && presentation === 'inline';
  const interactive = canPlay && (android || opening || presentation === 'fullscreen');
  const showStatus = !covered && (failure !== null || (interrupted && !leavingNative));
  const source = useMemo(() => ({ html: youtubeHtml(IDENTITY, clip, android), baseUrl: IDENTITY }), [clip, android]);

  useEffect(() => {
    if (!leavingNative || failure !== null) return;
    const timeout = setTimeout(onClose, NATIVE_RETURN_GRACE_MS);
    return () => clearTimeout(timeout);
  }, [leavingNative, failure, onClose]);

  useAndroidVideoBack(android && !covered, presentation === 'fullscreen', web, onClose);

  useEffect(() => {
    if (ready) web.current?.injectJavaScript(`window.bogaVideoVisible(${canPlay}); true;`);
  }, [ready, canPlay]);

  useEffect(() => {
    if (ready || !canPlay) return;
    const timeout = setTimeout(() => setFailure('network'), 15_000);
    return () => clearTimeout(timeout);
  }, [ready, canPlay]);

  const onMessage = ({ nativeEvent }: WebViewMessageEvent) => {
    if (isDevMode()) console.info('[Technique video]', nativeEvent.data);
    const message = readEmbedMessage(nativeEvent.data);
    switch (message?.kind) {
      case 'ready': setReady(true); break;
      case 'error': setFailure(message.code); break;
      case 'network': setFailure('network'); break;
      case 'presentation':
        setPresentation(previous => previous === 'opening' && message.mode === 'inline' ? previous : message.mode);
        break;
    }
  };

  const openInYouTube = () =>
    void Linking.openURL(youtubeWatchUrl(clip)).catch(() => setHandoffFailed(true));

  return (
    <View pointerEvents="box-none" style={[styles.overlay, { width, height }]} testID="technique-video-viewport">
      {/* The same WebView stays attached while iOS moves between native presentations. */}
      <View
        accessibilityViewIsModal={interactive && opening}
        accessibilityElementsHidden={!interactive}
        importantForAccessibility={interactive ? 'auto' : 'no-hide-descendants'}
        pointerEvents={interactive ? 'auto' : 'none'}
        style={[styles.surface, !interactive ? styles.hidden : null]}
        testID="technique-video-surface">
        <Screen>
          <SafeAreaView style={styles.safeArea}>
            <CloseVideo onPress={onClose} />
            <WebView
              allowsInlineMediaPlayback={android}
              allowsFullscreenVideo
              injectedJavaScriptBeforeContentLoaded={youtubePresentationObserver}
              injectedJavaScriptBeforeContentLoadedForMainFrameOnly={false}
              mediaPlaybackRequiresUserAction={false}
              onContentProcessDidTerminate={() => setFailure('network')}
              onRenderProcessGone={() => setFailure('network')}
              onError={() => setFailure('network')}
              onMessage={onMessage}
              onOpenWindow={({ nativeEvent }) => {
                if (nativeEvent.targetUrl.startsWith('https://')) {
                  void Linking.openURL(nativeEvent.targetUrl).catch(() => {});
                }
              }}
              onShouldStartLoadWithRequest={request => allowsVideoNavigation(request, clip.videoId, android)}
              originWhitelist={['*']}
              ref={web}
              scrollEnabled={false}
              source={source}
              style={styles.web}
              testID="technique-video-embed"
            />
          </SafeAreaView>
        </Screen>
      </View>
      {showStatus ? (
        <Screen style={styles.surface}>
          <SafeAreaView accessibilityViewIsModal style={styles.safeArea} testID="technique-video-status">
            <CloseVideo onPress={onClose} />
            <View style={styles.actions}>
              {failure === null ? (
                <ListRow label="Resume video" onPress={() => setInterrupted(false)} testID="technique-video-resume" />
              ) : (
                <>
                  <Notice
                    live
                    message={failure === 'network' ? 'Could not load the video' : 'This video can’t play in BoGa'}
                    testID={failure === 153 ? 'technique-video-identity-error' : 'technique-video-error'}
                  />
                  {failure === 'network' ? <ListRow label="Retry" onPress={retry} /> : null}
                  <ListRow label="Open in YouTube" onPress={openInYouTube} testID="technique-video-handoff" />
                  {handoffFailed ? <Notice live message="Could not open YouTube" /> : null}
                </>
              )}
            </View>
          </SafeAreaView>
        </Screen>
      ) : null}
    </View>
  );
}

function allowsVideoNavigation({ isTopFrame, url }: { isTopFrame?: boolean; url: string }, videoId: string, android: boolean): boolean {
  return isTopFrame === false || url === 'about:blank' || url === IDENTITY || url === `${IDENTITY}/` ||
    (android && url.startsWith(`https://www.youtube.com/embed/${videoId}?`));
}

function useAndroidVideoBack(
  active: boolean, fullscreen: boolean, web: { current: WebView<unknown> | null }, close: () => void,
) {
  useEffect(() => {
    if (!active) return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      if (fullscreen) web.current?.injectJavaScript('document.exitFullscreen?.(); true;');
      else close();
      return true;
    });
    return () => subscription.remove();
  }, [active, fullscreen, web, close]);
}

function CloseVideo({ onPress }: { onPress: () => void }) {
  const styles = useStyles();
  return (
    <View pointerEvents="box-none" style={styles.close}>
      <IconButton accessibilityLabel="Close video" framed name="x" onPress={onPress} testID="technique-video-close" />
    </View>
  );
}

const useStyles = makeStyles((roles) => ({
  overlay: { position: 'absolute', left: 0, top: 0 },
  surface: StyleSheet.absoluteFill,
  safeArea: { flex: 1 },
  web: { flex: 1, backgroundColor: roles.inset },
  close: { alignSelf: 'flex-end', width: uiGeometry.tapTarget, height: uiGeometry.tapTarget, alignItems: 'center', justifyContent: 'center' },
  hidden: { opacity: 0 },
  actions: { padding: uiSpace.md },
}));
