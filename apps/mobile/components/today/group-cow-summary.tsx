import { useRouter } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Pressable, Text, View } from 'react-native';

import { Card, CompactHeader, FigureText, Icon, makeStyles, uiGeometry, uiSpace, uiTypography, useUiText } from '@/components/ui';
import { CoWRows } from '@/components/groups/cow-preview';
import { GroupInlineError, GroupMissingDataState, pickInlineError } from '@/components/groups/group-state-view';
import { GroupOfflineBanner } from '@/components/groups/offline-banner';
import { coWAccessibleDates, coWDateRange, coWStatus } from '@/src/groups/cow-presentation';
import type { CoWMetric } from '@/src/groups/cow-scoring';
import type { CoWRankingWire, CoWResultWire, CoWSummaryWire } from '@/src/groups/cow-wire';
import { useCoWSummary } from '@/src/groups/use-cow-summary';
import type { GroupResourceState } from '@/src/groups/use-group-resource';
import { coWsHref } from '@/src/navigation/routes';
import { useDateFormat } from '@/src/preferences/hooks';
import type { ExerciseDateFormat } from '@/src/preferences/model';
import { localDateKey, shiftCalendarWeeks } from '@/src/utils/calendar-weeks';

import { STEP_ARROW_HEIGHT, StepArrow } from './step-arrows';

/** Today ranks by 1RM; a CoW without it shows its first metric. */
export const todayCoWRanking = (result: CoWResultWire): CoWRankingWire | undefined =>
  result.rankings.find(ranking => ranking.metric === 'e1rm') ?? result.rankings.find(ranking => ranking.metric === result.cow.metrics[0]);

type CardProps = {
  resource: GroupResourceState<CoWSummaryWire>;
  hasOfflineBanner?: boolean;
  /** Shows last week's CoW; the title and testIDs follow. */
  previous: boolean;
  dateFormat: ExerciseDateFormat;
  userId: string;
  /** `‹` steps to last week, `›` back to this one. */
  onEarlier?: () => void;
  onLater?: () => void;
  onOpen: (result: CoWResultWire, metric: CoWMetric) => void;
  onRetry: () => void;
};

function WeekStepper({ label, accessibilityLabel, onEarlier, onLater, testID }: {
  label: string; accessibilityLabel: string; onEarlier?: () => void; onLater?: () => void; testID: string;
}) {
  const styles = useStyles();
  const text = useUiText();
  return <View style={styles.stepper} testID={testID}>
    <StepArrow direction="left" label="Last week" onPress={onEarlier ?? null} testID={`${testID}-earlier`} />
    <Text allowFontScaling={false} numberOfLines={1} accessibilityLabel={accessibilityLabel} style={text.meta} testID={`${testID}-dates`}>
      <FigureText>{label}</FigureText>
    </Text>
    <StepArrow direction="right" label="This week" onPress={onLater ?? null} testID={`${testID}-later`} />
  </View>;
}

/**
 * One CoW in its own card: the title and week between `‹ ›`, the exercise
 * (opening that CoW), then its 1RM podium. A confirmed empty week shows No CoW.
 */
export function TodayCoWCard({ resource, hasOfflineBanner, previous, dateFormat, userId, onEarlier, onLater, onOpen, onRetry }: CardProps) {
  const styles = useStyles();
  const text = useUiText();
  const { data, offline, error, lastUpdatedAtMs } = resource;
  const prefix = previous ? 'today-cow-previous' : 'today-cow-current';
  const result = previous || data?.selection === 'current' ? data?.result ?? null : null;
  const title = previous ? 'Last Week CoW' : 'Current CoW';
  const week = result?.cow.week_start ?? emptyWeekStart(data?.week_start, previous);
  const spokenDates = week ? coWAccessibleDates(week, dateFormat) : 'Dates unavailable';
  const inlineError = pickInlineError(error);
  const ranking = result ? todayCoWRanking(result) : undefined;
  // Last week's winners stand only once its result is a ready final; until then its own state shows.
  const settled = result !== null && result.state === 'ready' && (!previous || result.cow.state === 'final');
  const status = result ? (previous && settled ? 'Last week · Final' : coWStatus(result.cow, result.state)) : null;
  return <Card testID="today-cow-card">
    <View style={styles.content} testID={prefix}>
      {offline && data && !hasOfflineBanner && <GroupOfflineBanner lastUpdatedAtMs={lastUpdatedAtMs} />}
      {inlineError && data && <GroupInlineError error={inlineError} onRetry={onRetry} testID={`${prefix}-error`} />}
      <View style={styles.heading}>
        <View style={styles.title}><CompactHeader label={title} accessibilityRole="header" /></View>
        <WeekStepper label={week ? coWDateRange(week, dateFormat, true) : '—'} accessibilityLabel={spokenDates}
          onEarlier={onEarlier} onLater={onLater} testID="today-cow-week" />
      </View>
      {result ? <>
        <Pressable accessibilityRole="button" accessibilityHint="Opens this challenge in the group"
          accessibilityLabel={`${title}, ${result.exercise?.name ?? 'Exercise unavailable'}, ${spokenDates}, ${status}`}
          onPress={() => onOpen(result, ranking?.metric ?? result.cow.metrics[0])} style={styles.open} testID={`${prefix}-open`}>
          <Text allowFontScaling={false} numberOfLines={1} ellipsizeMode="tail" style={[text.bodyStrong, styles.name]}
            testID={`${prefix}-exercise`}>{result.exercise?.name ?? 'Exercise unavailable'}</Text>
          <Text allowFontScaling={false} style={text.meta}>{status}</Text>
          <Icon name="chevron-right" colorRole="inkMuted" size="sm" />
        </Pressable>
        {settled && ranking ? <CoWRows ranking={ranking} userId={userId} testID={`${prefix}-rows`} />
          : <Text allowFontScaling={false} style={text.meta} testID={`${prefix}-state`}>
            {result.state === 'unavailable' ? 'Group comparisons unavailable' : settled ? 'Unavailable' : coWStatus(result.cow, result.state)}
          </Text>}
      </> : data ? <Text allowFontScaling={false} style={text.meta}>No CoW</Text>
        : <GroupMissingDataState error={inlineError} offline={offline} onRetry={onRetry} testIDPrefix={prefix} />}
    </View>
  </Card>;
}

function emptyWeekStart(currentWeek: string | null | undefined, previous: boolean) {
  if (!currentWeek || !previous) return currentWeek;
  // The server sends the current group calendar key even for the previous read.
  return localDateKey(shiftCalendarWeeks(new Date(`${currentWeek}T12:00:00`), -1));
}

/**
 * Today's CoW card starts on this week and steps to last week even when either
 * is empty. Both summary reads use the group's calendar and expire independently.
 */
export function TodayCoWSummaries({ groupId, userId, hasOfflineBanner }: {
  groupId: string; userId: string; hasOfflineBanner?: boolean;
}) {
  const router = useRouter();
  const dateFormat = useDateFormat();
  const current = useCoWSummary(groupId, userId);
  const previous = useCoWSummary(groupId, userId, true);
  const [showPrevious, setShowPrevious] = useState(false);
  const refreshCurrent = current.refresh;
  const refreshPrevious = previous.refresh;
  const retry = useCallback(() => { void Promise.all([refreshCurrent(), refreshPrevious()]); }, [refreshCurrent, refreshPrevious]);
  const mismatch = current.data && previous.data && (current.data.week_start !== previous.data.week_start ||
    current.data.calendar_revision !== previous.data.calendar_revision);
  useEffect(() => { if (mismatch) retry(); }, [mismatch, retry]);
  if (current.lostAccess || previous.lostAccess) return null;
  const legacyFinal = !previous.data && current.data?.selection === 'previous_final';
  const previousView = mismatch ? { ...previous, data: null } : legacyFinal ? {
    ...previous,
    data: current.data,
    lastUpdatedAtMs: current.lastUpdatedAtMs,
    error: previous.error ?? current.error,
    offline: previous.offline || current.offline,
  } : previous;
  const open = (result: CoWResultWire, metric: CoWMetric) => router.push(coWsHref(groupId, result.cow.cow_id, metric));
  return showPrevious
    ? <TodayCoWCard resource={previousView} previous dateFormat={dateFormat} userId={userId}
      hasOfflineBanner={hasOfflineBanner} onLater={() => setShowPrevious(false)} onOpen={open} onRetry={retry} />
    : <TodayCoWCard resource={current} previous={false} dateFormat={dateFormat} userId={userId}
      hasOfflineBanner={hasOfflineBanner} onEarlier={() => setShowPrevious(true)} onOpen={open} onRetry={retry} />;
}

const useStyles = makeStyles(() => ({
  // Match the inset of the Recent sessions heading.
  content: { paddingHorizontal: uiSpace.md, paddingTop: uiSpace.md, paddingBottom: uiSpace.sm, gap: uiSpace.xs },
  heading: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: uiSpace.sm },
  title: { flexShrink: 1 },
  // The arrows overhang the dates' line, so the row stays a plain title's height.
  stepper: { flexDirection: 'row', alignItems: 'center', gap: 0,
    marginVertical: -(STEP_ARROW_HEIGHT - uiTypography.lineHeight.sm) / 2 },
  open: { flexDirection: 'row', alignItems: 'center', gap: uiSpace.sm, minHeight: uiGeometry.tapTarget },
  name: { flex: 1, minWidth: 0 },
}));
