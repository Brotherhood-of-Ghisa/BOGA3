import { GroupExerciseLibrary } from '@/components/groups/group-exercise-library';
import { GroupMeetsPage } from '@/components/groups/group-meets-page';
import { GroupPredictionsPage } from '@/components/groups/group-predictions-page';
import { groupSessionHref } from '@/src/navigation/routes';
import { getCompetitionPodiums } from '@/src/groups/api';
import type { CompetitionPodiumsWire as GroupMetricPodiumWire } from '@/src/groups/competition-wire';
import { useFocusEffect, useLocalSearchParams, useRouter, type Href } from 'expo-router';
import { useCallback, useEffect, useReducer, useState, type ReactElement, type ReactNode } from 'react';
import { ScrollView, View, type RefreshControlProps } from 'react-native';
import { PageRefreshControl } from '@/components/ui/page-refresh-control';

import {
  GroupGlancePage,
  GroupInlineError,
  GroupLeaderboardsPage,
  GroupMissingDataState,
  GroupOfflineBanner,
  GroupScreenHeader,
  GroupStateView,
  GroupStreamEventsSheet,
  GroupStreamList,
  GroupsEmptyActions,
  GroupsEmptyState,
  GroupsSignInRequired,
  GROUP_SECTION_LABELS,
  groupSectionsFor,
  pickInlineError,
  useGroupScreenStyles,
  usePullToRefresh,
  type GroupsSection,
} from '@/components/groups';
import { GroupCoWsPage } from '@/components/groups/group-cows-page';
import { IconButton, ScreenScroll, SwipePages, makeStyles, uiSpace, type SwipePageFrame } from '@/components/ui';
import { DEFAULT_HIDDEN_STREAM_EVENT_KINDS, type StreamEventKind } from '@/src/groups/competition-stream-view-model';
import { groupRankSeriesEnd, type GroupHomeMetric } from '@/src/groups/home-periods';
import { useGroupGlance } from '@/src/groups/use-group-glance';
import { usePredictionSetting } from '@/src/groups/use-predictions';
import { isDevMode } from '@/src/utils/isDevMode';
import { useAuth } from '@/src/auth';
import {
  getLastViewedGroupId,
  groupCacheKeys,
  listMyGroups,
  resolveSelectedGroupId,
  setLastViewedGroupId,
  useGroupResource,
  useGroupStream,
  type GroupListMineResult,
} from '@/src/groups';

const firstParam = (value: string | string[] | undefined): string | null =>
  (Array.isArray(value) ? value[0] : value) ?? null;

const toSection = (value: string | null): GroupsSection | null =>
  value === 'glance' || value === 'exercises' || value === 'stream' || value === 'leaderboards' || value === 'cows' || value === 'meets' || value === 'predictions' ? value : null;

/**
 * The Groups screen (groups contract): one group at a time, named by the
 * native title and picked from it, in pages swiped between — Stream,
 * At a glance (where it opens), Exercises, Leaderboards, CoWs, Meets and, only when the
 * group has predictions on, Predictions — under tabs naming them.
 * Managing groups (join, create, the group page) lives behind the header's
 * `Manage`. `?groupId=` preselects a group and `?section=` its page.
 */
export default function GroupsRoute() {
  const styles = useStyles();
  const { isConfigured, user } = useAuth();
  // The Groups tab: the tab layout's header (the group's name) above, the tab bar below.
  return (
    <View style={styles.page}>
      {!isConfigured || !user ? (
        <GroupsSignInRequired isConfigured={isConfigured} />
      ) : (
        <GroupsTabContent userId={user.id} />
      )}
    </View>
  );
}

function GroupsTabContent({ userId }: { userId: string }) {
  const groupScreenStyles = useGroupScreenStyles();
  const router = useRouter();
  const params = useLocalSearchParams<{ groupId?: string | string[]; section?: string | string[]; library?: string | string[] }>();
  const requestedGroupId = firstParam(params.groupId);
  const requestedSection = toSection(firstParam(params.section));
  const library = firstParam(params.library) === 'shared' ? 'shared' : 'group';
  const mine = useGroupResource<GroupListMineResult>({ userId, cacheKey: groupCacheKeys.mine, fetcher: listMyGroups });
  const groups = mine.data?.groups ?? null;

  // The selection is `last-viewed-group`, shared with Today's group card: a pick
  // on either screen moves both. Read again on focus, and after a pick.
  const [, rerender] = useReducer((count: number) => count + 1, 0);
  useFocusEffect(useCallback(() => rerender(), []));
  const pickGroup = useCallback((groupId: string) => {
    setLastViewedGroupId(groupId);
    rerender();
  }, []);
  const [picked, setPicked] = useState<GroupsSection>('glance');
  // Keep the glance and leaderboard reads after their first visit.
  const [visited, setVisited] = useState<readonly GroupsSection[]>(['glance']);
  const showSection = (next: GroupsSection) => {
    setPicked(next);
    if (!visited.includes(next)) setVisited([...visited, next]);
  };
  // At a glance ranks the selected metric by calendar week for this visit.
  const [metric, setMetric] = useState<GroupHomeMetric>('sets');
  const period = 'week' as const;
  // The selected week, set by the stepper or the chart: 0 is the one in progress, -1 the one before.
  const [glanceOffset, setGlanceOffset] = useState(0);
  const [hiddenEventKinds, setHiddenEventKinds] = useState<readonly StreamEventKind[]>(DEFAULT_HIDDEN_STREAM_EVENT_KINDS);
  const [eventsSheet, setEventsSheet] = useState(false);
  // A new link (Today's group title, a membership row) wins over the last
  // pick; it opens the page it names, and the Stream when it names none.
  const requestKey = JSON.stringify([requestedGroupId, requestedSection, library]);
  const [followedRequest, setFollowedRequest] = useState<string | null>(null);
  if (followedRequest !== requestKey) {
    setFollowedRequest(requestKey);
    if (requestedGroupId) {
      setLastViewedGroupId(requestedGroupId);
      showSection(requestedSection ?? 'stream');
    }
  }
  const selectedGroupId = groups ? resolveSelectedGroupId(groups, getLastViewedGroupId()) : null;
  useEffect(() => {
    if (selectedGroupId) setLastViewedGroupId(selectedGroupId);
  }, [selectedGroupId]);
  const { sections, segment, settled, settingLost, refreshSetting } = useGroupSections(selectedGroupId, userId, picked);
  // A pick whose page is gone stays shown as At a glance and is forgotten, so it does not return unprompted.
  if (settled && segment !== picked) setPicked(segment);

  // No group selected (My groups loading or empty): read nothing.
  // Only the pages in view poll: At a glance also draws the stream's recent items.
  const stream = useGroupStream({ userId, groupId: selectedGroupId, active: segment === 'stream' || segment === 'glance' });
  const boardsFetcher = useCallback(() => getCompetitionPodiums(selectedGroupId ?? '', false), [selectedGroupId]);
  // Cache-first, read once Leaderboards has been shown.
  const boards = useGroupResource<GroupMetricPodiumWire>({
    userId,
    cacheKey: selectedGroupId && visited.includes('leaderboards') ? groupCacheKeys.boards(selectedGroupId) : null,
    fetcher: boardsFetcher,
    evictGroupIdOnNotFound: selectedGroupId,
    active: segment === 'leaderboards',
  });

  // Cache-first, read once At a glance has been shown: the chart's six weeks around the selection.
  const glance = useGroupGlance({
    userId,
    groupId: visited.includes('glance') ? selectedGroupId : null,
    period,
    offset: groupRankSeriesEnd(glanceOffset),
    now: new Date(),
    active: segment === 'glance',
  });

  // Lost access to the selected group: refresh My groups so the group goes
  // and the selection moves to another.
  const refreshMine = mine.refresh;
  const lostAccess = stream.lostAccess || boards.lostAccess || glance.resource.lostAccess || settingLost;
  useEffect(() => {
    if (lostAccess) void refreshMine();
  }, [lostAccess, refreshMine]);

  const refreshStream = stream.refresh;
  const refreshBoards = boards.refresh;
  const refreshGlance = glance.resource.refresh;
  const refreshAll = useCallback(
    () => Promise.all([refreshMine(), refreshStream(), refreshBoards(), refreshGlance(), refreshSetting()]),
    [refreshMine, refreshStream, refreshBoards, refreshGlance, refreshSetting],
  );
  const { pulling, onRefresh } = usePullToRefresh(refreshAll);
  // The banner speaks for the page in view; each page draws its own read's state.
  const segmentResource = segment === 'leaderboards' ? boards : segment === 'glance' ? glance.resource : stream;
  const offline = mine.offline || segmentResource.offline;
  const inlineError = pickInlineError(mine.error, segmentResource.error);
  const hasGroups = groups !== null && groups.length > 0;
  const refreshControl = <PageRefreshControl onRefresh={onRefresh} refreshing={pulling} />;

  const groupName = groups?.find((group) => group.group_id === selectedGroupId)?.name ?? 'Groups';
  const titleBar = (
    <GroupScreenHeader
      groupName={groupName}
      groups={(groups ?? []).map((group) => ({ groupId: group.group_id, name: group.name }))}
      headerAction={segment === 'stream' && isDevMode() ? <StreamEventsButton onPress={() => setEventsSheet(true)} /> : null}
      onOpenManage={() => router.push('/group/mine')}
      onSelectGroup={pickGroup}
      selectedGroupId={selectedGroupId}
    />
  );
  const notices = segment === 'cows' || segment === 'meets' || segment === 'predictions' || segment === 'exercises' ? null : (
    <>
      {offline ? <GroupOfflineBanner lastUpdatedAtMs={segmentResource.lastUpdatedAtMs ?? mine.lastUpdatedAtMs} /> : null}
      {inlineError && (groups !== null || segmentResource.data !== null) ? (
        <GroupInlineError error={inlineError} onRetry={onRefresh} testID="groups-inline-error" />
      ) : null}
    </>
  );

  if (!hasGroups || !selectedGroupId) {
    return (
      <ScreenScroll refreshControl={refreshControl} testID="groups-screen">
        {titleBar}
        <View style={groupScreenStyles.header}>{notices}</View>
        {groups ? (
          <GroupsEmptyState testID="groups-empty-state">
            <GroupsEmptyActions testIDPrefix="groups-empty" />
          </GroupsEmptyState>
        ) : (
          <GroupMissingDataState error={inlineError} offline={offline} onRetry={onRefresh} testIDPrefix="groups" />
        )}
      </ScreenScroll>
    );
  }

  const scrollPage = (frame: SwipePageFrame, testID: string, content: ReactNode) => (
    <GroupsScrollPage frame={frame} refreshControl={refreshControl} testID={testID}>
      {content}
    </GroupsScrollPage>
  );
  const renderPage: Record<GroupsSection, (frame: SwipePageFrame) => ReactNode> = {
    stream: (frame) => (
      <View style={frameStyle(frame)}>
        <GroupsStreamPage groupId={selectedGroupId}
          hiddenEventKinds={hiddenEventKinds}
          inlineError={pickInlineError(mine.error, stream.error)}
          offline={mine.offline || stream.offline}
          onCertificationChanged={() => void refreshAll()}
          onOpenSession={(path) => router.push(path)}
          onRefresh={onRefresh}
          pulling={pulling}
          roleForGroup={(groupId) => groups.find((group) => group.group_id === groupId)?.my_role ?? null}
          stream={stream}
          userId={userId}
        />
      </View>
    ),
    // Its stepper and metric stay put; the cards scroll under them.
    glance: (frame) => <GroupGlancePage
        error={pickInlineError(mine.error, glance.resource.error)}
        held={glance.held}
        metric={metric}
        myUserId={userId}
        now={new Date()}
        offline={mine.offline || glance.resource.offline}
        offset={glanceOffset}
        onMetricChange={setMetric}
        onOffsetChange={setGlanceOffset}
        onRetry={onRefresh}
        period={period}
        refreshControl={refreshControl}
        series={glance.series}
        streamItems={stream.items}
        onOpenSession={(member, session) => router.push(groupSessionHref(member, session, selectedGroupId ?? ''))}
        style={frameStyle(frame)}
      />,
    exercises: (frame) => (
      <View style={frameStyle(frame)}>
        {visited.includes('exercises') ? (
          <GroupExerciseLibrary active={segment === 'exercises'} initialLibrary={library}
            groupId={selectedGroupId} key={`${userId}:${selectedGroupId}:${library}`}
            userId={userId} onLostAccess={refreshMine} />
        ) : null}
      </View>
    ),
    meets: (frame) => (<View style={frameStyle(frame)}>{segment === 'meets' ? <GroupMeetsPage key={`${userId}:${selectedGroupId}`} userId={userId} groupId={selectedGroupId} embedded /> : null}</View>),
    predictions: (frame) => (<View style={frameStyle(frame)}>{segment === 'predictions' && settled
      ? <GroupPredictionsPage key={`${userId}:${selectedGroupId}`} userId={userId} groupId={selectedGroupId} embedded onUnavailable={refreshSetting} /> : null}</View>),
    cows: (frame) => (
      <View style={frameStyle(frame)}>
        {segment === 'cows' ? <GroupCoWsPage key={`${userId}:${selectedGroupId}`} userId={userId} groupId={selectedGroupId} embedded /> : null}
      </View>
    ),
    leaderboards: (frame) =>
      scrollPage(
        frame,
        'groups-leaderboards-scroll',
        <GroupLeaderboardsPage
          boards={boards}
          error={pickInlineError(mine.error, boards.error)}
          groupId={selectedGroupId}
          offline={mine.offline || boards.offline}
          onRetry={onRefresh}
          userId={userId}
        />,
      ),
  };

  return (
    <>
      {titleBar}
      <GroupsPager notices={notices} renderPage={renderPage} sections={sections} segment={segment} showSection={showSection} />
      <GroupStreamEventsSheet
        hiddenKinds={hiddenEventKinds}
        onChange={setHiddenEventKinds}
        onDismiss={() => setEventsSheet(false)}
        visible={eventsSheet}
      />
    </>
  );
}

function GroupsPager({ notices, renderPage, sections, segment, showSection }: {
  notices: ReactNode;
  renderPage: Record<GroupsSection, (frame: SwipePageFrame) => ReactNode>;
  sections: readonly GroupsSection[];
  segment: GroupsSection;
  showSection: (section: GroupsSection) => void;
}) {
  const styles = useStyles();
  return <SwipePages
    banner={<View style={styles.notices}>{notices}</View>}
    onPageChange={index => showSection(sections[index] ?? 'glance')}
    page={sections.indexOf(segment)}
    pages={sections.map(section => ({
      key: section,
      label: GROUP_SECTION_LABELS[section],
      render: renderPage[section],
      tabTestID: `groups-tab-${section}`,
    }))}
    testID="groups-screen"
    scrollTabs
  />;
}

/**
 * The pages a group shows and the one in view. `Predictions` exists only for a group with the setting on. While
 * a newly selected group's setting is still loading the last known answer stands, so switching between two
 * groups that have it on does not bounce the pager; once the setting is known the pick falls back to At a glance
 * when the page is gone (`settled` says it is known).
 */
function useGroupSections(groupId: string | null, userId: string, picked: GroupsSection) {
  const setting = usePredictionSetting(groupId, userId);
  const enabled = setting.data ? setting.data.enabled : null;
  const [lastEnabled, setLastEnabled] = useState(false);
  if (enabled !== null && enabled !== lastEnabled) setLastEnabled(enabled);
  const sections = groupSectionsFor(enabled ?? lastEnabled);
  return { sections, segment: sections.includes(picked) ? picked : 'glance', settled: enabled !== null, settingLost: setting.lostAccess, refreshSetting: setting.refresh };
}

const frameStyle = (frame: SwipePageFrame) => ({ width: frame.width, height: frame.height });

/** A page that scrolls on its own, pulled to refresh the screen. */
function GroupsScrollPage({ frame, refreshControl, testID, children }: {
  frame: SwipePageFrame;
  refreshControl: ReactElement<RefreshControlProps>;
  testID: string;
  children: ReactNode;
}) {
  const styles = useStyles();
  return (
    <ScrollView
      contentContainerStyle={styles.pageContent}
      refreshControl={refreshControl}
      showsVerticalScrollIndicator={false}
      style={frameStyle(frame)}
      testID={testID}>
      {children}
    </ScrollView>
  );
}

/** In the title bar on the Stream, in dev mode only: the event-type menu. */
function StreamEventsButton({ onPress }: { onPress: () => void }) {
  return (
    <IconButton
      accessibilityHint="Chooses which event types the stream draws"
      accessibilityLabel="Event types"
      name="more-vertical"
      onPress={onPress}
      testID="groups-stream-events-button"
      tone="muted"
    />
  );
}

type GroupsStreamPageProps = {
  groupId: string;
  stream: ReturnType<typeof useGroupStream>;
  userId: string;
  hiddenEventKinds: readonly StreamEventKind[];
  inlineError: ReturnType<typeof pickInlineError>;
  offline: boolean;
  pulling: boolean;
  onRefresh: () => void;
  onCertificationChanged: () => void;
  onOpenSession: (path: Href) => void;
  roleForGroup: (groupId: string) => GroupListMineResult['groups'][number]['my_role'] | null;
};

/** The Stream page: the group's newest-first stream, or why it is empty. */
function GroupsStreamPage({ stream, inlineError, offline, onRefresh, onOpenSession, ...list }: GroupsStreamPageProps) {
  const styles = useStyles();
  let emptyState = (
    <GroupStateView
      body="Sessions and records your group members log, and people joining or leaving, show up here."
      testID="groups-stream-empty"
      title="Nothing here yet"
    />
  );
  if (stream.lostAccess) {
    emptyState = <GroupStateView testID="groups-stream-lost-access" title="You're no longer a member of this group" />;
  } else if (!stream.data) {
    emptyState = (
      <GroupMissingDataState error={inlineError} offline={offline} onRetry={onRefresh} testIDPrefix="groups-stream" />
    );
  }
  return (
    <GroupStreamList
      {...list}
      contentContainerStyle={styles.pageContent}
      emptyState={emptyState}
      onPressSession={(card) =>
        onOpenSession(groupSessionHref(card.memberUserId, card.sessionId, card.groupId))
      }
      onRefresh={onRefresh}
      showGroupNames={false}
      stream={stream}
      testID="groups-stream-list"
    />
  );
}

const useStyles = makeStyles((roles) => ({
  page: {
    flex: 1,
    backgroundColor: roles.paper,
  },
  // A page sits between the pager's gutters: no side padding of its own.
  pageContent: {
    paddingHorizontal: 0,
    paddingTop: 0,
    paddingBottom: uiSpace.lg,
    gap: uiSpace.md,
  },
  notices: {
    paddingHorizontal: uiSpace.lg,
    paddingTop: uiSpace.sm,
    gap: uiSpace.sm,
  },
}));
