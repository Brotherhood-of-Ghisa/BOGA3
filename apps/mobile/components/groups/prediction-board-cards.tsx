import { useRouter } from 'expo-router';
import type { ReactNode } from 'react';
import { Text, View } from 'react-native';
import { Icon, ListCard, ListRow, makeStyles, uiSpace, useUiText, useUiTextTone } from '@/components/ui';
import { predictionClosesIn, predictionFigure, predictionFigureSoFar, predictionMarketHref, predictionStatement } from '@/src/groups/prediction-presentation';
import type { PredictionBetRow, PredictionBoardMarketRow, PredictionMarketFacts, PredictionOfferRow, PredictionThisWeekMarketRow } from '@/src/groups/prediction-view-model';
import { PredictionBetBlock, PredictionCardHeader, PredictionOfferBlock, predictionColumnWidths, type PredictionColumnWidths } from './prediction-blocks';
import { PredictionRowText } from './prediction-row-text';

const chevron = <Icon name="chevron-right" colorRole="inkMuted" size="sm" />;

/** The widths of a card's two figure columns, from every bet and offer line it draws. */
const cardColumnWidths = (bets: PredictionBetRow[], offers: PredictionOfferRow[]): PredictionColumnWidths => {
  const sides = bets.flatMap(bet => bet.sides);
  return predictionColumnWidths('open', [...sides.map(side => side.riskLabel), ...offers.map(offer => offer.riskLabel)],
    [...sides.map(side => side.winLabel), ...offers.map(offer => offer.winLabel)]);
};

/** A market's statement with its figure so far and target, the chevron beside it opening the thread; its blocks follow. */
function PredictionMarketSection({ groupId, facts, caption, children }: { groupId: string; facts: PredictionMarketFacts; caption: string | null; children: ReactNode }) {
  const router = useRouter();
  const styles = useStyles();
  const statement = predictionStatement(facts);
  return <View testID={`prediction-market-section-${facts.marketId}`}>
    <ListRow density="list" trailing={chevron} testID={`prediction-market-${facts.marketId}`}
      accessibilityLabel={caption ? `${statement}, ${caption}` : statement} accessibilityHint="Opens the market thread"
      onPress={() => router.push(predictionMarketHref(groupId, facts.marketId))}><PredictionRowText title={statement} detail={caption} /></ListRow>
    <View style={styles.blocks}>{children}</View>
  </View>;
}

/** The figure so far (`32 sets so far`), with an e1RM line's target (`Best so far 150.0 · Target 168.0`). */
const inPlayCaption = (facts: PredictionMarketFacts): string | null => {
  const soFar = predictionFigureSoFar(facts);
  return soFar === null ? null : [soFar, predictionFigure(facts)].filter(Boolean).join(' · ');
};

/** `This week`: each in-play market's statement, its figure so far and its bets, each opening its market's thread. */
export function PredictionThisWeekCard({ groupId, markets }: { groupId: string; markets: PredictionThisWeekMarketRow[] }) {
  const styles = useStyles();
  const text = useUiText();
  const tone = useUiTextTone();
  const widths = cardColumnWidths(markets.flatMap(market => market.bets), []);
  return <ListCard testID="prediction-this-week" header={<PredictionCardHeader label="This week" mode="open" widths={widths} columns={markets.length > 0} />}>
    {markets.map(market => <PredictionMarketSection key={market.facts.marketId} groupId={groupId} facts={market.facts} caption={inPlayCaption(market.facts)}>
      <PredictionBetBlock bets={market.bets} caption={`${market.inPlayLabel} in play`} widths={widths} testID={`prediction-bets-${market.facts.marketId}`} />
    </PredictionMarketSection>)}
    {markets.length === 0 ? <Text allowFontScaling={false} style={[text.body, tone.muted, styles.empty]} testID="prediction-this-week-empty">No matched bets</Text> : null}
  </ListCard>;
}

/**
 * `Next week`: each market's bets, then every open offer under one Offer(s) heading (uncapped), markets with a bet
 * first, under a closes-in caption.
 */
export function PredictionNextWeekCard({ groupId, markets, closesAtMs, nowMs, state }: {
  groupId: string; markets: PredictionBoardMarketRow[]; closesAtMs: number | null; nowMs: number; state: 'open' | 'closed' | 'settled';
}) {
  const styles = useStyles();
  const text = useUiText();
  const tone = useUiTextTone();
  const caption = closesAtMs === null ? undefined : state === 'open' ? predictionClosesIn(closesAtMs, nowMs) : 'Closed';
  const widths = cardColumnWidths(markets.flatMap(market => market.bets), markets.flatMap(market => market.offers));
  return <ListCard testID="prediction-next-week" header={<PredictionCardHeader label="Next week" caption={caption} captionTestID="prediction-next-week-caption"
    mode="open" widths={widths} columns={markets.length > 0} />}>
    {markets.map(market => <PredictionMarketSection key={market.facts.marketId} groupId={groupId} facts={market.facts} caption={null}>
      <PredictionBetBlock bets={market.bets} caption={`${market.inPlayLabel} in play`} widths={widths} testID={`prediction-bets-${market.facts.marketId}`} />
      <PredictionOfferBlock offers={market.offers} caption={`${market.openLabel} open`} widths={widths} testID={`prediction-offers-${market.facts.marketId}`} />
    </PredictionMarketSection>)}
    {markets.length === 0 ? <Text allowFontScaling={false} style={[text.body, tone.muted, styles.empty]} testID="prediction-next-week-empty">No offers yet</Text> : null}
  </ListCard>;
}

const useStyles = makeStyles(() => ({
  empty: { paddingHorizontal: uiSpace.md, paddingVertical: uiSpace.sm },
  blocks: { paddingHorizontal: uiSpace.md, paddingBottom: uiSpace.md, gap: uiSpace.sm },
}));
