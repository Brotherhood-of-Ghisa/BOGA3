import { useRouter } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Alert, Keyboard, ScrollView, View } from 'react-native';

import { useOpenExerciseEditor } from '@/components/exercise-catalog/exercise-editor-request';
import {
  ActionButton, FormField, Icon, ListRow, SearchField, Sheet, makeStyles, uiSpace,
} from '@/components/ui';
import { bootstrapLocalDataLayer } from '@/src/data/bootstrap';
import { normalizeExerciseGraphInput, saveExerciseCatalogExercise, type ExerciseCatalogExercise } from '@/src/data/exercise-catalog';
import { useExerciseCatalog } from '@/src/exercise-catalog/cache';
import { canManageGroup, groupCacheKeys, useGroupAction, useGroupResource, type GroupSummary } from '@/src/groups';
import { adoptGroupSharedExercise, deleteGroupSharedExercise, listCompetitionExercises, listGroupSharedLibrary } from '@/src/groups/api';
import { deleteRetiredGroupResource, retireForbiddenGroupResource } from '@/src/groups/cache';
import type { CompetitionExerciseWire, GroupSharedLibraryItem } from '@/src/groups/competition-wire';
import { publishExerciseSnapshot, sharedExerciseImportInput } from '@/src/groups/shared-exercise-import';
import { formatMemberName } from '@/src/groups/stream-view-model';
import { useGroupExerciseVoting } from '@/src/groups/use-group-exercise-votes';

import { GroupLibraryMenu, useLibraryMenu } from './group-library-menu';
import { GroupLibraryTable, type LibraryListOptions } from './group-library-table';
import { GroupInlineError, GroupLostAccessState, GroupMissingDataState, GroupStateView, pickInlineError } from './group-state-view';
import { GroupOfflineBanner } from './offline-banner';
import { GroupWriteNotice } from './write-notice';

type SharedExercisesProps = {
  summary: GroupSummary;
  userId: string;
  options: LibraryListOptions;
  shareOpen: boolean;
  onShareDismiss: () => void;
  onLostAccess?: () => void;
};
type Feedback = { tone: 'error' | 'success'; message: string };
type AdoptionDraft = { item: GroupSharedLibraryItem; name: string; matches: readonly CompetitionExerciseWire[] };

export function GroupSharedExercisesList({ summary, userId, options, shareOpen, onShareDismiss, onLostAccess }: SharedExercisesProps) {
  const router = useRouter();
  const groupId = summary.group_id;
  const { menuOptions, menu, feedback, adoption, share, archive, resource, voting, catalog } =
    useSharedLibrary({ summary, userId, options, onShareDismiss });
  const lost = resource.lostAccess || voting.resource.lostAccess;
  useEffect(() => { if (lost) onLostAccess?.(); }, [lost, onLostAccess]);

  const openShared = (item: GroupSharedLibraryItem) => router.push({
    pathname: '/group/[groupId]/shared/[exerciseId]',
    params: { groupId, exerciseId: item.id },
  });
  const openGroup = (exerciseId: string, browse: boolean) => router.push({
    pathname: '/group/[groupId]/exercises/[exerciseId]/edit',
    params: { groupId, exerciseId, ...(browse ? { mode: 'detail' } : {}) },
  });

  const shared = resource.data?.shared_exercises ?? [];
  const query = options.query.trim().toLowerCase();
  const authorize = (item: GroupSharedLibraryItem) => canManageGroup(summary.my_role) || item.shared_by.user_id === userId;
  const liveRead = resource.dataReadEpoch >= 0 && !resource.offline && !resource.error;
  const rows = shared.filter(item => (item.deleted_at_ms === null ||
    (options.inactive && (item.shared_by.user_id === userId || (liveRead && authorize(item)))))
    && item.exercise.name.toLowerCase().includes(query));
  const selected = rows.find(item => item.id === menu.id);
  const addedNames = new Set(catalog.exercises.filter(exercise => !exercise.deletedAt).map(exercise => exercise.name.trim().toLowerCase()));
  const isAdded = (item: GroupSharedLibraryItem) => addedNames.has(item.exercise.name.trim().toLowerCase());
  const selectedTally = selected && selected.deleted_at_ms === null ? voting.tallies?.get(selected.id) : undefined;
  const offline = options.offline || resource.offline || voting.resource.offline;
  const error = pickInlineError(resource.error, voting.resource.error);

  if (lost) return <GroupLostAccessState testID="group-shared-lost-access" />;
  return (
    <>
      {offline ? <GroupOfflineBanner lastUpdatedAtMs={resource.lastUpdatedAtMs} /> : null}
      {resource.data && error ? <GroupInlineError error={error} onRetry={resource.refresh} testID="group-shared-inline-error" /> : null}
      {feedback ? <GroupWriteNotice message={feedback.message} tone={feedback.tone} testID="group-shared-exercises-feedback" /> : null}
      {resource.data ? rows.length ? <GroupLibraryTable rows={rows.map(item => ({
        id: `group-shared-exercise-${item.id}`, name: item.exercise.name, inactive: item.deleted_at_ms !== null,
        status: item.deleted_at_ms !== null ? 'Deleted' : undefined,
        description: isAdded(item) ? 'In your exercises'
          : item.shared_by.user_id === userId ? 'Shared by you' : `Shared by ${formatMemberName(item.shared_by.username)}`,
        tally: voting.tallies?.get(item.id), open: () => openShared(item), options: () => menu.open(item.id),
      }))} sort={options.sort} onSort={options.setSort} testID="group-shared-exercises-list" />
        : <GroupStateView title={shared.length ? 'No exercises match' : 'No shared exercises yet'} testID="group-shared-exercises-empty" />
        : <GroupMissingDataState error={error} offline={offline} onRetry={resource.refresh} testIDPrefix="group-shared" />}
      <GroupLibraryMenu menu={menu} name={selected?.exercise.name} vote={selectedTally ? { tally: selectedTally, voting } : undefined}>
        {selected ? <SharedActions item={selected} canDelete={authorize(selected)} canAdopt={canManageGroup(summary.my_role)}
          pending={menuOptions.pending} added={isAdded(selected)}
          actions={{
            details: () => menu.afterClose(() => openShared(selected)),
            add: () => menu.afterClose(() => void menuOptions.add(selected)),
            adopt: () => menu.afterClose(() => void adoption.run(selected)),
            group: (id) => menu.afterClose(() => openGroup(id, true)),
            delete: () => menu.afterClose(() => archive(selected)),
          }} /> : null}
      </GroupLibraryMenu>
      <ShareExercisePicker visible={shareOpen} onDismiss={onShareDismiss} exercises={catalog.exercises} onShare={share} />
      <AdoptionReview draft={adoption.draft} onDismiss={() => adoption.setDraft(null)}
        onRename={name => adoption.setDraft(draft => draft ? { ...draft, name } : null)}
        onAdopt={draft => void adoption.run(draft.item, draft.name)} pending={menuOptions.pending}
        onView={id => { adoption.setDraft(null); openGroup(id, true); }} />
    </>
  );
}

function SharedActions({ item, canDelete, canAdopt, added, pending, actions }: {
  item: GroupSharedLibraryItem;
  canDelete: boolean; canAdopt: boolean; added: boolean; pending: boolean;
  actions: { details: () => void; add: () => void; adopt: () => void; group: (id: string) => void; delete: () => void };
}) {
  const related = item.exercise.group_exercise_id;
  if (item.deleted_at_ms !== null) return <ListRow label="Details" leading={<Icon name="info" />} onPress={actions.details} />;
  return (
    <>
      {!added ? <ListRow label="Add" leading={<Icon name="plus" />} onPress={actions.add} disabled={pending}
        testID={`group-shared-exercise-${item.id}-add-btn`} /> : null}
      {related ? <ListRow label="View" accessibilityLabel="View group exercise" leading={<Icon name="info" />} onPress={() => actions.group(related)} />
        : canAdopt ? <ListRow label="Adopt" leading={<Icon name="copy" />} disabled={pending} onPress={actions.adopt} /> : null}
      {canDelete ? <ListRow label="Delete" leading={<Icon name="trash" />} tone="danger"
        disabled={pending} onPress={actions.delete} testID={`group-shared-exercise-${item.id}-delete-btn`} /> : null}
    </>
  );
}

function useSharedLibrary({ summary, userId, options, onShareDismiss }: Pick<SharedExercisesProps, 'summary' | 'userId' | 'options' | 'onShareDismiss'>) {
  const groupId = summary.group_id;
  const { active, registerRefresh } = options;
  const fetcher = useCallback(() => listGroupSharedLibrary(groupId), [groupId]);
  const resource = useGroupResource({ userId, cacheKey: groupCacheKeys.sharedLibrary(groupId), fetcher, evictGroupIdOnNotFound: groupId, active });
  const refreshLibrary = resource.refresh;
  const refreshGroup = options.refreshGroup;
  const refreshAccess = useCallback(() => Promise.all([refreshGroup(), refreshLibrary()]), [refreshGroup, refreshLibrary]);
  const voting = useGroupExerciseVoting(groupId, userId, refreshAccess, true, active);
  const refreshVotes = voting.resource.refresh;
  const refresh = useCallback(() => Promise.all([refreshLibrary(), refreshVotes()]).then(() => undefined), [refreshLibrary, refreshVotes]);
  useEffect(() => { registerRefresh(refresh); return () => registerRefresh(null); }, [refresh, registerRefresh]);

  const catalog = useExerciseCatalog();
  const openEditor = useOpenExerciseEditor();
  const menu = useLibraryMenu();
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [draft, setDraft] = useState<AdoptionDraft | null>(null);
  const [importing, setImporting] = useState(false);
  const shareWrite = useGroupAction((exercise: ExerciseCatalogExercise) => publishExerciseSnapshot(groupId, exercise));
  const deleteWrite = useGroupAction((id: string) => deleteGroupSharedExercise(groupId, id));
  const adoptWrite = useGroupAction((id: string, name?: string) => adoptGroupSharedExercise(groupId, id, name));
  const setResult = (ok: boolean, message: string) => setFeedback({ tone: ok ? 'success' : 'error', message });

  const refreshAfterWrite = () => Promise.all([resource.refreshAfterWrite().completed, voting.resource.refreshAfterWrite().completed]);
  const add = async (item: GroupSharedLibraryItem) => {
    if (importing) return;
    const input = sharedExerciseImportInput({ ...item.exercise, recording_mode: item.recording_mode });
    const muscleIds = new Set(Object.keys(catalog.muscleGroupsById));
    try {
      normalizeExerciseGraphInput(input, muscleIds);
    } catch {
      openEditor({ title: 'Customize shared exercise',
        prefill: { ...input, mappings: input.mappings.filter(mapping => muscleIds.has(mapping.muscleGroupId)) },
        onSave: saveExerciseCatalogExercise, onSaved: exercise => setResult(true, `Added "${exercise.name}" to your exercises.`) });
      return;
    }
    setImporting(true);
    try {
      await saveExerciseCatalogExercise(input);
      setResult(true, `Added "${item.exercise.name}" to your exercises.`);
    } catch (error) {
      setResult(false, error instanceof Error ? error.message : 'Could not add exercise.');
    } finally {
      setImporting(false);
    }
  };

  const share = async (exercise: ExerciseCatalogExercise) => {
    onShareDismiss();
    if (shareWrite.pending) return;
    const result = await shareWrite.run(exercise);
    setResult(result.ok, result.ok ? `Shared "${exercise.name}" with ${summary.name}.` : result.error.message);
    if (result.ok) await refreshAfterWrite();
  };

  const archive = (item: GroupSharedLibraryItem) => Alert.alert('Delete shared exercise?', item.exercise.name, [
    { text: 'Cancel', style: 'cancel' },
    { text: 'Delete', style: 'destructive', onPress: () => void (async () => {
      const result = await deleteWrite.run(item.id);
      if (result.ok) {
        const key = groupCacheKeys.techniqueVideos(groupId, item.id, true);
        retireForbiddenGroupResource(userId, key);
        void bootstrapLocalDataLayer().then(database => deleteRetiredGroupResource(database, userId, key)).catch(() => undefined);
      }
      setResult(result.ok, result.ok ? 'Shared exercise deleted.' : result.error.message);
      await (result.ok ? refreshAfterWrite() : refresh());
    })() },
  ]);

  const adopt = async (item: GroupSharedLibraryItem, name?: string) => {
    const result = await adoptWrite.run(item.id, name);
    if (result.ok) {
      setDraft(null);
      setResult(true, `Added "${result.value.exercise.name}" to Group.`);
      await refreshAfterWrite();
    } else if (result.error.code === 'DUPLICATE') {
      const matches = await listCompetitionExercises(groupId).then(data => data.exercises.filter(
        exercise => exercise.name.toLowerCase() === (name ?? item.exercise.name).trim().toLowerCase(),
      )).catch(() => []);
      setDraft({ item, name: name ?? item.exercise.name, matches });
    } else {
      setDraft(null);
      setResult(false, result.error.message);
      if (result.error.code === 'FORBIDDEN' || result.error.code === 'NOT_FOUND') void refreshAccess();
    }
  };

  return { menuOptions: { add, pending: importing || shareWrite.pending || deleteWrite.pending || adoptWrite.pending },
    menu, feedback, adoption: { draft, setDraft, run: adopt }, share, archive, resource, voting, catalog };
}

function ShareExercisePicker({ visible, onDismiss, exercises, onShare }: {
  visible: boolean; onDismiss: () => void; exercises: readonly ExerciseCatalogExercise[]; onShare: (exercise: ExerciseCatalogExercise) => Promise<void>;
}) {
  const styles = useStyles();
  const [query, setQuery] = useState('');
  const candidates = exercises.filter(exercise => !exercise.deletedAt && exercise.name.toLowerCase().includes(query.trim().toLowerCase()));
  return (
    <Sheet dismissLabel="Dismiss exercise picker" title="Share exercise" onDismiss={onDismiss}
      onDismissed={() => setQuery('')} visible={visible} keyboardAvoiding testID="group-share-exercise-sheet">
      <View style={styles.fields}>
        <SearchField accessibilityLabel="Filter personal exercises" value={query} onChangeText={setQuery}
          placeholder="Filter by name" testID="group-share-exercise-search" />
      </View>
      <ScrollView style={styles.picker} keyboardShouldPersistTaps="handled">
        {candidates.length ? candidates.map(exercise => <ListRow key={exercise.id} label={exercise.name}
          onPress={() => { Keyboard.dismiss(); void onShare(exercise); }} testID={`group-share-exercise-option-${exercise.id}`} />)
          : <GroupStateView title="No exercises match" testID="group-share-no-match" />}
      </ScrollView>
    </Sheet>
  );
}

function AdoptionReview({ draft, onDismiss, onRename, onAdopt, pending, onView }: {
  draft: AdoptionDraft | null; onDismiss: () => void; onRename: (name: string) => void;
  onAdopt: (draft: AdoptionDraft) => void; pending: boolean; onView: (id: string) => void;
}) {
  const styles = useStyles();
  return (
    <Sheet visible={draft !== null} title="Name already in Group" dismissLabel="Dismiss adoption review"
      onDismiss={onDismiss} keyboardAvoiding>
      {draft ? <>
        {draft.matches.map(exercise => <ListRow key={exercise.group_exercise_id} label={exercise.name}
          trailing={<Icon name="chevron-right" />} onPress={() => onView(exercise.group_exercise_id)} />)}
        <View style={styles.fields}>
          <FormField label="Exercise name" face="text" value={draft.name} onChangeText={onRename} />
          <ActionButton label="Adopt" onPress={() => onAdopt(draft)} disabled={pending || !draft.name.trim()} variant="primary" />
        </View>
      </> : null}
    </Sheet>
  );
}

const useStyles = makeStyles(() => ({
  fields: { padding: uiSpace.lg, gap: uiSpace.md },
  picker: { maxHeight: 360 },
}));
