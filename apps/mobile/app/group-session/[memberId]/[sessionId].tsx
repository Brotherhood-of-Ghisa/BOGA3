import { useDateFormat } from '@/src/preferences/hooks';
import { Stack, useLocalSearchParams, useRouter, type Href } from 'expo-router';
import { useCallback, useEffect } from 'react';
import { ActiveFriendWorkout } from '@/components/groups/active-friend-workout';
import { PageRefreshControl } from '@/components/ui/page-refresh-control';

import {
  FriendSessionContent,
  GroupInlineError,
  GroupMissingDataState,
  GroupOfflineBanner,
  GroupSessionHeaderTitle,
  GroupStateView,
  GroupsSignInRequired,
  pickInlineError,
  usePullToRefresh,
} from '@/components/groups';
import { IconButton } from '@/components/ui/icon-button';
import { ScreenScroll } from '@/components/ui/screen';
import { useAuth } from '@/src/auth';
import { groupSessionEyebrow, groupSessionTitle } from '@/src/groups/competition-session-records-view-model';
import type { CompetitionSessionDetailWire, CompetitionSessionRecordWire, CompetitionSessionRecordsWire,
  CompetitionSessionWire } from '@/src/groups/competition-wire';
import {
  getCompetitionSession,
  getCompetitionSessionRecords,
  getGroup,
  groupCacheKeys,
  useGroupOnlinePages,
  useGroupResource,
  useNetworkOnline,
  type GroupGetResult,
} from '@/src/groups';
import { useOpenActiveWorkout } from '@/components/navigation/use-open-main-tab';
import { forgetWorkoutWatch } from '@/src/groups/workout-watch-intent';

const firstParam = (value: string | string[] | undefined): string | null =>
  (Array.isArray(value) ? value[0] : value) ?? null;

// The records read is one online page: nothing is cached (like a full board).
const selectRecords = (page: CompetitionSessionRecordsWire) => page.records;
const noCursor = () => null;
const noMore = () => false;
const recordKey = (record: CompetitionSessionRecordWire) => record.event.event_id;

/**
 * The group session view (groups contract): a member's shared session as the
 * group sees it, read-only, cache first. The header names the group, the
 * member and the day; on my own session its one action opens the full
 * session. `completed-session/[sessionId].tsx` is deliberately not reused;
 * both draw their exercises with `components/session-detail/`.
 */
export default function GroupSessionRoute() {
  const params = useLocalSearchParams<{ memberId?: string | string[]; sessionId?: string | string[]; groupId?: string | string[] }>();
  const groupId = firstParam(params.groupId);
  const memberId = firstParam(params.memberId);
  const sessionId = firstParam(params.sessionId);
  const { isConfigured, user } = useAuth();
  if (!isConfigured || !user) {
    return <GroupsSignInRequired isConfigured={isConfigured} />;
  }
  if (!groupId || !memberId || !sessionId) {
    return <UnavailableState />;
  }
  return <GroupSessionContent key={JSON.stringify([user.id, groupId, memberId, sessionId])} groupId={groupId} memberId={memberId} sessionId={sessionId} userId={user.id} />;
}

function UnavailableState() {
  return (
    <GroupStateView
      body="It was deleted, or you're no longer in a group it was shared with."
      testID="group-session-unavailable"
      title="This session is no longer available"
    />
  );
}


/** The native header: which group's view, whose session and when; on my own session, the full-session action. */
function GroupSessionHeader({ session, groupName, userId }: { session: CompetitionSessionWire | null; groupName: string | null; userId: string }) {
  const dateFormat = useDateFormat();
  const router = useRouter();
  const openActiveWorkout = useOpenActiveWorkout();
  // My own session's full view: the workout in progress on Train while it runs, else View Session.
  const openFullSession = (target: CompetitionSessionWire) =>
    target.status === 'completed'
      ? router.push(`/completed-session/${encodeURIComponent(target.session_id)}` as Href)
      : openActiveWorkout(target.session_id);
  return (
    <Stack.Screen
      options={{
        headerTitle: session
          ? () => <GroupSessionHeaderTitle eyebrow={groupSessionEyebrow(groupName)} title={groupSessionTitle(session, userId, dateFormat)} />
          : 'Session',
        headerRight: session?.member.user_id === userId
          ? () => (
            <IconButton
              accessibilityLabel="View full session"
              name="arrow-up-right"
              onPress={() => openFullSession(session)}
              testID="group-session-full-view"
            />
          )
          : undefined,
      }}
    />
  );
}

function GroupSessionContent({ userId, groupId, memberId, sessionId }: { userId: string; groupId: string; memberId: string; sessionId: string }) {
  const online = useNetworkOnline();
  const fetcher = useCallback(() => getCompetitionSession(groupId,memberId,sessionId), [groupId,memberId,sessionId]);
  // NOT_FOUND deletes this entry from the cache (the hook evicts its own key).
  const detail = useGroupResource<CompetitionSessionDetailWire>({
    userId,
    cacheKey: groupCacheKeys.session(groupId,memberId,sessionId),
    fetcher,
    evictGroupIdOnNotFound: groupId,
  });
  const groupFetcher = useCallback(() => getGroup(groupId), [groupId]);
  const group = useGroupResource<GroupGetResult>({ userId, cacheKey: groupCacheKeys.group(groupId), fetcher: groupFetcher, evictGroupIdOnNotFound: groupId });
  const session = detail.data?.session ?? null;
  const activeFriend = session?.status === 'active' && session.member.user_id !== userId;
  const watchEnded = detail.lostAccess || (session !== null && !activeFriend);
  useEffect(() => {
    if (watchEnded) forgetWorkoutWatch({ groupId, memberId, sessionId });
  }, [watchEnded, groupId, memberId, sessionId]);
  const fetchRecords = useCallback(() => getCompetitionSessionRecords(groupId,memberId,sessionId), [groupId,memberId,sessionId]);
  const records = useGroupOnlinePages<CompetitionSessionRecordsWire, CompetitionSessionRecordWire, null>({ userId, groupId,
    viewKey: session?.status === 'completed' ? `${memberId}|${sessionId}` : null, fetchPage: fetchRecords, selectItems: selectRecords, selectCursor: noCursor,
    selectHasMore: noMore, itemKey: recordKey });
  const refreshAll = useCallback(async () => { await Promise.all([detail.refresh(), records.refresh()]); }, [detail, records]);
  const { pulling, onRefresh } = usePullToRefresh(refreshAll);
  const inlineError = pickInlineError(detail.error);
  // A failed records read says so; it never passes for a session without records.
  const recordsError = session && !inlineError ? pickInlineError(records.error) : null;

  if (session && activeFriend && !detail.lostAccess) return (
    <>
      <GroupSessionHeader groupName={group.data?.group.name ?? null} session={session} userId={userId} />
      <ActiveFriendWorkout groupId={groupId} session={session} online={online !== false && !detail.offline}
        reloadSummary={detail.refresh} refreshControl={<PageRefreshControl onRefresh={onRefresh} refreshing={pulling} />}>
        {detail.offline ? <GroupOfflineBanner lastUpdatedAtMs={detail.lastUpdatedAtMs} /> : null}
        {inlineError ? <GroupInlineError error={inlineError} onRetry={onRefresh} testID="group-session-inline-error" /> : null}
      </ActiveFriendWorkout>
    </>
  );

  return (
    <ScreenScroll
      refreshControl={<PageRefreshControl onRefresh={onRefresh} refreshing={pulling} />}
      testID="group-session-screen">
      <GroupSessionHeader groupName={group.data?.group.name ?? null} session={session} userId={userId} />
      {detail.lostAccess || records.lostAccess ? (
        <UnavailableState />
      ) : (
        <>
          {detail.offline ? <GroupOfflineBanner lastUpdatedAtMs={detail.lastUpdatedAtMs} /> : null}
          {session && inlineError ? (
            <GroupInlineError error={inlineError} onRetry={onRefresh} testID="group-session-inline-error" />
          ) : null}
          {recordsError ? (
            <GroupInlineError error={recordsError} onRetry={() => void records.refresh()} testID="group-session-records-error" />
          ) : null}
          {session ? (
            <FriendSessionContent
              groupId={groupId}
              myRole={group.data?.group.my_role ?? null}
              onRecordsChanged={records.refresh}
              online={online}
              records={records.items}
              session={session}
              userId={userId}
            />
          ) : (
            <GroupMissingDataState error={inlineError} offline={detail.offline} onRetry={onRefresh} testIDPrefix="group-session" />
          )}
        </>
      )}
    </ScreenScroll>
  );
}
