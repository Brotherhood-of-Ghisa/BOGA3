import { Pressable, Text, View } from 'react-native';

import { ActionButton, FormSection, Icon, makeStyles, uiHairline, uiGeometry, uiSpace, useUiRoles, useUiText, useUiTextTone } from '@/components/ui';
import type { GroupExerciseVote, GroupExerciseVoteTally } from '@/src/groups/exercise-vote-wire';
import { useGroupExerciseVotes } from '@/src/groups/use-group-exercise-votes';

const choices = [
  { direction: 'keep', icon: 'thumbs-up', action: 'Upvote' },
  { direction: 'review', icon: 'thumbs-down', action: 'Downvote' },
] as const;

const tallyCount = (tally: GroupExerciseVoteTally, direction: GroupExerciseVote) =>
  direction === 'keep' ? tally.keep_count : tally.review_count;

const countLabel = (count: number, direction: GroupExerciseVote) =>
  `${count} ${direction === 'keep' ? 'upvote' : 'downvote'}${count === 1 ? '' : 's'}`;

export function GroupExerciseVoteCounts({ tally, showChoice = false }: { tally: GroupExerciseVoteTally; showChoice?: boolean }) {
  const styles = useStyles();
  const text = useUiText();
  const tone = useUiTextTone();
  const roles = useUiRoles();
  const counts = choices.map(({ direction }) => countLabel(tallyCount(tally, direction), direction)).join(', ');
  const choice = showChoice ? tally.my_vote : null;
  const summary = choice ? `${counts}, you voted ${choice === 'keep' ? 'up' : 'down'}` : counts;
  return (
    <View accessible accessibilityLabel={summary} style={styles.figures}>
      {choices.map(({ direction, icon }) => {
        const selected = direction === choice;
        return (
          <View key={direction} style={[styles.figure, selected && styles.staticSelected]}>
            <Icon name={icon} size="sm" colorRole={selected ? 'onInk' : 'inkMuted'} />
            <Text allowFontScaling={false} style={[text.figureSmall, selected ? { color: roles.onInk } : tone.muted]}>
              {tallyCount(tally, direction)}
            </Text>
          </View>
        );
      })}
    </View>
  );
}

export function GroupExerciseRowVotes({ name, tally, disabled, onVote }: {
  name: string;
  tally?: GroupExerciseVoteTally;
  disabled: boolean;
  onVote?: (direction: GroupExerciseVote) => void;
}) {
  const styles = useStyles();
  const text = useUiText();
  const roles = useUiRoles();
  if (!tally) return null;
  if (!onVote) return <GroupExerciseVoteCounts tally={tally} showChoice />;
  return (
    <View style={styles.buttons}>
      {choices.map(({ direction, icon, action }) => {
        const selected = tally.my_vote === direction;
        const count = tallyCount(tally, direction);
        return (
          <Pressable key={direction} accessibilityRole="button" accessibilityState={{ selected, disabled }}
            accessibilityLabel={`${action} ${name}, ${countLabel(count, direction)}`}
            accessibilityHint={selected ? 'Clears your vote' : undefined}
            disabled={disabled} onPress={() => onVote(direction)}
            style={({ pressed }) => [styles.button, pressed && styles.pressed, selected && styles.selected]}
            testID={`group-exercise-vote-${direction}-${tally.exercise_id}`}>
            <Icon name={icon} size="sm" colorRole={selected ? 'onInk' : 'ink'} />
            <Text allowFontScaling={false} style={[text.figureSmall, { color: selected ? roles.onInk : roles.ink }]}>{count}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export function GroupExerciseVoteSection({ groupId, exerciseId, userId, shared = false }: {
  groupId: string;
  exerciseId: string;
  userId: string;
  shared?: boolean;
}) {
  const resource = useGroupExerciseVotes(groupId, userId, shared);
  const styles = useStyles();
  const text = useUiText();
  const tone = useUiTextTone();
  const tally = resource.data?.votes.find(vote => vote.exercise_id === exerciseId);
  if (resource.lostAccess) return null;
  return (
    <FormSection title="Library vote" testID="group-exercise-vote">
      <View style={styles.section}>
        {tally ? <GroupExerciseVoteCounts tally={tally} /> : (
          <View style={styles.figures}>
            <Text allowFontScaling={false} style={[text.meta, tone.muted]}>
              {resource.offline ? 'Votes are unavailable offline.' : resource.error ? 'Could not load votes.' : 'Loading votes…'}
            </Text>
            {resource.error && !resource.offline ? <ActionButton label="Retry" variant="outline" size="compact" onPress={() => void resource.refresh()} /> : null}
          </View>
        )}
      </View>
    </FormSection>
  );
}

const useStyles = makeStyles((roles) => ({
  section: { padding: uiSpace.md },
  figures: { flexDirection: 'row', alignItems: 'center', gap: uiSpace.sm },
  figure: { flexDirection: 'row', alignItems: 'center', gap: uiSpace.xs },
  buttons: { flexDirection: 'row', gap: uiSpace.xs },
  button: {
    ...uiHairline(roles, { shape: 'control', tone: 'ruleSoft' }),
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: uiGeometry.tapTarget,
    minWidth: uiGeometry.tapTarget,
    paddingHorizontal: uiSpace.sm,
    gap: uiSpace.xs,
    backgroundColor: roles.inset,
  },
  staticSelected: { ...uiHairline(roles, { shape: 'control', tone: 'ink' }), backgroundColor: roles.ink, padding: uiSpace.xs },
  pressed: { backgroundColor: roles.well },
  selected: { ...uiHairline(roles, { tone: 'ink' }), backgroundColor: roles.ink },
}));
