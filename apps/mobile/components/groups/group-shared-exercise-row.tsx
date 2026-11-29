import { Pressable, Text, View } from 'react-native';

import { ActionButton, IconButton, ListRow, Sheet, ValueRow, makeStyles, uiBorder, uiGeometry, uiSpace, useUiText, useUiTextTone } from '@/components/ui';
import type { ExerciseCatalogCacheSnapshot } from '@/src/exercise-catalog/cache';
import { LOAD_INPUT_MODE_LABELS } from '@/src/exercise-core';
import { formatBoardDate } from '@/src/groups/board-view-model';
import type { GroupSharedExerciseItemWire } from '@/src/groups/competition-wire';
import type { MyGroupExerciseLink } from '@/src/groups/exercise-view-model';
import { formatMemberName } from '@/src/groups/stream-view-model';
import type { ExerciseDateFormat } from '@/src/preferences/model';

type SharedSecondary = 'customize' | 'add-new';

export type SharedExerciseActions = {
  onDelete: (item: GroupSharedExerciseItemWire) => void;
  onLinkExisting: (item: GroupSharedExerciseItemWire, personalExerciseId: string) => void;
  onDirectAdd: (item: GroupSharedExerciseItemWire) => void;
  onCustomize: (item: GroupSharedExerciseItemWire) => void;
};

/**
 * What I can do with a shared exercise, from my catalogue and my links:
 * nothing when I shared it or my same-named exercise is already linked to its
 * leaderboard; `Link` when my same-named exercise is linked nowhere in the
 * group and it has a leaderboard (`Add as new` in the details); `Add` when I
 * have none of that name (`Customize…` in the details); else, with a
 * leaderboard I cannot link to, only `Add as new` in the details.
 */
export function sharedExerciseState(
  item: GroupSharedExerciseItemWire,
  userId: string | null,
  catalog: ExerciseCatalogCacheSnapshot,
  links: readonly MyGroupExerciseLink[] | null,
) {
  const isAuthor = item.shared_by.user_id === userId;
  const target = item.exercise.group_exercise_id;
  const matching = catalog.exercises.find(
    (exercise) => !exercise.deletedAt && exercise.name.trim().toLowerCase() === item.exercise.name.trim().toLowerCase(),
  ) ?? null;
  const linked = Boolean(matching && target && links?.some((link) => link.exerciseDefinitionId === matching.id && link.groupExerciseId === target));
  const unlinkedInGroup = Boolean(matching && links !== null && !links.some((link) => link.exerciseDefinitionId === matching.id));
  const canLink = Boolean(matching && target && unlinkedInGroup);
  const status: 'linked' | 'exists' | null = isAuthor ? null : linked ? 'linked' : matching && !canLink ? 'exists' : null;
  const none: readonly SharedSecondary[] = [];
  if (isAuthor || linked) return { isAuthor, matching, status, primary: null, secondary: none };
  if (canLink) return { isAuthor, matching, status, primary: 'link' as const, secondary: ['add-new'] as readonly SharedSecondary[] };
  if (matching) return { isAuthor, matching, status, primary: null, secondary: target ? ['add-new'] as readonly SharedSecondary[] : none };
  return { isAuthor, matching, status, primary: 'add' as const, secondary: ['customize'] as readonly SharedSecondary[] };
}

const STATUS_LABELS = { linked: 'In your exercises · Linked', exists: 'In your exercises' } as const;

type RowProps = SharedExerciseActions & {
  item: GroupSharedExerciseItemWire;
  userId: string | null;
  dateFormat: ExerciseDateFormat;
  catalog: ExerciseCatalogCacheSnapshot;
  links: readonly MyGroupExerciseLink[] | null;
  canDelete: boolean;
  isPending: boolean;
  onOpen: (item: GroupSharedExerciseItemWire) => void;
  divider: boolean;
};

/**
 * One Shared library row, a slice of the list's `Card`: the name, large, over
 * who shared it and when with my state, as one press target opening the
 * details sheet; then the one quick action (`Add` or `Link`) and, for its
 * sharer, the owner and admins, a square Remove.
 */
export function GroupSharedExerciseRow({ item, userId, dateFormat, catalog, links, canDelete, isPending, onOpen, divider, ...actions }: RowProps) {
  const styles = useStyles();
  const text = useUiText();
  const tone = useUiTextTone();
  const state = sharedExerciseState(item, userId, catalog, links);
  const itemTestID = `group-shared-exercise-${item.id}`;
  const who = state.isAuthor ? 'You' : formatMemberName(item.shared_by.username);
  const meta = [`${who} · ${formatBoardDate(item.exercise.created_at_ms, dateFormat)}`, state.status ? STATUS_LABELS[state.status] : null]
    .filter(Boolean).join(' · ');
  return (
    <View style={[styles.row, divider ? styles.divider : null]} testID={itemTestID}>
      <Pressable accessibilityHint="Shows its details and every action" accessibilityLabel={`${item.exercise.name}, ${meta}`}
        accessibilityRole="button" onPress={() => onOpen(item)} style={({ pressed }) => [styles.open, pressed ? styles.pressed : null]}
        testID={`${itemTestID}-open`}>
        <Text allowFontScaling={false} numberOfLines={2} style={text.option}>{item.exercise.name}</Text>
        <Text allowFontScaling={false} numberOfLines={1} style={[text.meta, tone.muted]}
          testID={state.status ? `${itemTestID}-status-${state.status}` : `${itemTestID}-meta`}>{meta}</Text>
      </Pressable>
      {state.primary === 'add' ? (
        <ActionButton accessibilityLabel={`Add ${item.exercise.name} to my exercises`} disabled={isPending} label="Add"
          onPress={() => void actions.onDirectAdd(item)} size="compact" testID={`${itemTestID}-add-btn`} variant="outline" />
      ) : state.primary === 'link' && state.matching ? (
        <ActionButton accessibilityLabel={`Link ${state.matching.name} to leaderboard`} disabled={isPending} label="Link"
          onPress={() => void actions.onLinkExisting(item, state.matching!.id)} size="compact" testID={`${itemTestID}-link-btn`} variant="outline" />
      ) : null}
      {canDelete ? (
        <IconButton accessibilityLabel={`Remove ${item.exercise.name} from the shared library`} disabled={isPending} framed name="trash"
          onPress={() => actions.onDelete(item)} testID={`${itemTestID}-delete-btn`} tone="danger" />
      ) : null}
    </View>
  );
}

type SheetProps = SharedExerciseActions & {
  item: GroupSharedExerciseItemWire | null;
  userId: string | null;
  catalog: ExerciseCatalogCacheSnapshot;
  links: readonly MyGroupExerciseLink[] | null;
  isPending: boolean;
  onClose: () => void;
};

/** A shared exercise's details — weight entry and leaderboard — with every add or link action it offers me (Remove stays on the row). */
export function GroupSharedExerciseSheet({ item, userId, catalog, links, isPending, onClose, ...actions }: SheetProps) {
  const state = item ? sharedExerciseState(item, userId, catalog, links) : null;
  const run = (action: () => void) => { onClose(); action(); };
  const itemTestID = item ? `group-shared-exercise-${item.id}` : 'group-shared-exercise';
  return (
    <Sheet dismissLabel="Dismiss shared exercise" onDismiss={onClose} testID="group-shared-exercise-sheet" title={item?.exercise.name} visible={item !== null}>
      {item && state ? (
        <>
          <ValueRow label="Weight entry" value={LOAD_INPUT_MODE_LABELS[item.exercise.load_input_mode]} />
          <ValueRow divider label="Leaderboard" value={item.exercise.group_exercise_name ?? 'None'} />
          {state.primary === 'add' ? (
            <ListRow divider label="Add to my exercises" onPress={() => run(() => void actions.onDirectAdd(item))}
              disabled={isPending} testID={`${itemTestID}-sheet-add`} />
          ) : null}
          {state.primary === 'link' && state.matching ? (
            <ListRow divider label="Link to leaderboard" onPress={() => run(() => void actions.onLinkExisting(item, state.matching!.id))}
              disabled={isPending} testID={`${itemTestID}-sheet-link`} />
          ) : null}
          {state.secondary.includes('customize') ? (
            <ListRow divider label="Customize…" onPress={() => run(() => actions.onCustomize(item))}
              disabled={isPending} testID={`${itemTestID}-customize-btn`} />
          ) : null}
          {state.secondary.includes('add-new') ? (
            <ListRow divider label="Add as new exercise" onPress={() => run(() => void actions.onDirectAdd(item))}
              disabled={isPending} testID={`${itemTestID}-add-new-btn`} />
          ) : null}
        </>
      ) : null}
    </Sheet>
  );
}

const useStyles = makeStyles((roles) => ({
  row: { flexDirection: 'row', alignItems: 'center', gap: uiSpace.sm, paddingRight: uiSpace.md, minHeight: uiGeometry.tapTarget + uiSpace.sm },
  divider: { borderTopWidth: uiBorder.width, borderTopColor: roles.ruleSoft },
  open: { flex: 1, paddingVertical: uiSpace.sm, paddingLeft: uiSpace.lg, gap: uiSpace.xs },
  pressed: { backgroundColor: roles.inset },
}));
