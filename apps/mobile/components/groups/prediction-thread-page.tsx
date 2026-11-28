import { useMemo } from 'react';
import { Text, View } from 'react-native';
import { Card, ListCard, ListCardHeader, ListRow, ScreenScroll, Tag, makeStyles, uiSpace, useUiText, useUiTextTone } from '@/components/ui';
import { PageRefreshControl } from '@/components/ui/page-refresh-control';
import { PREDICTION_OUTCOME_LABELS, predictionFigure, predictionStatement, predictionThreadLine } from '@/src/groups/prediction-presentation';
import { buildPredictionThread, type PredictionThreadItem } from '@/src/groups/prediction-view-model';
import { isPredictionMarketNotFound } from '@/src/groups/api';
import { usePredictionThread } from '@/src/groups/use-predictions';
import { GroupInlineError, GroupMissingDataState, GroupStateView, pickInlineError } from './group-state-view';
import { GroupOfflineBanner } from './offline-banner';
import { PredictionRowText } from './prediction-row-text';
import { usePullToRefresh } from './use-pull-to-refresh';

const WEEK_STATE_LABELS = { open: 'Open', closed: 'Closed', settled: 'Settled' } as const;

const isOwn = (item: PredictionThreadItem): boolean =>
  (item.kind === 'offer' || item.kind === 'counter' || item.kind === 'withdrawn' || item.kind === 'expired') ? item.bettor.own
    : item.kind === 'match' ? item.bet.own : false;

/** A market's thread, oldest first: offers, counters, matches, withdrawals, notes and the result. Read only. */
export function PredictionThreadPage({ groupId, marketId, userId }: { groupId: string; marketId: string; userId: string }) {
  const styles = useStyles();
  const text = useUiText();
  const tone = useUiTextTone();
  const thread = usePredictionThread(groupId, marketId, userId);
  const refresh = usePullToRefresh(async () => { await thread.refresh(); });
  const view = useMemo(() => (thread.data ? buildPredictionThread(thread.data, userId) : null), [thread.data, userId]);
  const error = pickInlineError(thread.error);
  if (thread.lostAccess) {
    const missing = isPredictionMarketNotFound(thread.error);
    return <ScreenScroll testID="prediction-thread-screen">
      <GroupStateView testID={missing ? 'prediction-thread-missing' : 'prediction-thread-unavailable'} title={missing ? 'Prediction not found' : "Predictions aren't available"} />
    </ScreenScroll>;
  }
  const statement = view ? predictionStatement(view.facts) : '';
  const figure = view ? predictionFigure(view.facts) : null;
  return <ScreenScroll testID="prediction-thread-screen" refreshControl={<PageRefreshControl refreshing={refresh.pulling} onRefresh={refresh.onRefresh} />}>
    {thread.offline ? <GroupOfflineBanner lastUpdatedAtMs={thread.lastUpdatedAtMs} /> : null}
    {error && view ? <GroupInlineError testID="prediction-thread-error" error={error} onRetry={() => void thread.refresh()} /> : null}
    {!view ? <GroupMissingDataState error={error} offline={thread.offline} onRetry={() => void thread.refresh()} testIDPrefix="prediction-thread" /> : <>
      <Card testID="prediction-thread-header">
        <View style={styles.header}>
          <Text allowFontScaling={false} style={[text.bodyStrong, tone.ink]} testID="prediction-thread-statement">{statement}</Text>
          {figure ? <Text allowFontScaling={false} style={[text.body, tone.muted]} testID="prediction-thread-figure">{figure}</Text> : null}
          <View style={styles.tags}>
            {view.facts.outcome ? <Tag label={PREDICTION_OUTCOME_LABELS[view.facts.outcome]} testID="prediction-thread-outcome" /> : null}
            <Tag label={WEEK_STATE_LABELS[view.weekState]} tone="faint" testID="prediction-thread-week-state" />
          </View>
        </View>
      </Card>
      <ListCard testID="prediction-thread" header={<ListCardHeader label="Thread" />}>
        {view.items.map(item => <ThreadRow key={item.key} item={item} />)}
        {view.items.length === 0 ? <Text allowFontScaling={false} style={[text.body, tone.muted, styles.empty]} testID="prediction-thread-empty">Nothing posted yet</Text> : null}
      </ListCard>
    </>}
  </ScreenScroll>;
}

function ThreadRow({ item }: { item: PredictionThreadItem }) {
  const line = predictionThreadLine(item);
  const note = item.kind === 'offer' || item.kind === 'counter' ? item.note : null;
  const detail = [line.detail, note ? `“${note}”` : null].filter(Boolean).join('\n');
  const own = isOwn(item);
  return <ListRow density="list" own={own} accessible
    accessibilityLabel={[line.spoken, line.detail, note ? `note: ${note}` : null, own ? 'Own' : null].filter(Boolean).join(', ')}
    meta={own ? <Tag label="Own" testID={`prediction-thread-own-${item.key}`} /> : undefined} testID={`prediction-thread-item-${item.key}`}>
    <PredictionRowText title={line.label} detail={detail} />
  </ListRow>;
}

const useStyles = makeStyles(() => ({
  header: { gap: uiSpace.xs, padding: uiSpace.md },
  tags: { flexDirection: 'row', gap: uiSpace.sm, paddingTop: uiSpace.xs },
  empty: { paddingHorizontal: uiSpace.md, paddingVertical: uiSpace.sm },
}));
