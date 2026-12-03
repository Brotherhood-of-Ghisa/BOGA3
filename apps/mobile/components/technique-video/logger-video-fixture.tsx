import { useRef } from 'react';

import { Icon } from '@/components/ui/icon';
import { ListRow } from '@/components/ui/list-row';
import { Sheet } from '@/components/ui/sheet';
import { EXERCISE_PAGE_FIXTURE } from '@/src/maestro/exercise-page-fixture';
import { isMaestroHarnessAllowed } from '@/src/maestro/harness';

import { supportsTechniqueVideo, useTechniqueVideo, type TechniqueClip } from './playback-context';

const hasLoggerVideoFixture = (sessionId: string) =>
  supportsTechniqueVideo() && sessionId === EXERCISE_PAGE_FIXTURE.activeSessionId && isMaestroHarnessAllowed();

const PLAYABLE = { videoId: 'M7lc1UVf-VE', startSeconds: 5, endSeconds: 60 };
const RESTRICTED = { videoId: 'AAAAAAAAAAA', startSeconds: 5 };

/** Exercise-page fixture for native WebKit and keypad checks. */
function LoggerVideoFixture({ visible, onDismiss, onDismissed, onSelect }: {
  visible: boolean;
  onDismiss: () => void;
  onDismissed: () => void;
  onSelect: (clip: TechniqueClip) => void;
}) {
  return (
    <Sheet
      dismissLabel="Dismiss technique videos"
      onDismiss={onDismiss}
      onDismissed={onDismissed}
      title="Technique videos"
      visible={visible}
    >
      <ListRow
        label="Playable test clip"
        leading={<Icon name="play" />}
        onPress={() => onSelect(PLAYABLE)}
        testID="technique-video-fixture-play"
      />
      <ListRow
        label="Unavailable test clip"
        leading={<Icon name="play" />}
        onPress={() => onSelect(RESTRICTED)}
        testID="technique-video-fixture-unavailable"
      />
    </Sheet>
  );
}

export function useLoggerVideoFixture(sessionId: string, visible: boolean, open: () => void, dismiss: () => void) {
  const playback = useTechniqueVideo();
  const opening = useRef(false);
  const chosenClip = useRef<TechniqueClip | null>(null);
  if (!playback || !hasLoggerVideoFixture(sessionId)) return {};

  return {
    onOpen: () => {
      opening.current = true;
      dismiss();
    },
    onOptionsDismissed: () => {
      if (!opening.current) return;
      opening.current = false;
      open();
    },
    sheet: (
      <LoggerVideoFixture
        onDismiss={dismiss}
        onDismissed={() => {
          const clip = chosenClip.current;
          chosenClip.current = null;
          if (clip) playback.play(clip);
        }}
        onSelect={clip => {
          chosenClip.current = clip;
          dismiss();
        }}
        visible={visible}
      />
    ),
  };
}
