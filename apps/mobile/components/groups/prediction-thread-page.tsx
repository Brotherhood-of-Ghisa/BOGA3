import { useMemo } from 'react';
import { Text, View } from 'react-native';
import { Card, ListCard, ListCardHeader, ScreenScroll, Tag, makeStyles, uiBorder, uiSpace, uiTypography, useUiText, useUiTextTone } from '@/components/ui';
import { PageRefreshControl } from '@/components/ui/page-refresh-control';
import {
  predictionBetsCaption, predictionClosesIn, predictionMarketFigure, predictionOfferOpenCaption, predictionStatement, predictionThreadLine, predictionThreadTime,
  predictionWeekLabel, predictionWeekSpoken, predictionWeekStateLabel,
} from '@/src/groups/prediction-presentation';
import { buildPredictionThread, type PredictionThreadItem, type PredictionThreadView } from '@/src/groups/prediction-view-model';
import { isPredictionMarketNotFound } from '@/src/groups/api';
import { usePredictionClock, usePredictionThread } from '@/src/groups/use-predictions';
import { useDateFormat } from '@/src/preferences/hooks';
import { GroupInlineError, GroupMissingDataState, GroupStateView, pickInlineError } from './group-state-view';
import { GroupOfflineBanner } from './offline-banner';
import {
  PredictionBetLine, PredictionBlockHeading, PredictionKindPill, PredictionOfferLine, PredictionReleasedOfferLine, PredictionSidesHeader, type PredictionKind,
} from './prediction-blocks';
import { usePullToRefresh } from './use-pull-to-refresh';

/**
 * A market's page, read only: a header (statement with its Bet / Offer pill, figure, week state and when it closes or
 * the week), the Bets and Offers cards on the Yes / No grid (each side's result once settled), and the thread, oldest
 * first, each entry with its time.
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

/** What the market is: `Bet` once anything matched, `Offer` while only offered, nothing while empty. */
const marketKind = (view: PredictionThreadView): PredictionKind | null =>
  view.bets.length > 0 ? 'bet' : view.openOffers.length > 0 ? 'offer' : null;

function PredictionThreadHeader({ view, nowMs }: { view: PredictionThreadView; nowMs: number }) {
  const styles = useStyles();
  const text = useUiText();
  const tone = useUiTextTone();
  const format = useDateFormat();
  const figure = predictionMarketFigure(view.facts);
  const open = view.weekState === 'open';
  const kind = marketKind(view);
  return <Card testID="prediction-thread-header">
    <View style={styles.header}>
      <View style={styles.titleRow}>
        <Text allowFontScaling={false} style={[text.option, tone.ink, styles.flex]} testID="prediction-thread-statement">{predictionStatement(view.facts)}</Text>
        {kind ? <View style={styles.besideTitle}><PredictionKindPill kind={kind} testID="prediction-thread-kind" /></View> : null}
      </View>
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
  return <ListCard testID="prediction-thread-bets" header={<ListCardHeader label="Bets" metadata={view.bets.length > 0 ? predictionBetsCaption(view, settled) : undefined}
    metadataTestID="prediction-thread-bets-caption" />}>
    {view.bets.length > 0
      ? <View style={styles.blocks} testID="prediction-thread-bet-block"><PredictionSidesHeader />
        {view.bets.map(bet => <PredictionBetLine key={bet.matchId} bet={bet} mode={settled ? 'settled' : 'open'} />)}</View>
      : <Text allowFontScaling={false} style={[text.body, tone.muted, styles.empty]} testID="prediction-thread-bets-empty">No bets yet</Text>}
  </ListCard>;
}

function PredictionOffersCard({ view }: { view: PredictionThreadView }) {
  const styles = useStyles();
  const text = useUiText();
  const tone = useUiTextTone();
  const none = view.openOffers.length === 0 && view.releasedOffers.length === 0;
  return <ListCard testID="prediction-thread-offers" header={<ListCardHeader label="Offers" />}>
    {none ? <Text allowFontScaling={false} style={[text.body, tone.muted, styles.empty]} testID="prediction-thread-offers-empty">No open offers</Text>
      : <View style={styles.blocks}>
        <PredictionSidesHeader />
        {view.openOffers.map(offer => <View key={offer.offerId} style={styles.block} testID={`prediction-thread-offer-${offer.offerId}`}>
          {/* The card already says Offers: only a counter is named. */}
          <PredictionBlockHeading tag={offer.counter ? <PredictionKindPill kind="counter" /> : null} caption={predictionOfferOpenCaption(offer)} />
          <PredictionOfferLine offer={offer} />
        </View>)}
        {view.releasedOffers.map(offer => <View key={offer.offerId} style={styles.block} testID={`prediction-thread-released-${offer.offerId}`}>
          <PredictionBlockHeading tag={<Tag label={offer.state === 'withdrawn' ? 'Withdrawn' : 'Expired'} tone="faint" />} caption={`${offer.releasedLabel} released`} />
          <PredictionReleasedOfferLine offer={offer} />
        </View>)}
      </View>}
  </ListCard>;
}

function PredictionThreadCard({ view }: { view: PredictionThreadView }) {
  const styles = useStyles();
  const text = useUiText();
  const tone = useUiTextTone();
  return <ListCard testID="prediction-thread" header={<ListCardHeader label="Thread" />}>
    {view.items.length > 0 ? <View style={styles.thread}>{view.items.map((item, index) => <ThreadRow key={item.key} item={item} first={index === 0} />)}</View>
      : <Text allowFontScaling={false} style={[text.body, tone.muted, styles.empty]} testID="prediction-thread-empty">Nothing posted yet</Text>}
  </ListCard>;
}

/** One thread entry: what happened, its detail and note, with when on the right. */
function ThreadRow({ item, first }: { item: PredictionThreadItem; first: boolean }) {
  const styles = useStyles();
  const text = useUiText();
  const tone = useUiTextTone();
  const format = useDateFormat();
  const line = predictionThreadLine(item);
  const note = item.kind === 'offer' || item.kind === 'counter' || item.kind === 'take' ? item.note : null;
  const when = predictionThreadTime(item.atMs, format);
  return <View style={[styles.entry, first ? null : styles.entryDivider]} accessible testID={`prediction-thread-item-${item.key}`}
    accessibilityLabel={[line.spoken, line.detail, note ? `note: ${note}` : null, when].filter(Boolean).join(', ')}>
    <View style={styles.entryTop}>
      <Text allowFontScaling={false} style={[text.body, tone.ink, styles.flex]}>{line.label}</Text>
      <Text allowFontScaling={false} style={[text.figureSmall, tone.faint]} testID={`prediction-thread-time-${item.key}`}>{when}</Text>
    </View>
    {line.detail ? <Text allowFontScaling={false} style={[text.body, tone.muted]}>{line.detail}</Text> : null}
    {note ? <Text allowFontScaling={false} style={[text.body, tone.muted, styles.note]}>{`“${note}”`}</Text> : null}
  </View>;
}

const useStyles = makeStyles((roles) => ({
  header: { gap: uiSpace.xs, padding: uiSpace.md },
  titleRow: { flexDirection: 'row', alignItems: 'flex-start', gap: uiSpace.sm },
  // Beside the title's first line, however many lines it wraps to.
  besideTitle: { minHeight: uiTypography.lineHeight.lg, justifyContent: 'center' },
  flex: { flex: 1, minWidth: 0 },
  tags: { flexDirection: 'row', alignItems: 'center', gap: uiSpace.sm, paddingTop: uiSpace.xs },
  blocks: { paddingHorizontal: uiSpace.md, paddingBottom: uiSpace.sm, gap: uiSpace.sm },
  block: { gap: uiSpace.xs },
  thread: { paddingHorizontal: uiSpace.md },
  entry: { paddingVertical: uiSpace.md, gap: uiSpace.xs },
  entryDivider: { borderTopWidth: uiBorder.width, borderTopColor: roles.ruleSoft },
  entryTop: { flexDirection: 'row', alignItems: 'baseline', gap: uiSpace.sm },
  note: { fontStyle: 'italic' },
  empty: { paddingHorizontal: uiSpace.md, paddingVertical: uiSpace.sm },
}));
