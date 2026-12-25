import { View } from 'react-native';

import { Card } from '@/components/ui/card';
import { Notice } from '@/components/ui/notice';
import { ActionButton } from '@/components/ui/action-button';
import { makeStyles } from '@/components/ui/theme-context';
import { uiSpace } from '@/components/ui/tokens';
import type { TodayProgress } from '@/src/progress-summary';
import { updatePreferences, useAccountLocalPreferenceState } from '@/src/preferences/hooks';
import { YearInReviewBanner, type YearInReviewBannerProps } from '@/components/year-in-review/year-in-review-banner';

import { PeriodPace } from './period-pace';
import { TodaySessionCard } from './session-card';
import { WeekFigures } from './week-figures';

type ReadyProgress = Extract<TodayProgress, { status: 'ready' }>;

export type TodayProgressCardProps = {
  progress: ReadyProgress;
  onOpenSession: (sessionId: string) => void;
  onOpenSessions: () => void;
  /** Compares the period against the one this many periods back. */
  onShowCompared?: (periodsBack: number) => void;
  /** Shows the completed session this many places before the latest. */
  onShowSession?: (offset: number) => void;
  /** Seasonal Year in Review banner shown during December and January. */
  yearInReview?: YearInReviewBannerProps | null;
};

// Today's You page stacks the weekly summary, the period chart and the session card.
// The chart takes the height left by the other two cards. The weekly Sets/Tons
// control changes the metric in both cards and keeps the chart's selection.
export function TodayProgressCard({
  progress,
  onOpenSession,
  onOpenSessions,
  onShowCompared,
  onShowSession,
  yearInReview,
}: TodayProgressCardProps) {
  const styles = useStyles();
  const { values: { todayProgressMetric: metric }, error, retry } = useAccountLocalPreferenceState();
  const onToggleMetric = () => updatePreferences({
    todayProgressMetric: metric === 'totalVolume' ? 'workingSetCount' : 'totalVolume',
  });
  return (
    <View style={[styles.stack, styles.fill]}>
      {yearInReview ? <YearInReviewBanner {...yearInReview} /> : null}
      <Card style={styles.card} testID="today-progress-week-card">
        <WeekFigures metric={metric} onToggleMetric={onToggleMetric} week={progress.week} />
        {error ? (
          <Notice action={<ActionButton label="Retry" onPress={() => { void retry(); }} variant="text" testID="today-progress-preference-retry" />}
            live message={error} testID="today-progress-preference-error" tone="danger" />
        ) : null}
      </Card>
      <Card style={[styles.card, styles.fillProgress]} testID="today-progress-card">
        <PeriodPace metric={metric} onShowCompared={onShowCompared} period={progress.period} />
      </Card>
      <TodaySessionCard
        hasOlderSession={progress.hasOlderSession}
        offset={progress.latestOffset}
        onOpenSession={onOpenSession}
        onOpenSessions={onOpenSessions}
        onShowSession={onShowSession}
        session={progress.latest}
      />
    </View>
  );
}

const useStyles = makeStyles(() => ({
  stack: {
    gap: uiSpace.sm,
  },
  card: {
    padding: uiSpace.md,
    gap: uiSpace.md,
  },
  fill: {
    flex: 1,
    minHeight: 0,
  },
  // The chart's floor holds even when the page needs to scroll.
  fillProgress: {
    flexGrow: 1,
    flexShrink: 0,
  },
}));
