import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ScrollView, Text, View } from 'react-native';

import { ActionButton, ListRow, Sheet, makeStyles, uiSpace, useUiText } from '@/components/ui';
import { listLinks, type ExerciseGroupLinkRecord } from '@/src/data/exercise-group-links';
import type { GroupTechniqueClip, TechniqueVideoTarget } from '@/src/groups/technique-video-wire';
import { useTechniqueVideoLibrary, useTechniqueVideoSettings } from '@/src/groups/use-technique-videos';

import { TechniqueClipRow, techniqueClipSource } from './clip-row';
import { useLoggerVideoFixture } from './logger-video-fixture';
import { supportsTechniqueVideo, useTechniqueVideo, type TechniqueVideoAccess } from './playback-context';

type LoggerVideoOptions = {
  userId: string | null;
  exerciseId: string | null;
  visible: boolean;
  open: () => void;
  dismiss: () => void;
};
type LoggerGroup = { name: string; offline: boolean };

const targetKey = (link: ExerciseGroupLinkRecord, userId: string | null) =>
  `${userId}:${link.groupId}:${link.groupExerciseId}`;

export function useLoggerTechniqueVideos(sessionId: string, options: LoggerVideoOptions) {
  const fixture = useLoggerVideoFixture(sessionId, options.visible, options.open, options.dismiss);
  const library = useLoggerVideoLibrary({ ...options, userId: fixture.onOpen ? null : options.userId });
  return fixture.onOpen ? fixture : library;
}

function useLoggerVideoLibrary({ userId, exerciseId, visible, open, dismiss }: LoggerVideoOptions) {
  const playback = useTechniqueVideo();
  const [snapshot, setSnapshot] = useState<{ owner: string; links: ExerciseGroupLinkRecord[] } | null>(null);
  const [available, setAvailable] = useState<Partial<Record<string, LoggerGroup>>>({});
  const opening = useRef(false);
  const selected = useRef<{ clip: GroupTechniqueClip; access: TechniqueVideoAccess } | null>(null);
  const eligible = Boolean(playback && userId && exerciseId && supportsTechniqueVideo());
  const owner = `${userId}:${exerciseId}`;

  useFocusEffect(useCallback(() => {
    if (!eligible) return;
    let alive = true;
    void listLinks().then(rows => {
      if (alive) setSnapshot({ owner, links: rows.filter(link => link.exerciseDefinitionId === exerciseId) });
    }, () => {
      if (alive) setSnapshot(null);
    });
    return () => { alive = false; };
  }, [eligible, exerciseId, owner]));

  const publish = useCallback((key: string, group: LoggerGroup | null) => setAvailable(previous => {
    const current = previous[key];
    if (group) {
      if (current?.name === group.name && current.offline === group.offline) return previous;
      return { ...previous, [key]: group };
    }
    if (!current) return previous;
    const next = { ...previous };
    delete next[key];
    return next;
  }), []);

  const links = eligible && snapshot?.owner === owner ? snapshot.links : [];
  const groups = links.flatMap(link => {
    const group = available[targetKey(link, userId)];
    return group ? [{ link, group }] : [];
  }).sort((left, right) => left.group.name.localeCompare(right.group.name));
  const select = (target: TechniqueVideoTarget, clip: GroupTechniqueClip) => {
    selected.current = { clip, access: { ...target, clipId: clip.id } };
    dismiss();
  };
  const onDismissed = () => {
    const choice = selected.current;
    selected.current = null;
    if (choice) playback?.play(techniqueClipSource(choice.clip), choice.access);
  };

  return {
    onOpen: groups.length > 0 ? () => {
      opening.current = true;
      dismiss();
    } : undefined,
    onOptionsDismissed: () => {
      if (!opening.current) return;
      opening.current = false;
      open();
    },
    sheet: userId ? (
      <>
        {links.map(link => (
          <LoggerAvailability key={targetKey(link, userId)} groupId={link.groupId} userId={userId}
            scope={targetKey(link, userId)} publish={publish} />
        ))}
        <Sheet dismissLabel="Dismiss technique videos" onDismiss={dismiss} onDismissed={onDismissed}
          title="Technique videos" visible={visible} testID="logger-technique-videos">
          <ScrollView keyboardShouldPersistTaps="handled">
            {groups.map(({ link, group }) => (
              <LoggerVideoGroup key={link.id} target={{ groupId: link.groupId, exerciseId: link.groupExerciseId }}
                userId={userId} group={group} select={select} />
            ))}
          </ScrollView>
        </Sheet>
      </>
    ) : null,
  };
}

function LoggerAvailability({ groupId, userId, scope, publish }: {
  groupId: string;
  userId: string;
  scope: string;
  publish: (key: string, group: LoggerGroup | null) => void;
}) {
  const setting = useTechniqueVideoSettings(groupId, userId);
  const name = setting.data?.enabled && !setting.lostAccess ? setting.data.group_name : null;
  const offline = setting.offline;
  useEffect(() => {
    publish(scope, name === null ? null : { name, offline });
    return () => publish(scope, null);
  }, [name, offline, publish, scope]);
  return null;
}

function LoggerVideoGroup({ target, userId, group, select }: {
  target: TechniqueVideoTarget;
  userId: string;
  group: LoggerGroup;
  select: (target: TechniqueVideoTarget, clip: GroupTechniqueClip) => void;
}) {
  const library = useTechniqueVideoLibrary(target, userId);
  const styles = useStyles();
  const text = useUiText();
  if (library.lostAccess) return null;
  const offline = group.offline || library.offline;
  return (
    <View style={styles.group}>
      <Text allowFontScaling={false} accessibilityRole="header" style={text.label}>{group.name}</Text>
      {library.data?.clips.map(clip => (
        <TechniqueClipRow key={clip.id} clip={clip} onPlay={offline ? undefined : () => select(target, clip)} />
      ))}
      <LoggerGroupStatus library={library} offline={offline} />
    </View>
  );
}

function LoggerGroupStatus({ library, offline }: { library: ReturnType<typeof useTechniqueVideoLibrary>; offline: boolean }) {
  if (offline) return <ListRow label="Playback unavailable offline" />;
  if (library.error) return <ListRow label="Could not load videos" meta={<ActionButton label="Retry"
    onPress={() => void library.refresh()} size="compact" variant="outline" />} />;
  if (!library.data) return <ListRow label="Loading videos…" />;
  return library.data.clips.length === 0 ? <ListRow label="No videos shared yet" /> : null;
}

const useStyles = makeStyles(() => ({ group: { paddingHorizontal: uiSpace.md, paddingBottom: uiSpace.sm } }));
