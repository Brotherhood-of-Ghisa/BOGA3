import { useState } from 'react';
import { Alert, Pressable, Text, View } from 'react-native';

import { ActionButton, FormSection, Icon, ListRow, makeStyles, uiGeometry, uiSpace, useUiText } from '@/components/ui';
import { describeGroupWriteError, useGroupAction } from '@/src/groups';
import { bootstrapLocalDataLayer } from '@/src/data/bootstrap';
import { removeTechniqueVideo, voteOnTechniqueVideo } from '@/src/groups/api';
import { groupCacheKeys, refreshRemovedTechniqueClip } from '@/src/groups/cache';
import type { GroupTechniqueClip, TechniqueVideoTarget, TechniqueVideoVote } from '@/src/groups/technique-video-wire';
import { useTechniqueVideoLibrary, useTechniqueVideoSettings } from '@/src/groups/use-technique-videos';

import { TechniqueClipRow, techniqueClipSource, techniqueClipTitle } from '../technique-video/clip-row';
import { supportsTechniqueVideo, useTechniqueVideo } from '../technique-video/playback-context';
import { AddTechniqueVideoSheet } from './add-technique-video-sheet';

type LibraryProps = { target: TechniqueVideoTarget; userId: string };

export function GroupTechniqueVideoLibrary(props: LibraryProps) {
  const setting = useTechniqueVideoSettings(props.target.groupId, props.userId);
  return setting.data?.enabled && !setting.lostAccess ? <TechniqueVideoList {...props} /> : null;
}

function TechniqueVideoList({ target, userId }: LibraryProps) {
  const library = useTechniqueVideoLibrary(target, userId);
  const playback = useTechniqueVideo();
  const [adding, setAdding] = useState(false);
  const vote = useGroupAction(async (id: string, value: TechniqueVideoVote) => {
    const result = await voteOnTechniqueVideo(target, id, value);
    await library.refreshAfterWrite().completed;
    return result;
  });
  const remove = useGroupAction(async (id: string) => {
    const result = await removeTechniqueVideo(target, id);
    playback?.stop?.(target.groupId, id);
    try {
      refreshRemovedTechniqueClip(await bootstrapLocalDataLayer(), userId, groupCacheKeys.techniqueVideos(target.groupId, target.exerciseId, target.shared));
    } catch { /* The resource below refreshes the list from the server. */ }
    await library.refreshAfterWrite().completed;
    return result;
  });
  const styles = useStyles();

  const refresh = () => void library.refreshAfterWrite().completed;
  const chooseVote = async (clip: GroupTechniqueClip, direction: NonNullable<TechniqueVideoVote>) => {
    const result = await vote.run(clip.id, clip.my_vote === direction ? null : direction);
    if (!result.ok && ['FORBIDDEN', 'NOT_FOUND'].includes(result.error.code)) refresh();
  };

  const confirmRemove = (clip: GroupTechniqueClip) => {
    Alert.alert('Remove video?', techniqueClipTitle(clip), [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Remove', style: 'destructive', onPress: () => {
        void remove.run(clip.id).then(result => {
          if (!result.ok && ['FORBIDDEN', 'NOT_FOUND'].includes(result.error.code)) refresh();
        });
      } },
    ]);
  };

  if (library.lostAccess) return null;
  const data = library.data;
  const canWrite = Boolean(data && !data.archived && !library.offline && !library.error);
  const busy = vote.pending || remove.pending;
  const canPlay = !library.offline && supportsTechniqueVideo() && playback;
  const error = vote.error ?? remove.error;
  return (
    <FormSection title="Technique videos" testID="group-technique-video-library"
      footnote={library.offline && data ? 'Offline · saved votes' : undefined}
      error={error && describeGroupWriteError(error)}
      titleAccessory={canWrite ? <ActionButton label="Add video" onPress={() => setAdding(true)}
        size="compact" testID="technique-video-add" variant="outline" /> : undefined}>
      {data?.clips.map(clip => (
        <View key={clip.id}>
          <TechniqueClipRow clip={clip} onPlay={canPlay ? () => playback.play(techniqueClipSource(clip),
            { ...target, clipId: clip.id }) : undefined} />
          <View style={styles.controls}>
            <TechniqueClipVotes clip={clip} disabled={!canWrite || busy}
              onVote={direction => void chooseVote(clip, direction)} />
            {clip.can_remove && !library.offline ? <ActionButton label="Remove" disabled={busy}
              onPress={() => confirmRemove(clip)} size="compact" variant="outline" /> : null}
          </View>
        </View>
      ))}
      <TechniqueVideoListStatus library={library} />
      {adding ? <AddTechniqueVideoSheet offline={library.offline} onClose={() => setAdding(false)}
        onSaved={refresh} target={target} /> : null}
    </FormSection>
  );
}

function TechniqueVideoListStatus({ library }: { library: ReturnType<typeof useTechniqueVideoLibrary> }) {
  if (library.error && !library.offline) {
    return <ListRow label="Could not load videos" meta={<ActionButton label="Retry"
      onPress={() => void library.refresh()} size="compact" variant="outline" />} />;
  }
  if (!library.data) {
    return <ListRow label={library.offline ? 'Videos unavailable offline' : 'Loading videos…'} />;
  }
  return library.data.clips.length === 0 ? <ListRow label="No videos shared yet" /> : null;
}

const votes = [
  { value: 'up', icon: 'thumbs-up', label: 'Upvote' },
  { value: 'down', icon: 'thumbs-down', label: 'Downvote' },
] as const;

function TechniqueClipVotes({ clip, disabled, onVote }: {
  clip: GroupTechniqueClip;
  disabled: boolean;
  onVote: (direction: NonNullable<TechniqueVideoVote>) => void;
}) {
  const styles = useStyles();
  const text = useUiText();
  return (
    <View style={styles.votes}>
      {votes.map(({ value, icon, label }) => {
        const selected = clip.my_vote === value;
        const count = value === 'up' ? clip.up_count : clip.down_count;
        return (
          <Pressable key={value} accessibilityRole="button" accessibilityState={{ disabled, selected }}
            accessibilityLabel={`${label} ${techniqueClipTitle(clip)}, ${count}`}
            accessibilityHint={selected ? 'Clears your vote' : undefined} disabled={disabled}
            onPress={() => onVote(value)} style={[styles.vote, selected && styles.selected]}
            testID={`technique-vote-${value}-${clip.id}`}>
            <Icon colorRole={selected ? 'onInk' : 'ink'} name={icon} size="sm" />
            <Text allowFontScaling={false} style={[text.figureSmall, selected && styles.selectedText]}>{count}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const useStyles = makeStyles(roles => ({
  controls: {
    paddingHorizontal: uiSpace.md, paddingBottom: uiSpace.xs,
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
  },
  votes: { flexDirection: 'row', gap: uiSpace.xs },
  vote: {
    backgroundColor: roles.inset, flexDirection: 'row', alignItems: 'center', justifyContent: 'center',
    minHeight: uiGeometry.tapTarget, minWidth: uiGeometry.tapTarget, gap: uiSpace.xs, paddingHorizontal: uiSpace.xs,
  },
  selected: { backgroundColor: roles.ink },
  selectedText: { color: roles.onInk },
}));
