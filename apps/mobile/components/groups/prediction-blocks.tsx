import { useRouter } from 'expo-router';
import type { ReactNode } from 'react';
import { Text, View } from 'react-native';
import { statsTableColumnWidth } from '@/components/stats/stats-table';
import { Card, Icon, ListRow, Tag, makeStyles, uiBorder, uiSpace, uiTypography, useUiText, useUiTextTone } from '@/components/ui';
import { predictionMarketHref, predictionSideText, predictionStatement } from '@/src/groups/prediction-presentation';
import {
  formatPredictionProfit, predictionProfitTone, type PredictionBetRow, type PredictionMarketFacts, type PredictionOfferRow, type PredictionReleasedOfferRow,
  type PredictionSide, type PredictionTone,
} from '@/src/groups/prediction-view-model';
import { usePredictionToneColour } from './prediction-profit';
import { PredictionRowText } from './prediction-row-text';

// The blocks every Predictions screen draws a market's money with. A bet always has two sides, so it is one line on a
// Yes / No grid: the yes chance once, then each side's AI and its stake (what the other side wins). A settled bet puts
// each side's signed, coloured result in place of its stake, the losing side faint. An offer is a bet with one seat
// taken: its AI and stake on its side, and on the other `Open` with the stake a taker would put up. Names are one
// line, clipped; the full name is spoken.

export type PredictionFigureMode = 'open' | 'settled';
export type PredictionKind = 'bet' | 'offer' | 'counter';

const CHANCE_WIDTH = statsTableColumnWidth('', ['99%']);
const KIND_LABELS: Record<PredictionKind, string> = { bet: 'Bet', offer: 'Offer', counter: 'Counter' };

/** A market's kind as an accent pill: `Bet` filled once anything matched, `Offer` / `Counter` outlined while only offered. */
export function PredictionKindPill({ kind, testID }: { kind: PredictionKind; testID?: string }) {
  return <Tag label={KIND_LABELS[kind]} tone={kind === 'bet' ? 'accent' : 'accentOutline'} testID={testID} />;
}

/** The grid's column words, once above a card's lines. */
export function PredictionSidesHeader() {
  const styles = useStyles();
  const text = useUiText();
  const tone = useUiTextTone();
  return <View style={styles.line} testID="prediction-sides-header" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
    <View style={{ width: CHANCE_WIDTH }} />
    <Text allowFontScaling={false} style={[text.label, tone.faint, styles.cell]}>Yes</Text>
    <Text allowFontScaling={false} style={[text.label, tone.faint, styles.cell]}>No</Text>
  </View>;
}

type Cell = { name: string; figure: string; faint?: boolean; resultTone?: PredictionTone; testID?: string } | null;

function SideCell({ cell }: { cell: Cell }) {
  const styles = useStyles();
  const text = useUiText();
  const tone = useUiTextTone();
  const resultColour = usePredictionToneColour(cell?.resultTone ?? 'even');
  if (!cell) return <View style={styles.cell} />;
  const ink = cell.faint ? tone.faint : tone.ink;
  const figure = cell.resultTone && !cell.faint ? { color: resultColour } : ink;
  return <View style={[styles.cell, styles.cellRow]} testID={cell.testID}>
    <Text allowFontScaling={false} numberOfLines={1} ellipsizeMode="tail" style={[text.body, cell.faint ? tone.faint : tone.muted, styles.name]}>{cell.name}</Text>
    <Text allowFontScaling={false} style={[text.figure, figure]}>{cell.figure}</Text>
  </View>;
}

function GridLine({ price, yes, no, faint = false, accessibilityLabel, testID }: {
  price: number; yes: Cell; no: Cell; faint?: boolean; accessibilityLabel: string; testID?: string;
}) {
  const styles = useStyles();
  const text = useUiText();
  const tone = useUiTextTone();
  return <View style={styles.line} accessible accessibilityLabel={accessibilityLabel} testID={testID}>
    <Text allowFontScaling={false} style={[text.bodyStrong, faint ? tone.faint : tone.ink, { width: CHANCE_WIDTH }]}>{`${price}%`}</Text>
    <SideCell cell={yes} />
    <SideCell cell={no} />
  </View>;
}

const settledFigures = (bet: PredictionBetRow, index: 0 | 1): { figure: string; tone: PredictionTone; faint: boolean } => {
  const side = bet.sides[index];
  const lost = bet.winner !== null && bet.winner !== side.side;
  const result = bet.winner === null ? 0 : lost ? -side.risk : bet.moved;
  return { figure: formatPredictionProfit(result), tone: predictionProfitTone(result), faint: lost };
};

/** One bet on the grid: the yes chance, each side's AI and stake (`settled`: its signed result, the losing side faint). */
export function PredictionBetLine({ bet, mode = 'open' }: { bet: PredictionBetRow; mode?: PredictionFigureMode }) {
  const cells = ([0, 1] as const).map(index => {
    const side = bet.sides[index];
    const settled = mode === 'settled' ? settledFigures(bet, index) : null;
    return { name: side.bettor.name, figure: settled ? settled.figure : side.riskLabel, faint: settled?.faint, resultTone: settled?.tone,
      testID: `prediction-bet-${bet.matchId}-${side.side}` };
  });
  return <GridLine price={bet.price} yes={cells[0]} no={cells[1]} accessibilityLabel={predictionBetSpoken(bet, mode)} testID={`prediction-bet-${bet.matchId}`} />;
}

/** What a bet line says to VoiceOver: each side's chance, AI (in full) and stake, or its result once settled. */
export const predictionBetSpoken = (bet: PredictionBetRow, mode: PredictionFigureMode = 'open'): string =>
  ([0, 1] as const).map(index => {
    const side = bet.sides[index];
    const settled = mode === 'settled' ? settledFigures(bet, index) : null;
    return `${predictionSideText(side.side, bet.price)}, ${side.bettor.spokenName}, ${settled ? 'result' : 'stakes'} ${settled ? settled.figure : side.riskLabel}`;
  }).join('; ');

type OfferLike = Pick<PredictionOfferRow, 'offerId' | 'side' | 'price' | 'bettor' | 'riskLabel'> & { winLabel: string | null };

const other = (side: PredictionSide): PredictionSide => (side === 'yes' ? 'no' : 'yes');

/** One offer on the grid: its AI and stake on its side, `Open` with what a taker stakes on the other; released, faint with no open seat. */
export function PredictionOfferLine({ offer, faint = false }: { offer: OfferLike; faint?: boolean }) {
  const own: Cell = { name: offer.bettor.name, figure: offer.riskLabel, faint, testID: `prediction-offer-${offer.offerId}-${offer.side}` };
  const seat: Cell = offer.winLabel === null ? null : { name: 'Open', figure: offer.winLabel, faint: true };
  return <GridLine price={offer.price} faint={faint} yes={offer.side === 'yes' ? own : seat} no={offer.side === 'no' ? own : seat}
    accessibilityLabel={predictionOfferSpoken(offer, faint)} testID={`prediction-offer-${offer.offerId}`} />;
}

/** What an offer line says to VoiceOver: its side, AI (in full) and stake, then the open seat and what a taker stakes. */
export const predictionOfferSpoken = (offer: OfferLike, released = false): string =>
  [`${predictionSideText(offer.side, offer.price)}, ${offer.bettor.spokenName}, ${released ? 'released' : 'stakes'} ${offer.riskLabel}`,
    offer.winLabel === null ? null : `${predictionSideText(other(offer.side), offer.price)} open, ${offer.winLabel} to take`].filter(Boolean).join('; ');

/** A released (withdrawn or expired) offer on the grid, faint, with what it released and no open seat. */
export function PredictionReleasedOfferLine({ offer }: { offer: PredictionReleasedOfferRow }) {
  return <PredictionOfferLine offer={{ ...offer, riskLabel: offer.releasedLabel, winLabel: null }} faint />;
}

/** A block's heading: its pill or tag, when it has one (`Counter`, `Expired`), and the figure that sums it (`2.50 open of 10.00`). */
export function PredictionBlockHeading({ tag, caption }: { tag: ReactNode; caption: string }) {
  const styles = useStyles();
  const text = useUiText();
  const tone = useUiTextTone();
  return <View style={styles.heading}>
    {tag ? <View style={styles.centred}>{tag}</View> : null}
    <Text allowFontScaling={false} style={[text.body, tone.muted]}>{caption}</Text>
  </View>;
}

const chevron = <Icon name="chevron-right" colorRole="inkMuted" size="sm" />;

/**
 * One market as its own card, the whole card opening its thread: the statement as its title (with the kind pill
 * when given), a caption row (the figure so far on the left, `12.50 in play` on the right), then its grid. The card is one
 * link to VoiceOver, so it speaks its lines too (`spokenLines`: each line's own label, which iOS cannot reach inside it).
 */
export function PredictionMarketCard({ groupId, facts, kind, caption, amount, spokenLines, children }: {
  groupId: string; facts: PredictionMarketFacts; kind: PredictionKind | null; caption: string | null; amount: string | null;
  spokenLines: string[]; children: ReactNode;
}) {
  const router = useRouter();
  const styles = useStyles();
  const text = useUiText();
  const tone = useUiTextTone();
  const statement = predictionStatement(facts);
  return <Card testID={`prediction-market-${facts.marketId}`} onPress={() => router.push(predictionMarketHref(groupId, facts.marketId))}
    accessibilityLabel={[[statement, kind ? KIND_LABELS[kind] : null, caption, amount].filter(Boolean).join(', '), ...spokenLines].join('; ')} style={styles.card}>
    <View style={styles.title}>
      <Text allowFontScaling={false} style={[text.option, tone.ink, styles.statement]}>{statement}</Text>
      {kind ? <View style={styles.centred}><PredictionKindPill kind={kind} testID={`prediction-market-${facts.marketId}-kind`} /></View> : null}
      <View style={styles.centred}>{chevron}</View>
    </View>
    {caption || amount ? <View style={styles.captionRow}>
      <Text allowFontScaling={false} style={[text.body, tone.muted, styles.statement]} testID={`prediction-market-${facts.marketId}-caption`}>{caption ?? ''}</Text>
      {amount ? <Amount amount={amount} testID={`prediction-market-${facts.marketId}-amount`} /> : null}
    </View> : null}
    <View style={styles.grid}><PredictionSidesHeader />{children}</View>
  </Card>;
}

/** `12.50 in play`: the figure in the figure face, its words in body text. */
function Amount({ amount, testID }: { amount: string; testID: string }) {
  const styles = useStyles();
  const text = useUiText();
  const tone = useUiTextTone();
  const [figure, ...words] = amount.split(' ');
  return <Text allowFontScaling={false} style={[text.body, tone.muted]} testID={testID}>
    <Text allowFontScaling={false} style={[text.figure, tone.ink, styles.amount]}>{figure}</Text>{words.length > 0 ? ` ${words.join(' ')}` : ''}
  </Text>;
}

/** A market inside a larger card (a past week): its statement and caption as a row opening the thread, its grid below (none without lines). */
export function PredictionMarketSection({ groupId, facts, caption, lines = true, children }: {
  groupId: string; facts: PredictionMarketFacts; caption: string | null; lines?: boolean; children: ReactNode;
}) {
  const router = useRouter();
  const styles = useStyles();
  const statement = predictionStatement(facts);
  return <View testID={`prediction-market-section-${facts.marketId}`}>
    <ListRow density="list" trailing={chevron} testID={`prediction-market-${facts.marketId}`}
      accessibilityLabel={caption ? `${statement}, ${caption.replace(/\n/g, ', ')}` : statement} accessibilityHint="Opens the market thread"
      onPress={() => router.push(predictionMarketHref(groupId, facts.marketId))}><PredictionRowText title={statement} detail={caption} /></ListRow>
    {lines ? <View style={styles.sectionGrid}><PredictionSidesHeader />{children}</View> : null}
  </View>;
}

const useStyles = makeStyles((roles) => ({
  card: { padding: uiSpace.md, gap: uiSpace.xs },
  title: { flexDirection: 'row', alignItems: 'flex-start', gap: uiSpace.sm },
  statement: { flex: 1, minWidth: 0 },
  // Beside the title's first line, however many lines it wraps to.
  centred: { minHeight: uiTypography.lineHeight.lg, justifyContent: 'center' },
  captionRow: { flexDirection: 'row', alignItems: 'baseline', gap: uiSpace.sm },
  amount: { fontWeight: '600' },
  grid: { marginTop: uiSpace.sm, paddingTop: uiSpace.sm, borderTopWidth: uiBorder.width, borderTopColor: roles.ruleSoft, gap: uiSpace.xs },
  sectionGrid: { paddingHorizontal: uiSpace.md, paddingBottom: uiSpace.md, gap: uiSpace.xs },
  line: { flexDirection: 'row', alignItems: 'center', gap: uiSpace.sm },
  cell: { flex: 1, minWidth: 0 },
  cellRow: { flexDirection: 'row', alignItems: 'baseline', gap: uiSpace.xs },
  name: { flex: 1, minWidth: 0 },
  heading: { flexDirection: 'row', alignItems: 'center', gap: uiSpace.sm },
}));
