import { isDevMode } from '@/src/utils/isDevMode';
import { isVideoSecond, isYoutubeVideoId } from '@/src/groups/technique-video-wire';

import type { TechniqueClip } from './playback-context';

const YOUTUBE_MIN_SIZE = 200;
export type VideoPresentation = 'inline' | 'fullscreen' | 'picture-in-picture';

// WebKit fires media presentation events inside the embed's own frame.
export const youtubePresentationObserver = `
  if (location.origin === 'https://www.youtube.com' && location.pathname.startsWith('/embed/')) {
    document.addEventListener('webkitpresentationmodechanged', ({target}) => {
      if (target instanceof HTMLVideoElement) {
        window.parent.postMessage({bogaVideoPresentation: target.webkitPresentationMode}, '*');
      }
    }, true);
  }
  true;
`;

export const isTechniqueClip = ({ videoId, startSeconds, endSeconds }: TechniqueClip): boolean =>
  isYoutubeVideoId(videoId) && isVideoSecond(startSeconds) &&
  (endSeconds === undefined || (isVideoSecond(endSeconds) && endSeconds > startSeconds));

export function youtubeWatchUrl(clip: TechniqueClip) {
  return `https://www.youtube.com/watch?v=${clip.videoId}&t=${clip.startSeconds}s`;
}

// Local HTML supplies the installed app's HTTPS identity as the embed's Referer.
// The clip is validated before serialization. No app data or session enters WebKit.
export function youtubeHtml(identity: string, { videoId, startSeconds, endSeconds }: TechniqueClip, inline = false) {
  return `<!doctype html>
<html><head>
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="strict-origin-when-cross-origin">
<style>html,body,#player{margin:0;width:100%;height:100%;background:black;overflow:hidden}#player{border:0}</style>
</head><body><div id="player"></div><script>
  const clip = ${JSON.stringify({ videoId, startSeconds, endSeconds })};
  const send = (kind, value) => window.ReactNativeWebView.postMessage(JSON.stringify({kind,value}));
  let player, ready = false, visible = false, loaded = false, ended = false;
  let nativePresentation = 'inline';

  function updatePlayback() {
    if (!ready) return;
    if (!visible) {
      player.pauseVideo();
    } else if (!loaded) {
      const frame = player.getIframe().getBoundingClientRect();
      if (frame.width < ${YOUTUBE_MIN_SIZE} || frame.height < ${YOUTUBE_MIN_SIZE}) return;
      loaded = true;
      player.loadVideoById(clip);
    } else if (!ended) {
      player.playVideo();
    }
  }
  window.bogaVideoVisible = (next) => {
    if (visible === next) return;
    visible = next;
    updatePlayback();
  };
  new ResizeObserver(() => {
    if (visible && !loaded) updatePlayback();
  }).observe(document.body);

  function onYouTubeIframeAPIReady() {
    player = new YT.Player('player', {
      width:'100%', height:'100%',
      playerVars:{controls:1, playsinline:${inline ? 1 : 0}, fs:1, rel:0, origin:${JSON.stringify(identity)}},
      events:{
        onReady:() => {
          ready = true;
          const {width, height} = player.getIframe().getBoundingClientRect();
          send('ready', {width, height});
          updatePlayback();
        },
        onStateChange:({data}) => {
          if (data === 0) ended = true;
          ${isDevMode() ? "send('state', {state:data, seconds:player.getCurrentTime()});" : ''}
          if (data === 1) {
            ended = false;
            if (!visible) player.pauseVideo();
          }
        },
        onError:({data}) => send('error', data)
      }
    });
  }
  function reportPresentation() {
    const mode = nativePresentation === 'inline' && document.fullscreenElement ? 'fullscreen' : nativePresentation;
    send('presentation', mode);
  }
  document.addEventListener('fullscreenchange', reportPresentation);
  window.addEventListener('message', ({origin, source, data}) => {
    if (origin !== 'https://www.youtube.com' || source !== player?.getIframe()?.contentWindow) return;
    const mode = data?.bogaVideoPresentation;
    if (mode !== 'inline' && mode !== 'fullscreen' && mode !== 'picture-in-picture') return;
    nativePresentation = mode;
    reportPresentation();
  });
</script><script src="https://www.youtube.com/iframe_api" onerror="send('network')"></script></body></html>`;
}

export type EmbedMessage =
  | { kind: 'ready' | 'network' }
  | { kind: 'error'; code: number }
  | { kind: 'presentation'; mode: VideoPresentation };

export function readEmbedMessage(data: string): EmbedMessage | null {
  try {
    const message = JSON.parse(data);
    if (message?.kind === 'ready' || message?.kind === 'network') return { kind: message.kind };
    if (message?.kind === 'error' && Number.isInteger(message.value)) {
      return { kind: 'error', code: message.value };
    }
    if (message?.kind === 'presentation') {
      const mode = message.value;
      if (mode === 'inline' || mode === 'fullscreen' || mode === 'picture-in-picture') return { kind: 'presentation', mode };
    }
  } catch {
    // Only commands from our local HTML have a meaning here.
  }
  return null;
}
