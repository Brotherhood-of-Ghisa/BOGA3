import { useMemo } from 'react';
import { Text, View } from 'react-native';
import { Card, ListCard, ListCardHeader, ListRow, ScreenScroll, Tag, makeStyles, uiSpace, useUiText, useUiTextTone } from '@/components/ui';
import { PageRefreshControl } from '@/components/ui/page-refresh-control';
import {
  predictionBetsCaption, predictionClosesIn, predictionMarketFigure, predictionOfferOpenCaption, predictionStatement, predictionThreadLine,
  predictionWeekLabel, predictionWeekSpoken, predictionWeekStateLabel,
} from '@/src/groups/prediction-presentation';
import { buildPredictionThread, type PredictionThreadItem, type PredictionThreadView } from '@/src/groups/prediction-view-model';
import { isPredictionMarketNotFound } from '@/src/groups/api';
import { usePredictionClock, usePredictionThread } from '@/src/groups/use-predictions';
import { useDateFormat } from '@/src/preferences/hooks';
import { GroupInlineError, GroupMissingDataState, GroupStateView, pickInlineError } from './group-state-view';
import { GroupOfflineBanner } from './offline-banner';
import { PredictionBetBlock, PredictionCardHeader, PredictionOfferBlock, PredictionReleasedOfferBlock, predictionBlockWidths } from './prediction-blocks';
import { PredictionRowText } from './prediction-row-text';
import { usePullToRefresh } from './use-pull-to-refresh';

const isOwn = (item: PredictionThreadItem): boolean =>
  item.kind === 'take' ? item.bet.own : item.kind === 'result' ? false : item.bettor.own;

/**
 * A market's page, read only: a header (statement, figure, week state and when it closes or the week), the Bets and
 * Offers cards under Risks / Wins columns (Risked / Result once settled), and the thread, oldest first.
 */
export function PredictionThreadPage({ groupId, marketId, userId }: { groupId: string; marketId: string; userId: string }) {
  const thread = usePredictionThread(groupId, marketId, userId);
  const nowMs = usePredictionClock();
  const refresh = usePullToRefresh(async () => { await thread.refresh(); });
  const view = useMemo(() => (thread.data ? buildPredictionThread(thread.data, userId) : null), [thread.data, userId]);
  const error = pickInlineError(thread.error);
  if (thread.lostAccess) {
    const missing = isPredictionMarketNotFound(thread.error);
    return <ScreenScroll testID="prediction-thread-screen">
      <GroupStateView testID={missing ? 'prediction-thread-missing' : 'prediction-thread-unavailable'} title={missing ? 'Prediction not found' : "Predictions aren't available"} />
    </ScreenScroll>;
  }
  return <ScreenScroll testID="prediction-thread-screen" refreshControl={<PageRefreshControl refreshing={refresh.pulling} onRefresh={refresh.onRefresh} />}>
    {thread.offline ? <GroupOfflineBanner lastUpdatedAtMs={thread.lastUpdatedAtMs} /> : null}
    {error && view ? <GroupInlineError testID="prediction-thread-error" error={error} onRetry={() => void thread.refresh()} /> : null}
    {!view ? <GroupMissingDataState error={error} offline={thread.offline} onRetry={() => void thread.refresh()} testIDPrefix="prediction-thread" /> : <>
      <PredictionThreadHeader view={view} nowMs={nowMs} />
      <PredictionBetsCard view={view} />
      <PredictionOffersCard view={view} />
      <PredictionThreadCard view={view} />
    </>}
  </ScreenScroll>;
}

function PredictionThreadHeader({ view, nowMs }: { view: PredictionThreadView; nowMs: number }) {
  const styles = useStyles();
  const text = useUiText();
  const tone = useUiTextTone();
  const format = useDateFormat();
  const figure = predictionMarketFigure(view.facts);
  const open = view.weekState === 'open';
  return <Card testID="prediction-thread-header">
    <View style={styles.header}>
      <Text allowFontScaling={false} style={[text.bodyStrong, tone.ink]} testID="prediction-thread-statement">{predictionStatement(view.facts)}</Text>
      {figure ? <Text allowFontScaling={false} style={[text.body, tone.muted]} testID="prediction-thread-figure">{figure}</Text> : null}
      <View style={styles.tags}>
        <Tag label={predictionWeekStateLabel(view.weekState, view.endsAtMs, nowMs)} tone="faint" testID="prediction-thread-week-state" />
        <Text allowFontScaling={false} style={[text.body, tone.muted]} testID="prediction-thread-caption"
          accessibilityLabel={open ? undefined : predictionWeekSpoken(view.weekStart, format)}>
          {open ? predictionClosesIn(view.closesAtMs, nowMs) : predictionWeekLabel(view.weekStart, format)}
        </Text>
      </View>
    </View>
  </Card>;
}

function PredictionBetsCard({ view }: { view: PredictionThreadView }) {
  const styles = useStyles();
  const text = useUiText();
  const tone = useUiTextTone();
  const settled = view.facts.outcome !== null;
  const mode = settled ? 'settled' : 'open';
  const widths = predictionBlockWidths(mode, view.bets);
  return <ListCard testID="prediction-thread-bets" header={<PredictionCardHeader label="Bets" mode={mode} widths={widths} columns={view.bets.length > 0} />}>
    {view.bets.length > 0
      ? <View style={styles.blocks}><PredictionBetBlock bets={view.bets} mode={mode} widths={widths} caption={predictionBetsCaption(view, settled)} testID="prediction-thread-bet-block" /></View>
      : <Text allowFontScaling={false} style={[text.body, tone.muted, styles.empty]} testID="prediction-thread-bets-empty">No bets yet</Text>}
  </ListCard>;
}

function PredictionOffersCard({ view }: { view: PredictionThreadView }) {
  const styles = useStyles();
  const text = useUiText();
  const tone = useUiTextTone();
  const widths = predictionBlockWidths('open', [], [...view.openOffers, ...view.releasedOffers]);
  const none = view.openOffers.length === 0 && view.releasedOffers.length === 0;
  return <ListCard testID="prediction-thread-offers" header={<PredictionCardHeader label="Offers" mode="open" widths={widths} columns={!none} />}>
    {none ? <Text allowFontScaling={false} style={[text.body, tone.muted, styles.empty]} testID="prediction-thread-offers-empty">No open offers</Text>
      : <View style={styles.blocks}>
        {view.openOffers.map(offer => <PredictionOfferBlock key={offer.offerId} offers={[offer]} tag={offer.counter ? 'Counter' : 'Offer'}
          caption={predictionOfferOpenCaption(offer)} widths={widths} testID={`prediction-thread-offer-${offer.offerId}`} />)}
        {view.releasedOffers.map(offer => <PredictionReleasedOfferBlock key={offer.offerId} offer={offer} widths={widths} testID={`prediction-thread-released-${offer.offerId}`} />)}
      </View>}
  </ListCard>;
}

function PredictionThreadCard({ view }: { view: PredictionThreadView }) {
  const styles = useStyles();
  const text = useUiText();
  const tone = useUiTextTone();
  return <ListCard testID="prediction-thread" header={<ListCardHeader label="Thread" />}>
    {view.items.map(item => <ThreadRow key={item.key} item={item} />)}
    {view.items.length === 0 ? <Text allowFontScaling={false} style={[text.body, tone.muted, styles.empty]} testID="prediction-thread-empty">Nothing posted yet</Text> : null}
  </ListCard>;
}

function ThreadRow({ item }: { item: PredictionThreadItem }) {
  const line = predictionThreadLine(item);
  const note = item.kind === 'offer' || item.kind === 'counter' || item.kind === 'take' ? item.note : null;
  const detail = [line.detail, note ? `“${note}”` : null].filter(Boolean).join('\n');
  const own = isOwn(item);
  return <ListRow density="list" own={own} accessible
    accessibilityLabel={[line.spoken, line.detail, note ? `note: ${note}` : null, own ? 'Own' : null].filter(Boolean).join(', ')}
    meta={own ? <Tag label="Own" testID={`prediction-thread-own-${item.key}`} /> : undefined} testID={`prediction-thread-item-${item.key}`}>
    <PredictionRowText title={line.label} detail={detail} plain />
  </ListRow>;
}

const useStyles = makeStyles(() => ({
  header: { gap: uiSpace.xs, padding: uiSpace.md },
  tags: { flexDirection: 'row', alignItems: 'center', gap: uiSpace.sm, paddingTop: uiSpace.xs },
  blocks: { paddingHorizontal: uiSpace.md, paddingBottom: uiSpace.md, gap: uiSpace.md },
  empty: { paddingHorizontal: uiSpace.md, paddingVertical: uiSpace.sm },
}));
