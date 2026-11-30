import type { Ref } from 'react';
import { Pressable, Text, View, type ViewInstance } from 'react-native';

import { ActionButton, IconButton, Tag, makeStyles, uiBorder, uiGeometry, uiSpace, useUiText, useUiTextTone } from '@/components/ui';
import type { GroupExerciseRowViewModel } from '@/src/groups';
import type { GroupExerciseVoteTally } from '@/src/groups/exercise-vote-wire';

import { exerciseVoteSummary, GroupExerciseVoteCounts } from './group-exercise-vote';

type GroupExerciseRowProps = {
  row: GroupExerciseRowViewModel;
  tally?: GroupExerciseVoteTally;
  /** Opens the exercise page. */
  onOpen: () => void;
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
 * One Exercise library row, a slice of the list's `Card`, on one line: the
 * name, large (faded when archived), over an `Archived` `Tag` when archived and
 * my link state (`Linked` / `Not linked`), as one press target opening the exercise page, then compact
 * `Link` or `Unlink` and, for the owner and admins, a square Archive /
 * Unarchive. Which of mine is linked, and the weight entry, show on the
 * exercise page, not here. Each control is its own accessible element: iOS
 * folds an accessible row's children into one.
 */
export function GroupExerciseRow({
  row, tally, onOpen, onLink, onUnlink, unlinkPending = false, onArchive, archivePending = false, focusRef, divider = false,
}: GroupExerciseRowProps) {
  const styles = useStyles();
  const text = useUiText();
  const tone = useUiTextTone();
  const id = row.groupExerciseId;
  const linked = row.personalLinks.length > 0;
  const state = row.linkStatus === null ? null : linked ? 'Linked' : 'Not linked';
  const label = [row.name, row.archived ? 'archived' : null, state?.toLowerCase(), tally && exerciseVoteSummary(tally)].filter(Boolean).join(', ');
  return (
    <View style={[styles.row, divider ? styles.divider : null]} testID={`group-exercise-item-${id}`}>
      <Pressable
        accessibilityHint="Opens the exercise"
        accessibilityLabel={label}
        accessibilityRole="button"
        onPress={onOpen}
        ref={focusRef}
        style={({ pressed }) => [styles.open, pressed ? styles.pressed : null]}
        testID={`group-exercise-row-${id}`}>
        <Text allowFontScaling={false} numberOfLines={2} style={[text.option, row.archived ? tone.muted : null]}
          testID={`group-exercise-name-${id}`}>
          {row.name}
        </Text>
        <GroupExerciseStatus archived={row.archived} state={state} tally={tally} id={id} />
      </Pressable>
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
  );
}

function GroupExerciseStatus({ archived, state, tally, id }: {
  archived: boolean;
  state: 'Linked' | 'Not linked' | null;
  tally?: GroupExerciseVoteTally;
  id: string;
}) {
  const styles = useStyles();
  const text = useUiText();
  const tone = useUiTextTone();
  if (!archived && !state && !tally) return null;
  return (
    <View style={styles.status}>
      {archived ? <Tag label="Archived" testID={`group-exercise-archived-${id}`} /> : null}
      {state ? (
        <Text allowFontScaling={false} numberOfLines={1} style={[text.meta, state === 'Linked' && !archived ? tone.ink : tone.muted]}
          testID={`group-exercise-link-status-${id}`}>
          {state}
        </Text>
      ) : null}
      {tally ? <GroupExerciseVoteCounts tally={tally} /> : null}
    </View>
  );
}

const useStyles = makeStyles((roles) => ({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: uiSpace.sm,
    paddingRight: uiSpace.md,
    minHeight: uiGeometry.tapTarget + uiSpace.sm,
  },
  divider: {
    borderTopWidth: uiBorder.width,
    borderTopColor: roles.ruleSoft,
  },
  open: {
    flex: 1,
    paddingVertical: uiSpace.sm,
    paddingLeft: uiSpace.lg,
    gap: uiSpace.xs,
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
