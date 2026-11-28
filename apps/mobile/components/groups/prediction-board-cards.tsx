import { useRouter } from 'expo-router';
import { Text } from 'react-native';
import { Icon, ListCard, ListCardHeader, ListRow, makeStyles, uiSpace, useUiText, useUiTextTone } from '@/components/ui';
import {
  predictionBetDetail, predictionBoardDetail, predictionClosesIn, predictionMarketHref, predictionStatement,
} from '@/src/groups/prediction-presentation';
import { PredictionRowText } from './prediction-row-text';
import type { PredictionBetRow, PredictionBoardMarketRow } from '@/src/groups/prediction-view-model';

const chevron = <Icon name="chevron-right" colorRole="inkMuted" size="sm" />;

/** `This week`: matched bets awaiting a result, each opening its market's thread. */
export function PredictionThisWeekCard({ groupId, bets }: { groupId: string; bets: PredictionBetRow[] }) {
  const router = useRouter();
  const styles = useStyles();
  const text = useUiText();
  const tone = useUiTextTone();
  return <ListCard testID="prediction-this-week" header={<ListCardHeader label="This week" />}>
    {bets.map(bet => {
      const statement = predictionStatement(bet.facts);
      const detail = predictionBetDetail(bet);
      return <ListRow key={bet.matchId} density="list" own={bet.own} trailing={chevron}
        testID={`prediction-bet-${bet.matchId}`} accessibilityLabel={`${statement}, ${detail}`} accessibilityHint="Opens the market thread"
        onPress={() => router.push(predictionMarketHref(groupId, bet.facts.marketId))}><PredictionRowText title={statement} detail={detail} /></ListRow>;
    })}
    {bets.length === 0 ? <Text allowFontScaling={false} style={[text.body, tone.muted, styles.empty]} testID="prediction-this-week-empty">No matched bets</Text> : null}
  </ListCard>;
}

/** `Next week`: markets with open offers or matched bets, under a closes-in caption. */
export function PredictionNextWeekCard({ groupId, markets, closesAtMs, nowMs, state }: {
  groupId: string; markets: PredictionBoardMarketRow[]; closesAtMs: number | null; nowMs: number; state: 'open' | 'closed' | 'settled';
}) {
  const router = useRouter();
  const styles = useStyles();
  const text = useUiText();
  const tone = useUiTextTone();
  const caption = closesAtMs === null ? undefined : state === 'open' ? predictionClosesIn(closesAtMs, nowMs) : 'Closed';
  return <ListCard testID="prediction-next-week" header={<ListCardHeader label="Next week" metadata={caption} metadataTestID="prediction-next-week-caption" />}>
    {markets.map(row => {
      const statement = predictionStatement(row.facts);
      const detail = predictionBoardDetail(row);
      return <ListRow key={row.facts.marketId} density="list" trailing={chevron}
        testID={`prediction-market-${row.facts.marketId}`} accessibilityLabel={`${statement}, ${detail}`} accessibilityHint="Opens the market thread"
        onPress={() => router.push(predictionMarketHref(groupId, row.facts.marketId))}><PredictionRowText title={statement} detail={detail} /></ListRow>;
    })}
    {markets.length === 0 ? <Text allowFontScaling={false} style={[text.body, tone.muted, styles.empty]} testID="prediction-next-week-empty">No offers yet</Text> : null}
  </ListCard>;
}

const useStyles = makeStyles(() => ({
  empty: { paddingHorizontal: uiSpace.md, paddingVertical: uiSpace.sm },
}));
