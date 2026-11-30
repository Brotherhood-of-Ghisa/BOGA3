import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useState, type ReactElement, type ReactNode } from 'react';
import { Alert, ScrollView, Text, View, type RefreshControlProps } from 'react-native';
import { ActionButton, ActionRow, Card, FigureText, FormSection, Icon, IconButton, makeStyles, Screen, Sheet, SwipePages, uiBorder, uiSpace, useUiText, type SwipePageFrame } from '@/components/ui';
import { PageRefreshControl } from '@/components/ui/page-refresh-control';
import { GroupsSignInRequired } from '@/components/groups/sign-in-required';
import { GroupInlineError, GroupLostAccessState, GroupMissingDataState, GroupStateView, pickInlineError } from '@/components/groups/group-state-view';
import { GroupOfflineBanner } from '@/components/groups/offline-banner';
import { GroupWriteNotice } from '@/components/groups/write-notice';
import { MeetVoting } from '@/components/groups/meet-voting';
import { MeetChallengeCards } from '@/components/groups/meet-challenges';
import { MeetRecordsCard, MeetSessionsCard } from '@/components/groups/meet-results-cards';
import { usePullToRefresh } from '@/components/groups/use-pull-to-refresh';
import { useAuth } from '@/src/auth';
import { cancelMeet, isMeetNotFound, refreshMeetResults, setMeetJoined } from '@/src/groups/api';
import { openMeetMaps } from '@/src/groups/meet-location';
import { meetCaption, meetPermissions, meetScheduleHref, meetTitle, meetWhen, meetWriteMessage } from '@/src/groups/meet-presentation';
import type { MeetDetailWire, MeetWire } from '@/src/groups/meet-wire';
import { meetResultsCaption, meetResultsRefreshMessage } from '@/src/groups/meet-results-view-model';
import { useGroupAction } from '@/src/groups/use-group-action';
import { leaveMeetLinks } from '@/src/groups/session-meets';
import { useMeetResults } from '@/src/groups/use-meet-results';
import { useMeet, useMeetClock } from '@/src/groups/use-meets';
import { useDateFormat } from '@/src/preferences/hooks';

export default function MeetRoute() {
  const { isConfigured, user } = useAuth(); const { groupId, meetId } = useLocalSearchParams<{ groupId: string; meetId: string }>();
  if (!isConfigured || !user) return <GroupsSignInRequired isConfigured={isConfigured} />;
  if (!groupId || !meetId) return <GroupLostAccessState testID="meet-lost-access" />;
  return <MeetPage key={`${user.id}:${groupId}:${meetId}`} groupId={groupId} meetId={meetId} userId={user.id} />;
}
type MeetSection = 'overview' | 'challenges' | 'records' | 'sessions' | 'voting';
const MEET_SECTIONS: readonly MeetSection[] = ['overview', 'challenges', 'records', 'sessions'];
const MEET_SECTION_LABELS: Record<MeetSection, string> = { overview: 'Overview', challenges: 'Challenges', records: 'Records', sessions: 'Sessions', voting: 'Voting' };

/**
 * A meet: its title in the native header beside ⋮, then pages swiped between
 * under tabs (UX pattern 15): Overview (the details card, Join, who is going),
 * Challenges, Records and Sessions. Notices sit between the tabs and the pages.
 */
function MeetPage({ groupId, meetId, userId }: { groupId: string; meetId: string; userId: string }) {
  const resource = useMeet(groupId, meetId, userId); const router = useRouter(); const text = useUiText(); const format = useDateFormat();
  const now = useMeetClock(); const [options, setOptions] = useState(false); const [confirmCancel, setConfirmCancel] = useState(false); const [confirmLeaving, setConfirmLeaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [leaveNote, setLeaveNote] = useState<string | null>(null);
  const [detaching, setDetaching] = useState(false);
  const [mustRefresh, setMustRefresh] = useState(false);
  const action = useGroupAction(async (command: 'join' | 'leave' | 'cancel') => command === 'cancel'
    ? cancelMeet(groupId, meetId, resource.data!.meet.version) : setMeetJoined(groupId, meetId, command === 'join'));
  const standings = useMeetResults(groupId, meetId, userId);
  const refreshResults = useGroupAction(() => refreshMeetResults(groupId, meetId));
  const { refresh: refreshMeet } = resource; const { refresh: refreshStandings } = standings;
  const refreshAll = useCallback(async () => { await refreshMeet(); await refreshStandings(); }, [refreshMeet, refreshStandings]);
  const pull = usePullToRefresh(refreshAll);
  const [page, setPage] = useState(0); const styles = useStyles();
  const refreshResultsNow = async () => {
    if (refreshResults.pending) return;
    const result = await refreshResults.run();
    setMessage(result.ok ? null : meetResultsRefreshMessage(result.error.code, refreshResults.offline));
    await refreshAll();
  };
  // The server never writes a member's session links: after the online Leave, tombstone the ones this device holds.
  const loadedMeet = resource.data?.meet;
  const detachSessions = async () => {
    if (!loadedMeet) return;
    const detached = await leaveMeetLinks(loadedMeet).catch(() => null);
    if (!detached) setMessage("You left the meet, but couldn't remove your sessions from it. Open each session to remove it.");
    else if (!detached.pulled) setLeaveNote('You left the meet. Sessions from another device may still count until you remove them there.');
  };
  const run = async (command: 'join' | 'leave' | 'cancel') => {
    if (action.pending || detaching || mustRefresh) return;
    setLeaveNote(null);
    const result = await action.run(command);
    setMessage(result.ok ? null : meetWriteMessage(result.error.code, action.offline));
    if (result.ok && command === 'leave') {
      setDetaching(true);
      await detachSessions();
      setDetaching(false);
    }
    if (!result.ok && !action.offline && ['CONFLICT', 'NETWORK', 'INTERNAL'].includes(result.error.code)) setMustRefresh(true);
    await refreshAll();
  };
  const error = pickInlineError(resource.error);
  if (isMeetNotFound(resource.error)) return <GroupStateView testID="meet-state" title="Meet unavailable" />;
  if (resource.lostAccess) return <GroupLostAccessState testID="meet-lost-access" />;
  if (!resource.data) return <GroupMissingDataState error={error} offline={resource.offline} onRetry={() => void resource.refresh()} testIDPrefix="meet" />;
  const { meet, roster, viewer } = resource.data; const permissions = meetPermissions(meet, viewer.role, now);
  const ballot = resource.data.selection?.ballot;
  const sections = ballot ? [...MEET_SECTIONS, 'voting' as const] : MEET_SECTIONS;
  const results = standings.results;
  const caption = (numeric: boolean) => results ? meetResultsCaption(results, format, numeric) : meetCaption(meet, format, now, numeric);
  const menu = permissions.manager || (permissions.join && viewer.joined);
  const busy = action.pending || detaching || mustRefresh;
  const cancelled = results?.results.state === 'cancelled';
  const confirmLeave = () => Alert.alert('Leave meet?', 'Your sessions will be removed from this meet.',
    [{ text: 'Stay', style: 'cancel' }, { text: 'Leave meet', style: 'destructive', onPress: () => void run('leave') }]);
  const refreshControl = () => <PageRefreshControl refreshing={pull.pulling} onRefresh={pull.onRefresh} />;
  const resultsMissing = results ? null : standings.offline
    ? <Text allowFontScaling={false} style={text.meta} testID="meet-results-offline">Standings need a connection.</Text>
    : standings.error ? <GroupInlineError testID="meet-results-error" error={standings.error} onRetry={() => void standings.refresh()} /> : null;
  const notices = [
    resource.offline ? <GroupOfflineBanner key="offline" lastUpdatedAtMs={resource.lastUpdatedAtMs} /> : null,
    error ? <GroupInlineError key="error" testID="meet-inline-error" error={error} onRetry={() => void resource.refresh()} /> : null,
    message ? <GroupWriteNotice key="message" testID="meet-write-notice" tone="error" message={message} /> : null,
    leaveNote ? <GroupWriteNotice key="leave" testID="meet-leave-note" tone="success" message={leaveNote} /> : null,
    mustRefresh ? <ActionButton key="check" label="Check status" variant="outline" disabled={resource.offline} onPress={() => { void resource.refresh().then(() => setMustRefresh(false)); }} /> : null,
    resultsMissing ? <View key="results">{resultsMissing}</View> : null,
  ].filter(Boolean);
  const renderPage: Record<MeetSection, (frame: SwipePageFrame) => ReactNode> = {
    voting: (frame) => <MeetScrollPage frame={frame} refreshControl={refreshControl()} testID="meet-voting-page">
      {ballot ? <MeetVoting key={ballot.round_id} data={resource.data!} ballot={ballot} now={now} userId={userId} onChanged={refreshAll} /> : null}
    </MeetScrollPage>,
    overview: (frame) => <MeetScrollPage frame={frame} refreshControl={refreshControl()} testID="meet-overview">
      <MeetDetailsCard meet={meet} caption={caption} joined={viewer.joined} onMapsError={() => setMessage("Couldn't open Maps. Try again.")} />
      {permissions.join && !viewer.joined ? <ActionButton variant="primary" label="Join meet" disabled={busy} testID="meet-join-leave" onPress={() => void run('join')} /> : null}
      <MeetGoing roster={roster} />
    </MeetScrollPage>,
    challenges: (frame) => <MeetScrollPage frame={frame} refreshControl={refreshControl()} testID="meet-challenges-page">
      <MeetChallengeCards data={resource.data!} userId={userId} onChanged={refreshAll} results={results} readOnly={!!ballot} />
    </MeetScrollPage>,
    records: (frame) => <MeetScrollPage frame={frame} refreshControl={refreshControl()} testID="meet-records-page">
      {cancelled ? <GroupStateView testID="meet-records-cancelled" title="Meet cancelled" /> : results ? <MeetRecordsCard results={results} userId={userId} /> : null}
    </MeetScrollPage>,
    sessions: (frame) => <MeetScrollPage frame={frame} refreshControl={refreshControl()} testID="meet-sessions-page">
      {cancelled ? <GroupStateView testID="meet-sessions-cancelled" title="Meet cancelled" /> : results ? <MeetSessionsCard results={results} userId={userId} /> : null}
    </MeetScrollPage>,
  };
  return <Screen testID="meet-screen">
    <Stack.Screen options={{ title: meetTitle(meet), headerRight: () => menu ? <IconButton nativeHeader name="more-vertical" accessibilityLabel="Meet options" testID="meet-options" onPress={() => setOptions(true)} /> : null }} />
    <SwipePages testID="meet-pages" page={Math.min(page, sections.length - 1)} onPageChange={setPage} banner={notices.length ? <View style={styles.notices}>{notices}</View> : undefined}
      pages={sections.map(section => ({ key: section, label: MEET_SECTION_LABELS[section], render: renderPage[section], tabTestID: `meet-tab-${section}` }))} />
    <Sheet visible={options} onDismiss={() => setOptions(false)} testID="meet-options-sheet" title="Meet options" dismissLabel="Dismiss meet options" onDismissed={() => {
      if (confirmLeaving) { setConfirmLeaving(false); confirmLeave(); return; }
      if (!confirmCancel) return; setConfirmCancel(false);
      Alert.alert('Cancel meet?', meetTitle(meet), [{ text: 'Keep meet', style: 'cancel' }, { text: 'Cancel meet', style: 'destructive', onPress: () => void run('cancel') }]);
    }}>
      {permissions.manager ? <ActionRow label="Edit meet" onPress={() => { setOptions(false); router.push(meetScheduleHref(groupId, meetId)); }} /> : null}
      {permissions.refreshResults ? <ActionRow label="Refresh results" testID="meet-refresh-results" onPress={() => { setOptions(false); void refreshResultsNow(); }} /> : null}
      {permissions.join && viewer.joined ? <ActionRow label="Leave meet" kind="danger" testID="meet-leave" disabled={busy} onPress={() => { setConfirmLeaving(true); setOptions(false); }} /> : null}
      {permissions.cancel ? <ActionRow label="Cancel meet" kind="danger" onPress={() => { setConfirmCancel(true); setOptions(false); }} /> : null}
    </Sheet>
  </Screen>;
}

/** One meet page: it scrolls on its own and pulls to refresh the meet and its results. */
function MeetScrollPage({ frame, refreshControl, testID, children }: { frame: SwipePageFrame; refreshControl: ReactElement<RefreshControlProps>; testID: string; children: ReactNode }) {
  const styles = useStyles();
  return <ScrollView testID={testID} style={{ width: frame.width, height: frame.height }} contentContainerStyle={styles.page} refreshControl={refreshControl} showsVerticalScrollIndicator={false}>
    {children}
  </ScrollView>;
}

/** The meet's facts, one icon each: when (device time), where with a Maps square, and the entry message. */
function MeetDetailsCard({ meet, caption, joined, onMapsError }: { meet: MeetWire; caption: (numeric: boolean) => string; joined: boolean; onMapsError: () => void }) {
  const text = useUiText(); const format = useDateFormat(); const now = useMeetClock(); const styles = useStyles();
  const going = joined ? " · You're going" : '';
  const openMaps = () => { void openMeetMaps({ address: meet.address ?? meet.venue_name, latitude: meet.latitude, longitude: meet.longitude }).catch(onMapsError); };
  return <Card style={styles.details} testID="meet-details">
    <Text allowFontScaling={false} style={text.label} accessibilityLabel={`${caption(true)}${going}`} testID="meet-caption">{`${caption(false)}${going}`}</Text>
    <View style={styles.line}>
      <Icon name="calendar-grid" colorRole="inkMuted" size="sm" />
      <Text allowFontScaling={false} style={[text.body, styles.grow]} accessibilityLabel={meetWhen(meet, format, now, true)} testID="meet-when"><FigureText>{meetWhen(meet, format, now)}</FigureText></Text>
    </View>
    <View style={styles.line}>
      <Icon name="location" colorRole="inkMuted" size="sm" />
      <View style={styles.grow}>
        <Text allowFontScaling={false} style={text.bodyStrong}>{meet.venue_name}</Text>
        {meet.address ? <Text allowFontScaling={false} style={text.meta}>{meet.address}</Text> : null}
      </View>
      <IconButton framed name="arrow-up-right" tone="muted" accessibilityLabel="Open in Maps" testID="meet-open-maps" onPress={openMaps} />
    </View>
    {meet.entry_note ? <View style={styles.line}>
      <Icon name="notes" colorRole="inkMuted" size="sm" />
      <Text allowFontScaling={false} style={[text.body, styles.grow]} testID="meet-entry-note">{meet.entry_note}</Text>
    </View> : null}
  </Card>;
}

/** Who is going, under the same section label as the challenges. */
function MeetGoing({ roster }: { roster: MeetDetailWire['roster'] }) {
  const text = useUiText(); const styles = useStyles();
  return <FormSection title={`Going · ${roster.length}`} testID="meet-going">
    {roster.map((row, index) => <Text allowFontScaling={false} key={row.member.user_id} style={[text.body, styles.member, index > 0 ? styles.divider : null]} testID={`meet-going-${row.member.user_id}`}>
      {`${row.member.username ?? 'Member'}${row.current_member ? '' : ' · Former member'}`}</Text>)}
    {!roster.length ? <Text allowFontScaling={false} style={[text.body, styles.member]}>No one yet</Text> : null}
  </FormSection>;
}

const useStyles = makeStyles((roles) => ({
  details: { padding: uiSpace.md, gap: uiSpace.lg },
  line: { flexDirection: 'row', alignItems: 'center', gap: uiSpace.md },
  grow: { flex: 1, gap: uiSpace.xs },
  member: { paddingHorizontal: uiSpace.md, paddingVertical: uiSpace.sm },
  divider: { borderTopWidth: uiBorder.width, borderTopColor: roles.ruleSoft },
  page: { paddingBottom: uiSpace.lg, gap: uiSpace.md },
  notices: { paddingHorizontal: uiSpace.lg, paddingTop: uiSpace.sm, gap: uiSpace.sm },
}));
