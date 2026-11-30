import { useRef, useState } from 'react';
import { Image, Pressable, Text, View } from 'react-native';

import { ActionButton, FormSection, makeStyles, uiEdge, uiGeometry, uiHairline, uiIconSize, uiSpace, useUiRoles, useUiText, useUiTextTone } from '@/components/ui';
import { setGroupExerciseVote } from '@/src/groups/api';
import type { GroupExerciseVote, GroupExerciseVoteTally } from '@/src/groups/exercise-vote-wire';
import { useGroupAction } from '@/src/groups/use-group-action';
import { useGroupExerciseVotes } from '@/src/groups/use-group-exercise-votes';
import { useMountedRef } from '@/src/groups/use-mounted-ref';

import { GroupWriteNotice } from './write-notice';

const labels = { keep: 'Keep in library', review: 'Needs review' } as const;
const icons = {
  keep: require('../../assets/images/group-votes/keep.png'),
  review: require('../../assets/images/group-votes/review.png'),
};
const choices = ['keep', 'review'] as const;

const tallyCount = (tally: GroupExerciseVoteTally, direction: GroupExerciseVote) =>
  direction === 'keep' ? tally.keep_count : tally.review_count;

const countLabel = (count: number, direction: GroupExerciseVote) =>
  `${count} ${direction === 'keep' ? 'upvote' : 'downvote'}${count === 1 ? '' : 's'}`;

export const exerciseVoteSummary = (tally: GroupExerciseVoteTally) =>
  choices.map(direction => countLabel(tallyCount(tally, direction), direction)).join(', ');

export function GroupExerciseVoteCounts({ tally }: { tally: GroupExerciseVoteTally }) {
  const styles = useStyles();
  const roles = useUiRoles();
  const text = useUiText();
  const tone = useUiTextTone();
  return (
    <View style={styles.figures} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      {choices.map(direction => (
        <View key={direction} style={styles.figure}>
          <Image source={icons[direction]} style={[styles.smallIcon, { tintColor: roles.inkMuted }]} />
          <Text allowFontScaling={false} style={[text.figureSmall, tone.muted]}>{tallyCount(tally, direction)}</Text>
        </View>
      ))}
    </View>
  );
}

type VoteSectionProps = {
  groupId: string;
  exerciseId: string;
  userId: string;
  archived: boolean;
  refreshAccess: () => Promise<unknown>;
};

export function GroupExerciseVoteSection({ groupId, exerciseId, userId, archived, refreshAccess }: VoteSectionProps) {
  const resource = useGroupExerciseVotes(groupId, userId);
  const styles = useStyles();
  const text = useUiText();
  const tone = useUiTextTone();
  const inFlight = useRef(false);
  const mounted = useMountedRef();
  const snapshot = resource.data?.votes.find(vote => vote.exercise_id === exerciseId);
  const [receipt, setReceipt] = useState<{ epoch: number; vote: GroupExerciseVoteTally } | null>(null);
  const tally = snapshot && receipt && resource.dataReadEpoch < receipt.epoch ? receipt.vote : snapshot;
  const [message, setMessage] = useState<string | null>(null);

  const action = useGroupAction(async (nextVote: GroupExerciseVote | null) => {
    const result = await setGroupExerciseVote(groupId, exerciseId, nextVote);
    if (!mounted.current) return;
    const read = resource.refreshAfterWrite();
    setReceipt({ epoch: read.epoch, vote: result.vote });
    await read.completed;
  });

  const submit = async (direction: GroupExerciseVote) => {
    if (inFlight.current || !tally || archived) return;
    inFlight.current = true;
    setMessage(null);
    try {
      const result = await action.run(tally.my_vote === direction ? null : direction);
      if (result.ok || !mounted.current) return;
      setMessage(result.error.code === 'NETWORK' ? 'Could not confirm your vote.' : result.error.message);
      await Promise.all([resource.refreshAfterWrite().completed, refreshAccess()]);
    } finally {
      inFlight.current = false;
    }
  };

  if (resource.lostAccess) return null;
  return (
    <FormSection title="Library vote" testID="group-exercise-vote">
      <View style={styles.section}>
        {tally ? (
          <View style={styles.choices}>
            {choices.map(direction => (
              <VoteButton key={direction} direction={direction} tally={tally}
                disabled={archived || action.pending || action.offline || resource.offline}
                onPress={() => void submit(direction)} />
            ))}
          </View>
        ) : (
          <View style={styles.choices}>
            <Text allowFontScaling={false} style={[text.meta, tone.muted]}>
              {resource.offline ? 'Votes are unavailable offline.' : resource.error ? 'Could not load votes.' : 'Loading votes…'}
            </Text>
            {resource.error && !resource.offline ? <ActionButton label="Retry" variant="outline" size="compact" onPress={() => void resource.refresh()} /> : null}
          </View>
        )}
        {archived || resource.offline && tally ? (
          <Text allowFontScaling={false} style={[text.meta, tone.muted]}>
            {archived ? 'Voting is paused while archived.' : 'Connect to the internet to vote.'}
          </Text>
        ) : null}
        {message ? <GroupWriteNotice message={message} testID="group-exercise-vote-error" tone="error" /> : null}
      </View>
    </FormSection>
  );
}

function VoteButton({ direction, tally, disabled, onPress }: {
  direction: GroupExerciseVote;
  tally: GroupExerciseVoteTally;
  disabled: boolean;
  onPress: () => void;
}) {
  const styles = useStyles();
  const text = useUiText();
  const roles = useUiRoles();
  const selected = tally.my_vote === direction;
  const count = tallyCount(tally, direction);
  const color = selected ? roles.onInk : roles.ink;
  return (
    <Pressable accessibilityRole="button" accessibilityState={{ selected, disabled }}
      accessibilityLabel={`${labels[direction]}, ${countLabel(count, direction)}`}
      accessibilityHint={selected ? 'Clears your vote' : undefined}
      disabled={disabled} onPress={onPress}
      style={({ pressed }) => [styles.tile, pressed && styles.pressed, selected && styles.selected]}
      testID={`group-exercise-vote-${direction}`}>
      <View style={styles.figure}>
        <Image source={icons[direction]} style={[styles.icon, { tintColor: color }]} />
        <Text allowFontScaling={false} style={[text.figureStat, { color }]}>{count}</Text>
      </View>
      <Text allowFontScaling={false} style={[text.bodyStrong, { color }]}>{labels[direction]}</Text>
    </Pressable>
  );
}

const useStyles = makeStyles((roles, mode) => ({
  section: { padding: uiSpace.md, gap: uiSpace.sm },
  choices: { flexDirection: 'row', alignItems: 'center', gap: uiSpace.sm },
  figures: { flexDirection: 'row', alignItems: 'center', gap: uiSpace.sm },
  figure: { flexDirection: 'row', alignItems: 'center', gap: uiSpace.xs },
  tile: {
    ...uiEdge(roles, mode, { shape: 'control' }),
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: uiGeometry.tapTarget,
    padding: uiSpace.sm,
    backgroundColor: roles.inset,
  },
  pressed: { backgroundColor: roles.well },
  selected: { ...uiHairline(roles, { tone: 'ink' }), backgroundColor: roles.ink },
  icon: { width: uiIconSize.lg, height: uiIconSize.lg },
  smallIcon: { width: uiIconSize.sm, height: uiIconSize.sm },
}));
