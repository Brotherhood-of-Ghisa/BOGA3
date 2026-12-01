import type { Ref } from 'react';
import { Pressable, Text, View, type ViewInstance } from 'react-native';

import { ActionButton, IconButton, Tag, makeStyles, uiBorder, uiGeometry, uiSpace, useUiText, useUiTextTone } from '@/components/ui';
import type { GroupExerciseRowViewModel } from '@/src/groups';
import type { GroupExerciseVote, GroupExerciseVoteTally } from '@/src/groups/exercise-vote-wire';

import { GroupExerciseRowVotes } from './group-exercise-vote';

type GroupExerciseRowProps = {
  row: GroupExerciseRowViewModel;
  tally?: GroupExerciseVoteTally;
  onVote?: (direction: GroupExerciseVote) => void;
  voteDisabled?: boolean;
  /** Opens the exercise page. */
  onOpen: () => void;
  openDisabled?: boolean;
  /** Set when one of my active exercises can be linked to it. */
  onLink?: () => void;
  /** Set when one or more of mine are linked to it. */
  onUnlink?: () => void;
  unlinkPending?: boolean;
  /** Set for the owner and admins: Archive, or Unarchive on an archived row. */
  onArchive?: () => void;
  archivePending?: boolean;
  /** The row's open target, where VoiceOver returns after an unlink (it outlives the Unlink control). */
  focusRef?: Ref<ViewInstance>;
  /** A `rule-soft` hairline above the item (every item but the card's first). */
  divider?: boolean;
};

/**
 * The name and link status open the exercise page. Thumbs and management
 * actions are independent targets so VoiceOver can reach each control.
 */
export function GroupExerciseRow({
  row, tally, onVote, voteDisabled = false, onOpen, openDisabled = false, onLink, onUnlink, unlinkPending = false, onArchive, archivePending = false, focusRef, divider = false,
}: GroupExerciseRowProps) {
  const styles = useStyles();
  const text = useUiText();
  const tone = useUiTextTone();
  const id = row.groupExerciseId;
  const linked = row.personalLinks.length > 0;
  const state = row.linkStatus === null ? null : linked ? 'Linked' : 'Not linked';
  const label = [row.name, row.archived ? 'archived' : null, state?.toLowerCase()].filter(Boolean).join(', ');
  return (
    <View style={[styles.row, divider ? styles.divider : null]} testID={`group-exercise-item-${id}`}>
      <View style={styles.summary}>
        <Pressable
          accessibilityHint="Opens the exercise"
          accessibilityLabel={label}
          accessibilityRole="button"
          accessibilityState={{ disabled: openDisabled }}
          disabled={openDisabled}
          onPress={onOpen}
          ref={focusRef}
          style={({ pressed }) => [styles.open, pressed ? styles.pressed : null]}
          testID={`group-exercise-row-${id}`}>
          <Text allowFontScaling={false} numberOfLines={2} style={[text.option, row.archived ? tone.muted : null]}
            testID={`group-exercise-name-${id}`}>
            {row.name}
          </Text>
          <GroupExerciseStatus archived={row.archived} state={state} id={id} />
        </Pressable>
        <GroupExerciseRowVotes name={row.name} tally={tally} disabled={voteDisabled} onVote={onVote} />
      </View>
      {onLink || onUnlink || onArchive ? (
        <View style={styles.actions}>
          {onUnlink ? (
            <ActionButton accessibilityLabel={`Unlink your exercise from ${row.name}`} disabled={unlinkPending}
              label="Unlink" onPress={onUnlink} size="compact" testID={`group-exercise-unlink-button-${id}`} tone="danger" variant="outline" />
          ) : onLink ? (
            <ActionButton accessibilityHint="Choose which of your exercises this is" accessibilityLabel={`Link your exercise to ${row.name}`}
              label="Link" onPress={onLink} size="compact" testID={`group-exercise-link-button-${id}`} variant="outline" />
          ) : null}
          {onArchive ? (
            <IconButton
              accessibilityLabel={`${row.archived ? 'Unarchive' : 'Archive'} ${row.name}`}
              disabled={archivePending}
              framed
              name={row.archived ? 'unarchive' : 'archive'}
              onPress={onArchive}
              testID={`group-exercise-archive-button-${id}`}
              tone={row.archived ? 'default' : 'danger'}
            />
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

function GroupExerciseStatus({ archived, state, id }: {
  archived: boolean;
  state: 'Linked' | 'Not linked' | null;
  id: string;
}) {
  const styles = useStyles();
  const text = useUiText();
  const tone = useUiTextTone();
  if (!archived && !state) return null;
  return (
    <View style={styles.status}>
      {archived ? <Tag label="Archived" testID={`group-exercise-archived-${id}`} /> : null}
      {state ? (
        <Text allowFontScaling={false} numberOfLines={1} style={[text.meta, state === 'Linked' && !archived ? tone.ink : tone.muted]}
          testID={`group-exercise-link-status-${id}`}>
          {state}
        </Text>
      ) : null}
    </View>
  );
}

const useStyles = makeStyles((roles) => ({
  row: { paddingHorizontal: uiSpace.md },
  summary: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: uiSpace.sm,
    minHeight: uiGeometry.tapTarget + uiSpace.sm,
  },
  divider: {
    borderTopWidth: uiBorder.width,
    borderTopColor: roles.ruleSoft,
  },
  open: {
    flex: 1,
    paddingVertical: uiSpace.sm,
    gap: uiSpace.xs,
  },
  actions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    alignItems: 'center',
    gap: uiSpace.sm,
    paddingBottom: uiSpace.sm,
  },
  status: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: uiSpace.sm,
  },
  pressed: {
    backgroundColor: roles.inset,
  },
}));
