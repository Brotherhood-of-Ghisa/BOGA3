import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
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
import { GroupBodyweightRow } from '@/components/groups/group-bodyweight-row';
import { GroupDetailsInline } from '@/components/groups/group-details-inline';
import { GroupMembershipRow } from '@/components/groups/group-membership-row';
import { GroupTimeZoneRow } from '@/components/groups/group-time-zone-row';
import { PredictionsSettingRow } from '@/components/groups/predictions-setting-row';
import { TechniqueVideoSettingRow } from '@/components/groups/technique-video-settings';
import { useGroupDetailsWriter } from '@/components/groups/use-group-details-writer';
import { GroupNotificationMuteRow } from '@/components/notifications/group-mute-row';
import { ChoiceRow, FormSection } from '@/components/ui';
import { useAuth } from '@/src/auth';
import {
  canManageGroup,
  formatMemberCount,
  getGroup,
  groupCacheKeys,
  useGroupResource,
  type GroupGetResult,
  type GroupSummary,
} from '@/src/groups';

const firstParam = (value: string | string[] | undefined): string | null =>
  (Array.isArray(value) ? value[0] : value) ?? null;

/**
 * The group page (groups contract; product D10, D14): the group's settings and
 * nothing else, edited in place. Name and Description (label over text box,
 * saved on leaving the field by an owner or admin); Members (→ the member list,
 * with Invite) and Your membership (role, Leave); the settings card —
 * notifications, Predictions and Bodyweight calculations (owner/admin), the
 * calendar's Time zone; then Exercise library and Shared library (each its own page). The stream,
 * leaderboards, CoWs and meets live on the Groups tab.
 */
export default function GroupScreenRoute() {
  const { isConfigured, user } = useAuth();
  const groupId = firstParam(useLocalSearchParams<{ groupId?: string | string[] }>().groupId);
  if (!isConfigured || !user) {
    return <GroupsSignInRequired isConfigured={isConfigured} />;
  }
  if (!groupId) {
    return <LostAccessState />;
  }
  return <GroupScreenContent groupId={groupId} userId={user.id} />;
}

function LostAccessState() {
  const groupScreenStyles = useGroupScreenStyles();
  return (
    <View style={[groupScreenStyles.screen, groupScreenStyles.content]}>
      <GroupLostAccessState testID="group-screen-lost-access" />
    </View>
  );
}

function GroupScreenContent({ userId, groupId }: { userId: string; groupId: string }) {
  const groupScreenStyles = useGroupScreenStyles();
  const fetcher = useCallback(() => getGroup(groupId), [groupId]);
  const group = useGroupResource<GroupGetResult>({
    userId,
    cacheKey: groupCacheKeys.group(groupId),
    fetcher,
    evictGroupIdOnNotFound: groupId,
  });
  const { pulling, onRefresh } = usePullToRefresh(group.refresh);

  // After removal, hide everything cached (the hook already evicted it).
  if (group.lostAccess) return <LostAccessState />;

  const inlineError = pickInlineError(group.error);
  const refreshControl = <PageRefreshControl onRefresh={onRefresh} refreshing={pulling} />;
  const data = group.data;
  if (!data) {
    return (
      <ScrollView contentContainerStyle={groupScreenStyles.content} refreshControl={refreshControl} style={groupScreenStyles.screen}>
        <GroupMissingDataState error={inlineError} offline={group.offline} onRetry={onRefresh} testIDPrefix="group-screen" />
      </ScrollView>
    );
  }

  return (
    <ScrollView
      automaticallyAdjustKeyboardInsets
      contentContainerStyle={groupScreenStyles.content}
      keyboardShouldPersistTaps="handled"
      refreshControl={refreshControl}
      style={groupScreenStyles.screen}
      testID="group-screen">
      <Stack.Screen options={{ title: data.group.name }} />
      {group.offline ? <GroupOfflineBanner lastUpdatedAtMs={group.lastUpdatedAtMs} /> : null}
      {inlineError ? <GroupInlineError error={inlineError} onRetry={onRefresh} testID="group-screen-inline-error" /> : null}
      <GroupSettings groupId={groupId} key={`${userId}:${groupId}`} offline={group.offline} refreshGroup={group.refresh} summary={data.group} userId={userId} />
    </ScrollView>
  );
}

function GroupSettings({ groupId, userId, summary, offline, refreshGroup }: {
  groupId: string;
  userId: string;
  summary: GroupSummary;
  offline: boolean;
  refreshGroup: () => Promise<void>;
}) {
  const router = useRouter();
  const canManage = canManageGroup(summary.my_role);
  const writer = useGroupDetailsWriter(summary, refreshGroup);
  return (
    <>
      <GroupDetailsInline canEdit={canManage} key={`${userId}:${groupId}`} summary={summary} writer={writer} />
      <FormSection testID="group-screen-membership">
        <ChoiceRow
          accessibilityLabel={`Members, ${formatMemberCount(summary.member_count)}`}
          label="Members"
          onPress={() => router.push(`/group/${groupId}/members`)}
          testID="group-screen-members-link"
          value={formatMemberCount(summary.member_count)}
        />
        <GroupMembershipRow divider summary={summary} />
      </FormSection>
      <FormSection testID="group-screen-settings" title="Settings">
        <GroupNotificationMuteRow divider={false} groupId={groupId} key={`${userId}:${groupId}`} offline={offline} />
        {canManage ? <PredictionsSettingRow divider groupId={groupId} userId={userId} /> : null}
        {canManage ? <TechniqueVideoSettingRow groupId={groupId} userId={userId} /> : null}
        {canManage ? <GroupBodyweightRow divider summary={summary} writer={writer} /> : null}
        <GroupTimeZoneRow canEdit={canManage} divider groupId={groupId} onAccessChange={() => void refreshGroup()} userId={userId} />
      </FormSection>
      <FormSection testID="group-screen-library">
        <ChoiceRow
          label="Exercise library"
          onPress={() => router.push(`/group/${groupId}/exercises`)}
          testID="group-screen-exercise-library-link"
        />
        <ChoiceRow
          divider
          label="Shared library"
          onPress={() => router.push(`/group/${groupId}/shared`)}
          testID="group-screen-shared-library-link"
        />
      </FormSection>
    </>
  );
}
