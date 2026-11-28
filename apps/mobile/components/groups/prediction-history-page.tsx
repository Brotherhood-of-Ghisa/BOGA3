import { useRouter } from 'expo-router';
import { useMemo } from 'react';
import { Text, View } from 'react-native';
import { ActionButton, ListCard, ListCardHeader, ListRow, ScreenScroll, Tag, makeStyles, uiSpace, useUiText, useUiTextTone } from '@/components/ui';
import { PageRefreshControl } from '@/components/ui/page-refresh-control';
import {
  PREDICTION_OUTCOME_LABELS, predictionBetResult, predictionMarketHref, predictionStatement, predictionWeekLabel, predictionWeekSpoken,
} from '@/src/groups/prediction-presentation';
import { buildPredictionHistoryWeek, type PredictionHistoryWeekRow } from '@/src/groups/prediction-view-model';
import { usePredictionHistory } from '@/src/groups/use-predictions';
import { useDateFormat } from '@/src/preferences/hooks';
import { GroupInlineError, GroupMissingDataState, GroupStateView, pickInlineError } from './group-state-view';
import { GroupOfflineBanner } from './offline-banner';
import { PredictionRowText } from './prediction-row-text';
import { ProfitFigure } from './prediction-profit';
import { usePullToRefresh } from './use-pull-to-refresh';

/** Past weeks, latest first: each settled market with its outcome and who won what, then every AI's week. */
export function PredictionHistoryPage({ groupId, userId }: { groupId: string; userId: string }) {
  const styles = useStyles();
  const text = useUiText();
  const tone = useUiTextTone();
  const history = usePredictionHistory(groupId, userId);
  const refresh = usePullToRefresh(async () => { await history.refresh(); });
  const weeks = useMemo(() => history.items.map(week => buildPredictionHistoryWeek(week, userId)), [history.items, userId]);
  const error = pickInlineError(history.error, history.loadMoreError);
  if (history.lostAccess || history.resourceMissing) {
    return <ScreenScroll testID="prediction-history-screen"><GroupStateView testID="prediction-history-unavailable" title="Predictions aren't available" /></ScreenScroll>;
  }
  return <ScreenScroll testID="prediction-history-screen" refreshControl={<PageRefreshControl refreshing={refresh.pulling} onRefresh={refresh.onRefresh} />}>
    {history.offline ? <GroupOfflineBanner lastUpdatedAtMs={history.loadedAtMs} /> : null}
    {!history.firstPage ? <GroupMissingDataState error={error} offline={history.offline} onRetry={() => void history.refresh()} testIDPrefix="prediction-history" /> : <>
      {error ? <GroupInlineError testID="prediction-history-error" error={error} onRetry={() => void (history.loadMoreError ? history.loadMore() : history.refresh())} /> : null}
      {weeks.map(week => <HistoryWeek key={week.weekStart} groupId={groupId} week={week} />)}
      {weeks.length === 0 ? <Text allowFontScaling={false} style={[text.body, tone.muted]} testID="prediction-history-empty">No past weeks yet</Text> : null}
      {history.hasMore ? <View style={styles.more}><ActionButton label={history.loadingMore ? 'Loading…' : 'More weeks'} variant="text"
        disabled={history.loadingMore || history.offline} testID="prediction-history-more" onPress={() => void history.loadMore()} /></View> : null}
    </>}
  </ScreenScroll>;
}

function HistoryWeek({ groupId, week }: { groupId: string; week: PredictionHistoryWeekRow }) {
  const router = useRouter();
  const format = useDateFormat();
  return <ListCard testID={`prediction-week-${week.weekStart}`}
    header={<ListCardHeader label="Week" metadata={predictionWeekLabel(week.weekStart, format)}
      metadataAccessibilityLabel={predictionWeekSpoken(week.weekStart, format)} metadataTestID={`prediction-week-${week.weekStart}-heading`} />}>
    {week.markets.map(({ facts, bets }) => {
      const statement = predictionStatement(facts);
      const results = bets.map(bet => predictionBetResult(bet)).filter((line): line is string => line !== null);
      const detail = facts.outcome === 'void' || results.length === 0 ? 'No points moved' : results.join('\n');
      return <ListRow key={facts.marketId} density="list" testID={`prediction-history-market-${facts.marketId}`}
        accessibilityLabel={`${statement}, ${facts.outcome ? PREDICTION_OUTCOME_LABELS[facts.outcome] : 'Not settled'}, ${detail.replace(/\n/g, ', ')}`}
        accessibilityHint="Opens the market thread" meta={facts.outcome ? <Tag label={PREDICTION_OUTCOME_LABELS[facts.outcome]} /> : undefined}
        onPress={() => router.push(predictionMarketHref(groupId, facts.marketId))}><PredictionRowText title={statement} detail={detail} /></ListRow>;
    })}
    {week.results.map(result => <ListRow key={result.bettor.bettorId} density="compact" own={result.bettor.own} label={result.bettor.name}
      testID={`prediction-history-result-${week.weekStart}-${result.bettor.bettorId}`} accessible
      accessibilityLabel={`${result.bettor.name}, ${result.profitLabel}, ${result.matched} matched bets`}
      meta={<ProfitFigure label={result.profitLabel} tone={result.tone} width={64} />} />)}
  </ListCard>;
}

const useStyles = makeStyles(() => ({
  more: { paddingHorizontal: uiSpace.md },
}));
