import { useLocalSearchParams } from 'expo-router';
import { useCallback } from 'react';
import { ScrollView, View } from 'react-native';
import { PageRefreshControl } from '@/components/ui/page-refresh-control';

import {
  GroupExercisesPage,
  GroupInlineError,
  GroupLostAccessState,
  GroupMissingDataState,
  GroupOfflineBanner,
  GroupsSignInRequired,
  pickInlineError,
  useGroupScreenStyles,
  usePullToRefresh,
} from '@/components/groups';
import { useAuth } from '@/src/auth';
import type { CompetitionExerciseListWire } from '@/src/groups/competition-wire';
import { useGroupExerciseVoting } from '@/src/groups/use-group-exercise-votes';
import {
  getGroup,
  groupCacheKeys,
  listCompetitionExercises,
  useGroupResource,
  type GroupGetResult,
} from '@/src/groups';

const firstParam = (value: string | string[] | undefined): string | null =>
  (Array.isArray(value) ? value[0] : value) ?? null;

/**
 * The group's Exercise library, opened from the group page: the group's
 * exercises with inline voting, sorting, and link / unlink for every member, and
 * owner/admin Add exercise and Archive / Unarchive. The Shared library is its own page.
 */
export default function GroupExerciseLibraryRoute() {
  const { isConfigured, user } = useAuth();
  const groupId = firstParam(useLocalSearchParams<{ groupId?: string | string[] }>().groupId);
  if (!isConfigured || !user) {
    return <GroupsSignInRequired isConfigured={isConfigured} />;
  }
  if (!groupId) {
    return <LostAccessState />;
  }
  return <GroupExerciseLibraryContent key={`${user.id}:${groupId}`} groupId={groupId} userId={user.id} />;
}

function LostAccessState() {
  const groupScreenStyles = useGroupScreenStyles();
  return (
    <View style={[groupScreenStyles.screen, groupScreenStyles.content]}>
      <GroupLostAccessState testID="group-library-lost-access" />
    </View>
  );
}

function GroupExerciseLibraryContent({ userId, groupId }: { userId: string; groupId: string }) {
  const groupScreenStyles = useGroupScreenStyles();
  const fetcher = useCallback(() => getGroup(groupId), [groupId]);
  const group = useGroupResource<GroupGetResult>({ userId, cacheKey: groupCacheKeys.group(groupId), fetcher, evictGroupIdOnNotFound: groupId });
  const exercisesFetcher = useCallback(() => listCompetitionExercises(groupId), [groupId]);
  const exercises = useGroupResource<CompetitionExerciseListWire>({
    userId, cacheKey: groupCacheKeys.groupExercises(groupId), fetcher: exercisesFetcher, evictGroupIdOnNotFound: groupId,
  });
  const refreshGroup = group.refresh;
  const refreshExercises = exercises.refresh;
  const refreshAccess = useCallback(() => Promise.all([refreshGroup(), refreshExercises()]), [refreshGroup, refreshExercises]);
  const voting = useGroupExerciseVoting(groupId, userId, refreshAccess);
  const { resource: votes } = voting;
  const refreshVotes = votes.refresh;
  const refreshAll = useCallback(() => Promise.all([refreshGroup(), refreshExercises(), refreshVotes()]), [refreshGroup, refreshExercises, refreshVotes]);
  const { pulling, onRefresh } = usePullToRefresh(refreshAll);

  if (group.lostAccess || exercises.lostAccess || votes.lostAccess) return <LostAccessState />;

  const offline = group.offline || exercises.offline || votes.offline;
  const inlineError = pickInlineError(group.error, exercises.error, votes.error);
  const refreshControl = <PageRefreshControl onRefresh={onRefresh} refreshing={pulling} />;
  const summary = group.data?.group ?? null;

  return (
    <ScrollView contentContainerStyle={groupScreenStyles.content} keyboardShouldPersistTaps="handled" refreshControl={refreshControl} style={groupScreenStyles.screen}
      testID="group-library-screen">
      {offline ? <GroupOfflineBanner lastUpdatedAtMs={exercises.lastUpdatedAtMs ?? group.lastUpdatedAtMs} /> : null}
      {summary && inlineError ? <GroupInlineError error={inlineError} onRetry={onRefresh} testID="group-library-inline-error" /> : null}
      {summary ? (
        <GroupExercisesPage
          error={inlineError}
          exercises={exercises}
          groupId={groupId}
          groupName={summary.name}
          myRole={summary.my_role}
          offline={offline}
          onRetry={onRefresh}
          refreshGroup={refreshGroup}
          voting={voting}
        />
      ) : (
        <GroupMissingDataState error={inlineError} offline={offline} onRetry={onRefresh} testIDPrefix="group-library" />
      )}
    </ScrollView>
  );
}
