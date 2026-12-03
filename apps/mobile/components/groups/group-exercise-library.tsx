import { useRouter } from 'expo-router';
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { ScrollView, View } from 'react-native';

import { Icon, IconButton, ListRow, PageRefreshControl, SearchField, SegmentedControl, Sheet, SwitchRow, makeStyles, uiSpace } from '@/components/ui';
import { canManageGroup, getGroup, groupCacheKeys, useGroupResource } from '@/src/groups';
import { isCompetitionGroupAccessLost, subscribeCompetitionCache } from '@/src/groups/cache';
import type { LibrarySort } from '@/src/groups/library-sort';

import type { LibraryListOptions } from './group-library-table';

import { GroupExercisesPage } from './group-exercises-page';
import { GroupSharedExercisesList } from './group-shared-exercises-list';
import { GroupLostAccessState, GroupMissingDataState } from './group-state-view';
import { useGroupScreenStyles } from './screen-styles';
import { usePullToRefresh } from './use-pull-to-refresh';

const libraries = [
  { value: 'group', label: 'Group' },
  { value: 'shared', label: 'Shared' },
] as const;

type Library = typeof libraries[number]['value'];

export function GroupExerciseLibrary({ groupId, userId, initialLibrary = 'group', active = true, onLostAccess }: {
  groupId: string; userId: string; initialLibrary?: Library; active?: boolean; onLostAccess?: () => void;
}) {
  const styles = useStyles();
  const router = useRouter();
  const screenStyles = useGroupScreenStyles();
  const fetcher = useCallback(() => getGroup(groupId), [groupId]);
  const group = useGroupResource({ userId, cacheKey: groupCacheKeys.group(groupId), fetcher, evictGroupIdOnNotFound: groupId, active });
  const [library, setLibrary] = useState<Library>(initialLibrary);
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<LibrarySort>({ field: 'name', descending: false });
  const [showHistory, setShowHistory] = useState({ group: false, shared: false });
  const [shareOpen, setShareOpen] = useState(false);
  const accessLost = useSyncExternalStore(subscribeCompetitionCache, () => isCompetitionGroupAccessLost(userId, groupId));
  const activeList = useRef<(() => Promise<void>) | null>(null);
  const registerRefresh = useCallback((refresh: (() => Promise<void>) | null) => { activeList.current = refresh; }, []);
  const refreshGroup = group.refresh;
  const refreshAll = useCallback(() => Promise.all([refreshGroup(), activeList.current?.()]), [refreshGroup]);
  const { pulling, onRefresh } = usePullToRefresh(refreshAll);

  useEffect(() => {
    if (group.lostAccess || accessLost) onLostAccess?.();
  }, [group.lostAccess, accessLost, onLostAccess]);

  const summary = group.data?.group;
  const options: LibraryListOptions = { query, sort, setSort, inactive: showHistory[library], active, registerRefresh, refreshGroup, offline: group.offline };
  return (
    <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled"
      refreshControl={<PageRefreshControl onRefresh={onRefresh} refreshing={pulling} />} style={screenStyles.screen}
      testID="group-exercise-library">
      {group.lostAccess || accessLost ? <GroupLostAccessState testID="group-library-lost-access" /> : summary ? <>
        <LibraryToolbar canManage={canManageGroup(summary.my_role)} library={library}
          search={{ query, onChange: setQuery }}
          history={{ value: showHistory[library], onChange: value => setShowHistory({ ...showHistory, [library]: value }) }}
          onCreate={() => { setLibrary('group'); setQuery(''); router.push(`/group/${groupId}/exercises/new`); }}
          onShare={() => { setLibrary('shared'); setQuery(''); setShareOpen(true); }} />
        <SegmentedControl options={libraries} value={library} onChange={setLibrary}
          accessibilityLabel="Exercise library" testIDPrefix="group-library-view" />
        {library === 'group' ? (
          <GroupExercisesPage options={options} summary={summary} userId={userId} onLostAccess={onLostAccess} />
        ) : (
          <GroupSharedExercisesList options={options} summary={summary} userId={userId}
            shareOpen={shareOpen} onShareDismiss={() => setShareOpen(false)} onLostAccess={onLostAccess} />
        )}
      </> : <GroupMissingDataState error={group.error} offline={group.offline} onRetry={onRefresh} testIDPrefix="group-library" />}
    </ScrollView>
  );
}

function LibraryToolbar({ canManage, library, onCreate, onShare, search, history }: {
  canManage: boolean;
  library: Library;
  onCreate: () => void;
  onShare: () => void;
  search: { query: string; onChange: (value: string) => void };
  history: { value: boolean; onChange: (value: boolean) => void };
}) {
  const styles = useStyles();
  const [filters, setFilters] = useState(false);
  const [add, setAdd] = useState(false);
  const queued = useRef<(() => void) | null>(null);
  const choose = (action: () => void) => {
    queued.current = action;
    setAdd(false);
  };
  return (
    <>
      <View style={styles.toolbar}>
        <View style={styles.search}><SearchField accessibilityLabel="Filter exercises by name" placeholder="Filter by name"
          value={search.query} onChangeText={search.onChange} testID="group-library-search" /></View>
        <IconButton accessibilityLabel="Exercise filters" name="sliders" framed onPress={() => setFilters(true)} testID="group-library-filters" />
        <IconButton accessibilityLabel={canManage ? 'Add or share an exercise' : 'Share exercise'} name="plus" tone="accent"
          onPress={canManage ? () => setAdd(true) : onShare} testID="group-library-add" />
      </View>
      <Sheet visible={filters} testID="group-library-filter-sheet" title="Filters" dismissLabel="Dismiss filters" onDismiss={() => setFilters(false)}>
        <SwitchRow label={library === 'group' ? 'Show archived' : 'Show deleted'}
          value={history.value} onValueChange={history.onChange} testID="group-library-toggle-history" />
      </Sheet>
      <Sheet visible={add} testID="group-library-add-sheet" title="Add exercise" dismissLabel="Dismiss add exercise" onDismiss={() => setAdd(false)}
        onDismissed={() => { const action = queued.current; queued.current = null; action?.(); }}>
        <ListRow label="New group exercise" leading={<Icon name="plus" />}
          onPress={() => choose(onCreate)} testID="group-exercises-add-button" />
        <ListRow label="Share exercise" leading={<Icon name="share" />} onPress={() => choose(onShare)} testID="group-library-share" />
      </Sheet>
    </>
  );
}

const useStyles = makeStyles(() => ({
  content: { gap: uiSpace.md },
  toolbar: { flexDirection: 'row', alignItems: 'center', gap: uiSpace.sm },
  search: { flex: 1 },
}));
