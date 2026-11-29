import { useMemo } from 'react';
import { Text, View } from 'react-native';
import { ActionButton, ListCard, ListRow, ScreenScroll, makeStyles, uiSpace, useUiText, useUiTextTone } from '@/components/ui';
import { PageRefreshControl } from '@/components/ui/page-refresh-control';
import { predictionSettledCaption, predictionWeekLabel, predictionWeekSpoken } from '@/src/groups/prediction-presentation';
import { buildPredictionHistoryWeek, type PredictionHistoryWeekRow } from '@/src/groups/prediction-view-model';
import { usePredictionHistory } from '@/src/groups/use-predictions';
import { useDateFormat } from '@/src/preferences/hooks';
import { GroupInlineError, GroupMissingDataState, GroupStateView, pickInlineError } from './group-state-view';
import { GroupOfflineBanner } from './offline-banner';
import { PredictionBetBlock, PredictionCardHeader, PredictionMarketSection, predictionBlockWidths } from './prediction-blocks';
import { ProfitFigure } from './prediction-profit';
import { usePullToRefresh } from './use-pull-to-refresh';

/** Past weeks, latest first: each settled market with its outcome, settling figure and bets, then every AI's week profit. */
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
  const styles = useStyles();
  const text = useUiText();
  const tone = useUiTextTone();
  const format = useDateFormat();
  const widths = predictionBlockWidths('settled', week.markets.flatMap(market => market.bets), [], week.results.map(result => result.profitLabel));
  return <ListCard testID={`prediction-week-${week.weekStart}`}
    header={<PredictionCardHeader label="Week" caption={predictionWeekLabel(week.weekStart, format)} captionTestID={`prediction-week-${week.weekStart}-heading`}
      captionAccessibilityLabel={predictionWeekSpoken(week.weekStart, format)} mode="settled" widths={widths} columns={week.markets.some(market => market.bets.length > 0)} />}>
    {week.markets.map(({ facts, bets, inPlayLabel, movedLabel }) => <PredictionMarketSection key={facts.marketId} groupId={groupId} facts={facts}
      caption={predictionSettledCaption(facts)}>
      <PredictionBetBlock bets={bets} mode="settled" caption={`${inPlayLabel} in play · ${movedLabel} moved`} widths={widths} testID={`prediction-history-bets-${facts.marketId}`} />
    </PredictionMarketSection>)}
    {week.results.length > 0 ? <Text allowFontScaling={false} style={[text.label, tone.muted, styles.profitHeading]}>Week profit</Text> : null}
    {week.results.map(result => <ListRow key={result.bettor.bettorId} density="compact" own={result.bettor.own} label={result.bettor.name}
      testID={`prediction-history-result-${week.weekStart}-${result.bettor.bettorId}`} accessible
      accessibilityLabel={`${result.bettor.name}, ${result.profitLabel}, ${result.wins} won, ${result.losses} lost`}
      meta={<View style={styles.result}>
        <Text allowFontScaling={false} style={[text.body, tone.muted]}>{`${result.wins} won · ${result.losses} lost`}</Text>
        <ProfitFigure label={result.profitLabel} tone={result.tone} width={widths.win} />
      </View>} />)}
  </ListCard>;
}

const useStyles = makeStyles(() => ({
  more: { paddingHorizontal: uiSpace.md },
  profitHeading: { paddingHorizontal: uiSpace.md, paddingTop: uiSpace.sm },
  result: { flexDirection: 'row', alignItems: 'baseline', gap: uiSpace.md },
}));
