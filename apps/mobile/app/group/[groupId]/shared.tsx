import { useLocalSearchParams } from 'expo-router';
import { useCallback } from 'react';
import { ScrollView, View } from 'react-native';
import { PageRefreshControl } from '@/components/ui/page-refresh-control';

import {
  GroupInlineError,
  GroupLostAccessState,
  GroupMissingDataState,
  GroupOfflineBanner,
  GroupsSignInRequired,
  pickInlineError,
  useGroupScreenStyles,
  usePullToRefresh,
} from '@/components/groups';
import { GroupSharedExercisesList } from '@/components/groups/group-shared-exercises-list';
import { useAuth } from '@/src/auth';
import { getGroup, groupCacheKeys, useGroupResource, type GroupGetResult } from '@/src/groups';

const firstParam = (value: string | string[] | undefined): string | null =>
  (Array.isArray(value) ? value[0] : value) ?? null;

/**
 * The group's Shared library, opened from the group page: exercises members
 * shared with the group, to add to my own or link, share one of mine, and
 * remove a share (its sharer, the owner or an admin).
 */
export default function GroupSharedLibraryRoute() {
  const { isConfigured, user } = useAuth();
  const groupId = firstParam(useLocalSearchParams<{ groupId?: string | string[] }>().groupId);
  if (!isConfigured || !user) {
    return <GroupsSignInRequired isConfigured={isConfigured} />;
  }
  if (!groupId) {
    return <LostAccessState />;
  }
  return <GroupSharedLibraryContent groupId={groupId} userId={user.id} />;
}

function LostAccessState() {
  const groupScreenStyles = useGroupScreenStyles();
  return (
    <View style={[groupScreenStyles.screen, groupScreenStyles.content]}>
      <GroupLostAccessState testID="group-shared-lost-access" />
    </View>
  );
}

function GroupSharedLibraryContent({ userId, groupId }: { userId: string; groupId: string }) {
  const groupScreenStyles = useGroupScreenStyles();
  const fetcher = useCallback(() => getGroup(groupId), [groupId]);
  const group = useGroupResource<GroupGetResult>({ userId, cacheKey: groupCacheKeys.group(groupId), fetcher, evictGroupIdOnNotFound: groupId });
  const { pulling, onRefresh } = usePullToRefresh(group.refresh);

  if (group.lostAccess) return <LostAccessState />;

  const inlineError = pickInlineError(group.error);
  const summary = group.data?.group ?? null;
  return (
    <ScrollView contentContainerStyle={groupScreenStyles.content} keyboardShouldPersistTaps="handled"
      refreshControl={<PageRefreshControl onRefresh={onRefresh} refreshing={pulling} />} style={groupScreenStyles.screen}
      testID="group-shared-screen">
      {group.offline ? <GroupOfflineBanner lastUpdatedAtMs={group.lastUpdatedAtMs} /> : null}
      {summary && inlineError ? <GroupInlineError error={inlineError} onRetry={onRefresh} testID="group-shared-inline-error" /> : null}
      {summary ? (
        <GroupSharedExercisesList groupId={groupId} groupName={summary.name} myRole={summary.my_role} offline={group.offline} userId={userId} />
      ) : (
        <GroupMissingDataState error={inlineError} offline={group.offline} onRetry={onRefresh} testIDPrefix="group-shared" />
      )}
    </ScrollView>
  );
}
