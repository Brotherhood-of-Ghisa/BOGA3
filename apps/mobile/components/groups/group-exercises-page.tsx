import { useRouter } from 'expo-router';
import { useCallback, useEffect } from 'react';
import { Alert } from 'react-native';

import { ActionButton, Icon, ListRow, Notice } from '@/components/ui';
import {
  buildGroupExerciseRows, canManageGroup, describeGroupExerciseWriteError, groupCacheKeys,
  groupExerciseActionSuccessMessage, groupExerciseArchiveConfirmation, useGroupAction, useGroupResource, type GroupExerciseRowViewModel, type GroupSummary,
} from '@/src/groups';
import { archiveCompetitionExercise, listCompetitionExercises } from '@/src/groups/api';
import { competitionLinkExercise } from '@/src/groups/competition-view-model';
import { visibleExerciseRows } from '@/src/groups/exercise-view-model';
import { useGroupExerciseVoting } from '@/src/groups/use-group-exercise-votes';

import { GroupLibraryMenu, useLibraryMenu } from './group-library-menu';
import { GroupLibraryTable, type LibraryListOptions } from './group-library-table';
import { GroupInlineError, GroupLostAccessState, GroupMissingDataState, GroupStateView, pickInlineError } from './group-state-view';
import { GroupOfflineBanner } from './offline-banner';
import { useGroupExerciseLinkFlow } from './use-group-exercise-link-flow';
import { GroupWriteNotice } from './write-notice';

export function GroupExercisesPage({ summary, userId, options, onLostAccess }: {
  summary: GroupSummary; userId: string; options: LibraryListOptions; onLostAccess?: () => void;
}) {
  const router = useRouter();
  const groupId = summary.group_id;
  const { active, registerRefresh } = options;
  const fetcher = useCallback(() => listCompetitionExercises(groupId), [groupId]);
  const exercises = useGroupResource({ userId, cacheKey: groupCacheKeys.groupExercises(groupId),
    fetcher, evictGroupIdOnNotFound: groupId, active });
  const refreshExercises = exercises.refresh;
  const refreshGroup = options.refreshGroup;
  const refreshAccess = useCallback(() => Promise.all([refreshGroup(), refreshExercises()]), [refreshGroup, refreshExercises]);
  const voting = useGroupExerciseVoting(groupId, userId, refreshAccess, false, active);
  const refreshVotes = voting.resource.refresh;
  const refresh = useCallback(() => Promise.all([refreshExercises(), refreshVotes()]).then(() => undefined), [refreshExercises, refreshVotes]);
  useEffect(() => { registerRefresh(refresh); return () => registerRefresh(null); }, [refresh, registerRefresh]);
  const lost = exercises.lostAccess || voting.resource.lostAccess;
  useEffect(() => { if (lost) onLostAccess?.(); }, [lost, onLostAccess]);

  const offline = options.offline || exercises.offline || voting.resource.offline;
  const flow = useGroupExerciseLinkFlow({ groupId, groupName: summary.name, offline });
  const menu = useLibraryMenu();
  const archiveWrite = useGroupAction((exerciseId: string, archived: boolean) => archiveCompetitionExercise(groupId, exerciseId, archived));
  const presented = exercises.data?.exercises.map(competitionLinkExercise) ?? [];
  const byId = new Map(presented.map(exercise => [exercise.group_exercise_id, exercise]));
  const rows = visibleExerciseRows(buildGroupExerciseRows(presented, flow.links.links), options.query, options.inactive);
  const selected = rows.find(row => row.groupExerciseId === menu.id);
  const exercise = selected ? byId.get(selected.groupExerciseId) : undefined;
  const canManage = canManageGroup(summary.my_role);
  const selectedTally = selected && !selected.archived ? voting.tallies?.get(selected.groupExerciseId) : undefined;
  const open = (id: string, detail: boolean) => router.push({
    pathname: '/group/[groupId]/exercises/[exerciseId]/edit',
    params: { groupId, exerciseId: id, ...(detail ? { mode: 'detail' } : {}) },
  });

  const changeArchive = async (exerciseId: string, exerciseName: string, archived: boolean) => {
    flow.setFeedback(null);
    const result = await archiveWrite.run(exerciseId, archived);
    if (result.ok) {
      flow.setFeedback({ tone: 'success', message: groupExerciseActionSuccessMessage(archived ? 'archive' : 'unarchive', exerciseName) });
      await Promise.all([exercises.refreshAfterWrite().completed, voting.resource.refreshAfterWrite().completed]);
    } else {
      flow.setFeedback({ tone: 'error', message: describeGroupExerciseWriteError(result.error) });
      if (result.error.code === 'FORBIDDEN' || result.error.code === 'NOT_FOUND') void refreshGroup();
      await refreshExercises();
    }
  };

  const archive = (id: string, name: string, archived: boolean) => {
    if (archived) { void changeArchive(id, name, false); return; }
    const confirmation = groupExerciseArchiveConfirmation(name);
    Alert.alert(confirmation.title, confirmation.message, [
      { text: 'Cancel', style: 'cancel' },
      { text: confirmation.confirmLabel, style: 'destructive', onPress: () => void changeArchive(id, name, true) },
    ]);
  };

  const error = pickInlineError(exercises.error, voting.resource.error);
  if (lost) return <GroupLostAccessState testID="group-library-lost-access" />;
  if (!exercises.data) return <GroupMissingDataState error={error} offline={offline} onRetry={refresh} testIDPrefix="group-screen-exercises" />;
  return (
    <>
      {offline ? <GroupOfflineBanner lastUpdatedAtMs={exercises.lastUpdatedAtMs} /> : null}
      {error ? <GroupInlineError error={error} onRetry={refresh} testID="group-library-inline-error" /> : null}
      {flow.feedback ? <GroupWriteNotice message={flow.feedback.message} tone={flow.feedback.tone} testID="group-exercises-action-feedback" /> : null}
      {flow.links.failed ? <Notice message="Couldn't read your links on this device." live tone="danger" testID="group-exercises-links-error"
        action={<ActionButton label="Retry" onPress={() => void flow.links.reload()} testID="group-exercises-links-retry" size="compact" variant="outline" />} /> : null}
      {rows.length ? <GroupLibraryTable rows={rows.map(row => ({
        id: `group-exercise-row-${row.groupExerciseId}`, name: row.name, inactive: row.archived,
        status: row.archived ? 'Archived' : undefined, description: row.linkStatus === null ? undefined : row.personalLinks.length ? 'Linked' : 'Not linked',
        tally: voting.tallies?.get(row.groupExerciseId), open: () => open(row.groupExerciseId, true),
        options: () => menu.open(row.groupExerciseId), focusRef: flow.focusRef(row.groupExerciseId),
        disabled: voting.pendingExerciseId === row.groupExerciseId,
      }))} onSort={options.setSort} sort={options.sort} testID="group-exercises-list" />
        : <GroupStateView title={presented.length ? 'No exercises match' : 'No group exercises yet'} testID={presented.length ? 'group-exercises-no-match' : 'group-exercises-empty'} />}
      <GroupLibraryMenu menu={menu} name={selected?.name} vote={selectedTally ? { tally: selectedTally, voting } : undefined}>
        {selected && exercise ? <GroupRowActions row={selected} canManage={canManage} pending={archiveWrite.pending}
          unlinkPending={flow.unlinkPending}
          actions={{
            details: () => menu.afterClose(() => open(selected.groupExerciseId, true)),
            edit: () => menu.afterClose(() => open(selected.groupExerciseId, false)),
            link: () => menu.afterClose(() => flow.openLink(exercise)),
            unlink: () => menu.afterClose(() => flow.openUnlink(exercise, selected.personalLinks)),
            archive: () => menu.afterClose(() => archive(selected.groupExerciseId, selected.name, selected.archived)),
          }} /> : null}
      </GroupLibraryMenu>
      {flow.sheets}
    </>
  );
}


function GroupRowActions({ row, canManage, pending, unlinkPending, actions }: {
  row: GroupExerciseRowViewModel; canManage: boolean; pending: boolean; unlinkPending: boolean;
  actions: { details: () => void; edit: () => void; link: () => void; unlink: () => void; archive: () => void };
}) {
  return (
    <>
      {row.archived ? <ListRow label="Details" leading={<Icon name="info" />} onPress={actions.details} /> : null}
      {row.linkable ? <ListRow label="Link" accessibilityLabel={`Link your exercise to ${row.name}`} leading={<Icon name="link" />}
        onPress={actions.link} testID={`group-exercise-link-button-${row.groupExerciseId}`} /> : null}
      {row.personalLinks.length ? <ListRow label="Unlink" accessibilityLabel={`Unlink your exercise from ${row.name}`} disabled={unlinkPending}
        leading={<Icon name="link" />} onPress={actions.unlink} testID={`group-exercise-unlink-button-${row.groupExerciseId}`} /> : null}
      {canManage && !row.archived ? <ListRow label="Edit rules" leading={<Icon name="pencil" />} onPress={actions.edit} /> : null}
      {canManage ? <ListRow label={row.archived ? 'Restore' : 'Archive'} tone={row.archived ? 'default' : 'danger'}
        accessibilityLabel={`${row.archived ? 'Restore' : 'Archive'} ${row.name}`}
        leading={<Icon name={row.archived ? 'unarchive' : 'archive'} />}
        disabled={pending} onPress={actions.archive} testID={`group-exercise-archive-button-${row.groupExerciseId}`} /> : null}
    </>
  );
}
