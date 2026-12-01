import { Stack, useRouter } from 'expo-router';
import { useState } from 'react';
import { Alert, StyleSheet, Text, View } from 'react-native';

import {
  ActionButton,
  Card,
  Icon,
  IconButton,
  ListRow,
  Notice,
  SearchField,
  Sheet,
  uiSpace,
  useUiText,
  useUiTextTone,
} from '@/components/ui';
import {
  buildGroupExerciseRows,
  canManageGroup,
  describeGroupExerciseWriteError,
  groupExerciseActionSuccessMessage,
  groupExerciseArchiveConfirmation,
  useGroupAction,
  type GroupApiError,
  type GroupExercise,
  type GroupResourceState,
  type GroupRole,
} from '@/src/groups';
import { archiveCompetitionExercise } from '@/src/groups/api';
import { competitionLinkExercise } from '@/src/groups/competition-view-model';
import { sortGroupExerciseRows, visibleExerciseRows, type GroupExerciseSort } from '@/src/groups/exercise-view-model';
import type { GroupExerciseVoting } from '@/src/groups/use-group-exercise-votes';
import type { CompetitionExerciseListWire } from '@/src/groups/competition-wire';

import { GroupExerciseRow } from './group-exercise-row';
import { GroupMissingDataState, GroupStateView } from './group-state-view';
import { useGroupExerciseLinkFlow } from './use-group-exercise-link-flow';
import { GroupWriteNotice } from './write-notice';

type GroupExercisesPageProps = {
  groupId: string;
  groupName: string;
  myRole: GroupRole;
  /** The group exercise list through its versioned cache resource, owned by the page. */
  exercises: GroupResourceState<CompetitionExerciseListWire>;
  voting: GroupExerciseVoting;
  offline: boolean;
  error: GroupApiError | null;
  onRetry: () => void;
  /** Re-reads `group_get` after a refusal, so a demoted admin loses the actions. */
  refreshGroup: () => Promise<void>;
};

const runArchiveWrite = (groupId: string, action: 'archive' | 'unarchive', groupExerciseId: string) =>
  archiveCompetitionExercise(groupId, groupExerciseId, action === 'archive');

/**
 * The Exercise library (E0.4; contract): a name filter with owner/admin `Add`
 * beside it, and the group's exercises in one `Card`. Each row
 * opens the exercise page and offers inline voting; `Link` / `Unlink` act on my links (local, so they
 * work offline); the owner and admins archive (confirmed first) or unarchive
 * in place, online only. The header menu selects the order and whether archived rows show.
 */
export function GroupExercisesPage({ groupId, groupName, myRole, exercises, voting, offline, error, onRetry, refreshGroup }: GroupExercisesPageProps) {
  const router = useRouter();
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<GroupExerciseSort>('name');
  const [showArchived, setShowArchived] = useState(false);
  const [menuVisible, setMenuVisible] = useState(false);
  const flow = useGroupExerciseLinkFlow({ groupId, groupName, offline });
  const archiveWrite = useGroupAction(runArchiveWrite);
  const canManage = canManageGroup(myRole);

  const performArchiveWrite = async (action: 'archive' | 'unarchive', exercise: GroupExercise) => {
    flow.setFeedback(null);
    const result = await archiveWrite.run(groupId, action, exercise.group_exercise_id);
    if (result.ok) {
      flow.setFeedback({ tone: 'success', message: groupExerciseActionSuccessMessage(action, exercise.name) });
      void exercises.refresh();
      return;
    }
    flow.setFeedback({ tone: 'error', message: describeGroupExerciseWriteError(result.error) });
    if (result.error.code === 'FORBIDDEN' || result.error.code === 'NOT_FOUND' || result.error.code === 'VALIDATION') {
      void exercises.refresh();
      void refreshGroup();
    }
  };
  const archiveOrRestore = (exercise: GroupExercise) => {
    if (exercise.archived_at_ms !== null) {
      void performArchiveWrite('unarchive', exercise);
      return;
    }
    const confirmation = groupExerciseArchiveConfirmation(exercise.name);
    Alert.alert(confirmation.title, confirmation.message, [
      { text: 'Cancel', style: 'cancel' },
      { text: confirmation.confirmLabel, style: 'destructive', onPress: () => void performArchiveWrite('archive', exercise) },
    ]);
  };

  const header = (
    <View style={styles.header}>
      <Stack.Screen options={{
        headerRight: () => <IconButton accessibilityLabel="Exercise library options" name="more-vertical" nativeHeader
          onPress={() => setMenuVisible(true)} testID="group-exercises-options-button" />,
      }} />
      <View style={styles.filter}>
        <SearchField accessibilityLabel="Filter exercises by name" autoCapitalize="none" autoCorrect={false}
          onChangeText={setQuery} placeholder="Filter by name" testID="group-exercises-filter" value={query} />
      </View>
      {canManage ? (
        <ActionButton accessibilityLabel="Add exercise" label="Add" onPress={() => router.push(`/group/${groupId}/exercises/new`)}
          testID="group-exercises-add-button" variant="outline" />
      ) : null}
    </View>
  );
  const closeMenu = () => setMenuVisible(false);
  const menu = (
    <ExerciseLibraryOptions visible={menuVisible} sort={sort} canSortVotes={voting.tallies !== undefined}
      showArchived={showArchived} onDismiss={closeMenu}
      onSort={(value) => { setSort(value); closeMenu(); }}
      onToggleArchived={() => { setShowArchived(value => !value); closeMenu(); }} />
  );

  if (!exercises.data) {
    return (
      <View style={styles.page}>
        {header}
        {menu}
        <GroupMissingDataState error={error} offline={offline} onRetry={onRetry} testIDPrefix="group-screen-exercises" />
      </View>
    );
  }

  const presented = exercises.data.exercises.map(competitionLinkExercise);
  const byId = new Map(presented.map((exercise) => [exercise.group_exercise_id, exercise]));
  const allRows = buildGroupExerciseRows(presented, flow.links.links);
  const visibleRows = visibleExerciseRows(allRows, query, showArchived);
  const rows = voting.tallies ? sortGroupExerciseRows(visibleRows, voting.tallies, sort) : visibleRows;

  return (
    <View style={styles.page} testID="group-screen-exercises">
      {header}
      {menu}
      {flow.feedback ? <GroupWriteNotice message={flow.feedback.message} testID="group-exercises-action-feedback" tone={flow.feedback.tone} /> : null}
      {voting.message ? <GroupWriteNotice message={voting.message} testID="group-exercise-vote-error" tone="error" /> : null}
      {flow.links.failed ? (
        <Notice
          action={<ActionButton accessibilityLabel="Retry reading links" label="Retry" onPress={() => void flow.links.reload()}
            testID="group-exercises-links-retry" variant="outline" />}
          live
          message="Couldn't read your links on this device, so link status isn't shown."
          testID="group-exercises-links-error"
          tone="danger"
        />
      ) : null}
      {rows.length === 0 ? (
        <EmptyLibrary canManage={canManage} hasAny={allRows.length > 0} hiddenArchived={!showArchived && allRows.some((row) => row.archived)} />
      ) : (
        <Card testID="group-exercises-list">
          {rows.map((row, index) => {
            const exercise = byId.get(row.groupExerciseId) ?? null;
            if (!exercise) return null;
            const tally = voting.tallies?.get(row.groupExerciseId);
            // Delay opening detail until its first read cannot race this row's vote.
            const votePending = voting.pendingExerciseId === row.groupExerciseId;
            return (
              <GroupExerciseRow
                archivePending={archiveWrite.pending}
                divider={index > 0}
                focusRef={flow.focusRef(row.groupExerciseId)}
                key={row.groupExerciseId}
                onArchive={canManage ? () => archiveOrRestore(exercise) : undefined}
                onLink={row.linkable && !flow.unlinkPending ? () => flow.openLink(exercise) : undefined}
                onOpen={() => router.push(`/group/${groupId}/exercises/${row.groupExerciseId}/edit`)}
                openDisabled={votePending}
                onUnlink={row.personalLinks.length > 0 ? () => flow.openUnlink(exercise, row.personalLinks) : undefined}
                row={row}
                tally={tally}
                onVote={tally && !row.archived ? direction => void voting.submit(tally, direction) : undefined}
                voteDisabled={offline || voting.disabled}
                unlinkPending={flow.unlinkPending}
              />
            );
          })}
        </Card>
      )}
      {flow.sheets}
    </View>
  );
}

const sortOptions = [
  { value: 'name', label: 'Alphabetical' },
  { value: 'most-fav', label: 'Most fav' },
] as const;

function ExerciseLibraryOptions({ visible, sort, canSortVotes, showArchived, onDismiss, onSort, onToggleArchived }: {
  visible: boolean;
  sort: GroupExerciseSort;
  canSortVotes: boolean;
  showArchived: boolean;
  onDismiss: () => void;
  onSort: (sort: GroupExerciseSort) => void;
  onToggleArchived: () => void;
}) {
  const text = useUiText();
  const tone = useUiTextTone();
  return (
    <Sheet dismissLabel="Dismiss exercise library options" onDismiss={onDismiss}
      testID="group-exercises-options-sheet" title="Exercise library" visible={visible}>
      <Text allowFontScaling={false} accessibilityRole="header" style={[text.label, tone.muted, styles.sortHeading]}>Sort by</Text>
      {sortOptions.map(({ value, label }) => (
        <ListRow key={value} divider checked={sort === value} disabled={value !== 'name' && !canSortVotes}
          label={label} onPress={() => onSort(value)}
          trailing={sort === value ? <Icon name="check" size="md" /> : undefined}
          testID={`group-exercises-sort-${value}`} />
      ))}
      <ListRow divider
        checked={showArchived}
        label={showArchived ? 'Hide archived' : 'Show archived'}
        leading={<Icon colorRole="inkMuted" name="archive" size="md" />}
        onPress={onToggleArchived}
        testID="group-exercises-toggle-archived"
      />
    </Sheet>
  );
}

function EmptyLibrary({ canManage, hasAny, hiddenArchived }: { canManage: boolean; hasAny: boolean; hiddenArchived: boolean }) {
  if (!hasAny) {
    return (
      <GroupStateView
        body={canManage ? 'Add an exercise so members can link theirs and compare.' : 'Admins add exercises here.'}
        testID="group-exercises-empty"
        title="No group exercises yet"
      />
    );
  }
  return (
    <GroupStateView
      body={hiddenArchived ? 'Archived exercises are hidden. Show them from the options menu.' : undefined}
      testID="group-exercises-no-match"
      title="No exercises match"
    />
  );
}

const styles = StyleSheet.create({
  page: { gap: uiSpace.md },
  // The filter and Add share one bar.
  header: { flexDirection: 'row', alignItems: 'center', gap: uiSpace.sm },
  filter: { flex: 1 },
  sortHeading: { paddingHorizontal: uiSpace.lg, paddingBottom: uiSpace.sm },
});
