import { useRouter } from 'expo-router';
import type { ReactNode } from 'react';
import { Text, View } from 'react-native';
import { statsTableColumnWidth } from '@/components/stats/stats-table';
import { Icon, ListCardHeader, ListRow, Tag, makeStyles, uiGeometry, uiSpace, useUiText, useUiTextTone } from '@/components/ui';
import { predictionMarketHref, predictionSideText, predictionStatement } from '@/src/groups/prediction-presentation';
import {
  formatPredictionProfit, predictionProfitTone, type PredictionBetRow, type PredictionMarketFacts, type PredictionOfferRow, type PredictionReleasedOfferRow, type PredictionSide, type PredictionTone,
} from '@/src/groups/prediction-view-model';
import { ProfitFigure } from './prediction-profit';
import { PredictionRowText } from './prediction-row-text';

// The blocks every Predictions screen draws a market's money with: a side line, a bet block, an offer block and the
// card header that names the figure columns once. `open` figures are Risks / Wins; `settled` ones Risked / Result
// (a signed, coloured result, the losing side drawn faint). Rows never repeat the column words.

export type PredictionFigureMode = 'open' | 'settled';

const COLUMN_LABELS: Record<PredictionFigureMode, readonly [string, string]> = { open: ['Risks', 'Wins'], settled: ['Risked', 'Result'] };
const CHANCE_WIDTH = statsTableColumnWidth('', ['Yes 99%']);

export type PredictionColumnWidths = { risk: number; win: number };

/** The two figure columns' widths: each holds its widest figure and never less than its header word. */
const columnWidths = (mode: PredictionFigureMode, risks: string[], wins: string[]): PredictionColumnWidths => ({
  risk: statsTableColumnWidth(COLUMN_LABELS[mode][0], risks),
  win: statsTableColumnWidth(COLUMN_LABELS[mode][1], wins),
});

/** A card's header: its label and caption, with the figure columns named once on the right. */
export function PredictionCardHeader({ label, caption, captionTestID, captionAccessibilityLabel, mode, widths, columns = true }: {
  label: string; caption?: string; captionTestID?: string; captionAccessibilityLabel?: string; mode: PredictionFigureMode; widths: PredictionColumnWidths; columns?: boolean;
}) {
  const styles = useStyles();
  const text = useUiText();
  const tone = useUiTextTone();
  const [risk, win] = COLUMN_LABELS[mode];
  return <ListCardHeader label={label} metadata={caption} metadataAccessibilityLabel={captionAccessibilityLabel} metadataTestID={captionTestID} trailing={columns ? <View style={styles.columns} testID="prediction-columns">
    <Text allowFontScaling={false} style={[text.label, tone.faint, { width: widths.risk, textAlign: 'right' }]}>{risk}</Text>
    <Text allowFontScaling={false} style={[text.label, tone.faint, { width: widths.win, textAlign: 'right' }]}>{win}</Text>
  </View> : null} />;
}

type SideLineProps = {
  side: PredictionSide; price: number; name: string; own: boolean; risk: string;
  /** What it wins; null for a released offer, which has nothing open to win. */ win: string | null; widths: PredictionColumnWidths;
  /** A settled bet's signed result: its tone colours the figure. Absent while the figure is a plain win. */
  resultTone?: PredictionTone;
  /** The losing side of a settled bet. */
  faint?: boolean; testID?: string;
};

/** One side of a bet or an offer: `Yes 40%`, the AI (with `Own` when it is the viewer's), what it risks and what it wins. */
export function PredictionSideLine({ side, price, name, own, risk, win, widths, resultTone, faint = false, testID }: SideLineProps) {
  const styles = useStyles();
  const text = useUiText();
  const tone = useUiTextTone();
  const chance = predictionSideText(side, price);
  const ink = faint ? tone.faint : tone.ink;
  return <View style={styles.line} testID={testID} accessible
    accessibilityLabel={[chance, name, own ? 'Own' : null, win === null ? `released ${risk}` : `${resultTone ? 'risked' : 'risks'} ${risk}`,
      win === null ? null : `${resultTone ? 'result' : 'wins'} ${win}`].filter(Boolean).join(', ')}>
    <Text allowFontScaling={false} style={[text.bodyStrong, ink, { width: CHANCE_WIDTH }]}>{chance}</Text>
    <View style={styles.who}>
      <Text allowFontScaling={false} style={[text.body, faint ? tone.faint : tone.muted, styles.name]}>{name}</Text>
      {own ? <Tag label="Own" tone={faint ? 'faint' : 'neutral'} testID={testID ? `${testID}-own` : undefined} /> : null}
    </View>
    <Text allowFontScaling={false} style={[text.figure, tone.muted, { width: widths.risk, textAlign: 'right' }]}>{risk}</Text>
    {win === null ? <View style={{ width: widths.win }} /> : resultTone ? <ProfitFigure label={win} tone={resultTone} width={widths.win} />
      : <Text allowFontScaling={false} style={[text.figure, ink, { width: widths.win, textAlign: 'right' }]}>{win}</Text>}
  </View>;
}

/** A block's heading: its tag (`Bet`, `Offers`) and the figure that sums it (`12.50 in play`, `2.50 open`). */
function BlockHeading({ tag, caption }: { tag: string; caption: string }) {
  const styles = useStyles();
  const text = useUiText();
  const tone = useUiTextTone();
  return <View style={styles.heading}>
    <Tag label={tag} />
    <Text allowFontScaling={false} style={[text.body, tone.muted]}>{caption}</Text>
  </View>;
}

const plural = (count: number, one: string, many: string): string => (count === 1 ? one : many);

const settledFigures = (bet: PredictionBetRow, index: 0 | 1): { win: string; tone: PredictionTone; faint: boolean } => {
  const side = bet.sides[index];
  const lost = bet.winner !== null && bet.winner !== side.side;
  const result = bet.winner === null ? 0 : lost ? -side.risk : bet.moved;
  return { win: formatPredictionProfit(result), tone: predictionProfitTone(result), faint: lost };
};

/**
 * The two figure columns' widths for a card drawing these bets and offers in `mode`: each holds its widest figure
 * (a settled result is the signed label the block draws; `extraWins` are other figures sharing the column, such as a
 * week's profit) and never less than its header word.
 */
export const predictionBlockWidths = (mode: PredictionFigureMode, bets: PredictionBetRow[], offers: Pick<PredictionOfferRow, 'riskLabel' | 'winLabel'>[] = [], extraWins: string[] = []): PredictionColumnWidths => {
  const sides = bets.flatMap(bet => bet.sides);
  const wins = [...(mode === 'settled' ? bets.flatMap(bet => ([0, 1] as const).map(index => settledFigures(bet, index).win))
    : [...sides.map(side => side.winLabel), ...offers.map(offer => offer.winLabel)]), ...extraWins];
  return columnWidths(mode, [...sides.map(side => side.riskLabel), ...offers.map(offer => offer.riskLabel)], wins);
};

function BetSides({ bet, mode, widths }: { bet: PredictionBetRow; mode: PredictionFigureMode; widths: PredictionColumnWidths }) {
  return <>{([0, 1] as const).map(index => {
    const side = bet.sides[index];
    const settled = mode === 'settled' ? settledFigures(bet, index) : null;
    return <PredictionSideLine key={side.side} side={side.side} price={bet.price} name={side.bettor.name} own={side.bettor.own} widths={widths}
      risk={side.riskLabel} win={settled ? settled.win : side.winLabel} resultTone={settled?.tone} faint={settled?.faint}
      testID={`prediction-bet-${bet.matchId}-${side.side}`} />;
  })}</>;
}

/**
 * A market's bets: a `Bet` / `Bets` heading with `caption` (what is in play), then both sides of each bet. `settled`
 * draws Risked / Result: the signed, coloured result marks the winner and the losing line is faint.
 */
export function PredictionBetBlock({ bets, caption, mode = 'open', widths, testID }: {
  bets: PredictionBetRow[]; caption?: string; mode?: PredictionFigureMode; widths: PredictionColumnWidths; testID?: string;
}) {
  const styles = useStyles();
  if (bets.length === 0) return null;
  return <View style={styles.block} testID={testID}>
    {caption ? <BlockHeading tag={plural(bets.length, 'Bet', 'Bets')} caption={caption} /> : null}
    {bets.map(bet => <View key={bet.matchId}><BetSides bet={bet} mode={mode} widths={widths} /></View>)}
  </View>;
}

/**
 * A market's open offers under one `Offer` / `Offers` heading (`tag` names them otherwise, as a `Counter`) with `caption`
 * (what is still open): one line each, at its open remainder.
 */
export function PredictionOfferBlock({ offers, caption, tag, widths, testID }: {
  offers: PredictionOfferRow[]; caption: string; tag?: string; widths: PredictionColumnWidths; testID?: string;
}) {
  const styles = useStyles();
  if (offers.length === 0) return null;
  return <View style={styles.block} testID={testID}>
    <BlockHeading tag={tag ?? plural(offers.length, 'Offer', 'Offers')} caption={caption} />
    {offers.map(offer => <PredictionSideLine key={offer.offerId} side={offer.side} price={offer.price} name={offer.bettor.name} own={offer.bettor.own}
      risk={offer.riskLabel} win={offer.winLabel} widths={widths} testID={`prediction-offer-${offer.offerId}`} />)}
  </View>;
}

const chevron = <Icon name="chevron-right" colorRole="inkMuted" size="sm" />;

/** A market's statement with its figure so far and target, the chevron beside it opening the thread; its blocks follow. */
export function PredictionMarketSection({ groupId, facts, caption, children }: { groupId: string; facts: PredictionMarketFacts; caption: string | null; children: ReactNode }) {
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

/** A withdrawn or expired offer: its `Withdrawn` / `Expired` tag with what it released, its line drawn faint with no win. */
export function PredictionReleasedOfferBlock({ offer, widths, testID }: { offer: PredictionReleasedOfferRow; widths: PredictionColumnWidths; testID?: string }) {
  const styles = useStyles();
  return <View style={styles.block} testID={testID}>
    <BlockHeading tag={offer.state === 'withdrawn' ? 'Withdrawn' : 'Expired'} caption={`${offer.releasedLabel} released`} />
    <PredictionSideLine side={offer.side} price={offer.price} name={offer.bettor.name} own={offer.bettor.own} risk={offer.riskLabel} win={null}
      widths={widths} faint testID={`prediction-offer-${offer.offerId}`} />
  </View>;
}

const useStyles = makeStyles(() => ({
  blocks: { paddingHorizontal: uiSpace.md, paddingBottom: uiSpace.md, gap: uiSpace.sm },
  columns: { flexDirection: 'row', alignItems: 'baseline', gap: uiSpace.sm },
  line: { flexDirection: 'row', alignItems: 'center', gap: uiSpace.sm, minHeight: uiGeometry.compactControlHeight },
  who: { flex: 1, minWidth: 0, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: uiSpace.sm },
  name: { flexShrink: 1 },
  heading: { flexDirection: 'row', alignItems: 'center', gap: uiSpace.sm },
  block: { gap: uiSpace.xs },
}));
