import type { ReactNode } from 'react';
import { Text, View } from 'react-native';
import { Card, makeStyles, uiSpace, useUiText, useUiTextTone } from '@/components/ui';
import { predictionInPlayCaption } from '@/src/groups/prediction-presentation';
import type { PredictionBoardMarketRow, PredictionThisWeekMarketRow } from '@/src/groups/prediction-view-model';
import { PredictionBetLine, PredictionMarketCard, PredictionOfferLine, predictionBetSpoken, predictionOfferSpoken } from './prediction-blocks';

/** `This week`: a card per in-play market (everything here is a bet, so no kind pill): its figure so far, what is in play and its bets. */
export function PredictionThisWeekCards({ groupId, markets }: { groupId: string; markets: PredictionThisWeekMarketRow[] }) {
  if (markets.length === 0) return <Cards testID="prediction-this-week"><EmptyCard label="No matched bets" testID="prediction-this-week-empty" /></Cards>;
  return <Cards testID="prediction-this-week">{markets.map(market => <PredictionMarketCard key={market.facts.marketId} groupId={groupId} facts={market.facts} kind={null}
    caption={predictionInPlayCaption(market.facts)} amount={`${market.inPlayLabel} in play`} spokenLines={market.bets.map(bet => predictionBetSpoken(bet))}>
    {market.bets.map(bet => <PredictionBetLine key={bet.matchId} bet={bet} />)}
  </PredictionMarketCard>)}</Cards>;
}

/**
 * `Next week`: a card per market, markets with a bet first: `Bet` once anything matched (with what is in play), else
 * `Offer` (with what is open); its bets, then every open offer, uncapped.
 */
export function PredictionNextWeekCards({ groupId, markets }: { groupId: string; markets: PredictionBoardMarketRow[] }) {
  if (markets.length === 0) return <Cards testID="prediction-next-week"><EmptyCard label="No offers yet" testID="prediction-next-week-empty" /></Cards>;
  return <Cards testID="prediction-next-week">{markets.map(market => {
    const matched = market.bets.length > 0;
    return <PredictionMarketCard key={market.facts.marketId} groupId={groupId} facts={market.facts} kind={matched ? 'bet' : 'offer'}
      caption={matched && market.offers.length > 0 ? `${market.openLabel} open` : null}
      amount={matched ? `${market.inPlayLabel} in play` : `${market.openLabel} open`}
      spokenLines={[...market.bets.map(bet => predictionBetSpoken(bet)), ...market.offers.map(offer => predictionOfferSpoken(offer))]}>
      {market.bets.map(bet => <PredictionBetLine key={bet.matchId} bet={bet} />)}
      {market.offers.map(offer => <PredictionOfferLine key={offer.offerId} offer={offer} />)}
    </PredictionMarketCard>;
  })}</Cards>;
}

/** A section's cards, spaced as the page spaces its cards. */
function Cards({ testID, children }: { testID: string; children: ReactNode }) {
  const styles = useStyles();
  return <View style={styles.cards} testID={testID}>{children}</View>;
}

function EmptyCard({ label, testID }: { label: string; testID: string }) {
  const styles = useStyles();
  const text = useUiText();
  const tone = useUiTextTone();
  return <Card><Text allowFontScaling={false} style={[text.body, tone.muted, styles.empty]} testID={testID}>{label}</Text></Card>;
}

const useStyles = makeStyles(() => ({
  cards: { gap: uiSpace.md },
  empty: { padding: uiSpace.md },
}));
