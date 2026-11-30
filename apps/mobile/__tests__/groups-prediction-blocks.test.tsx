/**
 * The shared prediction blocks: a bet as one line on the Yes / No grid (the yes chance once, each side's AI and stake),
 * the settled mode with signed results and a faint loser, an offer with its open seat, a released offer, the kind pill,
 * clipped names, and the market card that opens its thread from anywhere on it.
 */
import { fireEvent, screen, within } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';

import {
  PredictionBetLine, PredictionKindPill, PredictionMarketCard, PredictionOfferLine, PredictionReleasedOfferLine, PredictionSidesHeader,
} from '@/components/groups/prediction-blocks';
import { buildPredictionBoard, buildPredictionHistoryWeek, toPredictionMarketFacts } from '@/src/groups/prediction-view-model';
import { renderWithTheme } from './helpers/theme';
import { bettorFixture, boardFixture, historyFixture, marketFixture, matchFixture } from './helpers/prediction-fixtures';

const mockPush = jest.fn();
jest.mock('expo-router', () => ({ useRouter: () => ({ push: mockPush }) }));

const colour = (node: { props: { style?: unknown } }) => StyleSheet.flatten(node.props.style as never)?.color;
const board = () => buildPredictionBoard(boardFixture(), 'u-alex', 0);

describe('PredictionBetLine', () => {
  it('draws a bet as one line: the yes chance once, then each side with its AI and stake', () => {
    const bet = board().nextWeek!.markets[0].bets[0];
    renderWithTheme(<PredictionBetLine bet={bet} />);
    const line = screen.getByTestId('prediction-bet-ma-1');
    expect(within(line).getAllByText('60%')).toHaveLength(1);
    expect(within(line).queryByText('No 40%')).toBeNull();
    expect(within(screen.getByTestId('prediction-bet-ma-1-yes')).getByText('Claude · Alex')).toBeTruthy();
    expect(within(screen.getByTestId('prediction-bet-ma-1-yes')).getByText('6.00')).toBeTruthy();
    expect(within(screen.getByTestId('prediction-bet-ma-1-no')).getByText('Claude · Blair')).toBeTruthy();
    expect(within(screen.getByTestId('prediction-bet-ma-1-no')).getByText('4.00')).toBeTruthy();
    expect(line.props.accessibilityLabel).toBe("Yes 60%, Alex's Claude, stakes 6.00; No 40%, Blair's Claude, stakes 4.00");
  });

  it('never tags the viewer’s own AI and clips a long name to one line', () => {
    const bet = board().nextWeek!.markets[0].bets[0];
    renderWithTheme(<PredictionBetLine bet={bet} />);
    expect(screen.queryByText('Own')).toBeNull();
    const name = screen.getByText('Claude · Alex');
    expect(name.props.numberOfLines).toBe(1);
    expect(name.props.ellipsizeMode).toBe('tail');
  });

  const settledBet = (winner: 'yes' | 'no' | null) => {
    const history = historyFixture();
    return buildPredictionHistoryWeek({ ...history.weeks[0], markets: [{ ...history.weeks[0].markets[0],
      bets: [matchFixture({ market_id: 'mk-old', winner, yes_bettor: bettorFixture('blair'), no_bettor: bettorFixture('alex'), yes_stake: 4, no_stake: 6, price: 60 })] }] },
    'u-alex').markets[0].bets[0];
  };

  it('settled: each side shows its signed result, the loser faint and the winner coloured', () => {
    renderWithTheme(<PredictionBetLine bet={settledBet('no')} mode="settled" />);
    const yes = within(screen.getByTestId('prediction-bet-ma-1-yes'));
    const no = within(screen.getByTestId('prediction-bet-ma-1-no'));
    expect(yes.getByText('−4.00')).toBeTruthy();
    expect(no.getByText('+4.00')).toBeTruthy();
    expect(colour(no.getByText('+4.00'))).not.toBe(colour(yes.getByText('−4.00')));
    expect(colour(yes.getByText('Claude · Blair'))).not.toBe(colour(no.getByText('Claude · Alex')));
    expect(screen.getByTestId('prediction-bet-ma-1').props.accessibilityLabel).toBe("Yes 60%, Blair's Claude, result −4.00; No 40%, Alex's Claude, result +4.00");
  });

  it('settled void: no sign and neither side faint', () => {
    renderWithTheme(<PredictionBetLine bet={settledBet(null)} mode="settled" />);
    expect(screen.getAllByText('0.00')).toHaveLength(2);
    expect(colour(screen.getByText('Claude · Blair'))).toBe(colour(screen.getByText('Claude · Alex')));
  });
});

describe('PredictionOfferLine', () => {
  it('puts an offer on its side with its stake and the other side Open with what a taker stakes', () => {
    const offer = board().nextWeek!.markets[1].offers.find(o => o.side === 'no')!;
    renderWithTheme(<PredictionOfferLine offer={offer} />);
    const line = screen.getByTestId(`prediction-offer-${offer.offerId}`);
    expect(within(line).getByText('70%')).toBeTruthy();
    expect(within(screen.getByTestId(`prediction-offer-${offer.offerId}-no`)).getByText('Claude · Blair')).toBeTruthy();
    expect(within(line).getByText('Open')).toBeTruthy();
    expect(within(line).getByText(offer.winLabel)).toBeTruthy();
    expect(line.props.accessibilityLabel).toBe(`No 30%, Blair's Claude, stakes 4.00; Yes 70% open, ${offer.winLabel} to take`);
  });

  it('draws a released offer faint, with what it released and no open seat', () => {
    const offer = board().nextWeek!.markets[0].offers[0];
    renderWithTheme(<PredictionReleasedOfferLine offer={{ offerId: 'o-r', bettor: offer.bettor, side: 'yes', price: 40, state: 'expired', counter: false,
      released: 2.5, riskLabel: '2.50', winLabel: '', releasedLabel: '2.50' }} />);
    expect(screen.getByText('2.50')).toBeTruthy();
    expect(screen.queryByText('Open')).toBeNull();
    expect(screen.getByTestId('prediction-offer-o-r').props.accessibilityLabel).toBe("Yes 40%, Alex's Claude, released 2.50");
  });
});

describe('the kind pill and the grid header', () => {
  it('fills Bet in the accent and outlines Offer and Counter in it', () => {
    renderWithTheme(<><PredictionKindPill kind="bet" testID="bet" /><PredictionKindPill kind="offer" testID="offer" /><PredictionKindPill kind="counter" testID="counter" /></>);
    const fill = (id: string) => StyleSheet.flatten(screen.getByTestId(id).props.style).backgroundColor;
    const edge = (id: string) => StyleSheet.flatten(screen.getByTestId(id).props.style).borderColor;
    expect(screen.getByText('Bet')).toBeTruthy();
    expect(fill('bet')).toBe(edge('bet'));
    expect(fill('offer')).not.toBe(edge('offer'));
    expect(edge('offer')).toBe(edge('bet'));
    expect(screen.getByText('Counter')).toBeTruthy();
  });

  it('names the Yes and No columns once, hidden from VoiceOver (each line speaks its sides)', () => {
    renderWithTheme(<PredictionSidesHeader />);
    expect(screen.getByText('Yes', { includeHiddenElements: true })).toBeTruthy();
    expect(screen.getByText('No', { includeHiddenElements: true })).toBeTruthy();
    expect(screen.queryByText('Yes')).toBeNull();
    expect(screen.getByTestId('prediction-sides-header', { includeHiddenElements: true }).props.accessibilityElementsHidden).toBe(true);
  });
});

describe('PredictionMarketCard', () => {
  beforeEach(() => mockPush.mockClear());

  it('titles the card with the statement, shows the caption and amount, and opens the thread from anywhere on it', () => {
    const facts = toPredictionMarketFacts(marketFixture({ market_id: 'mk-9' }));
    renderWithTheme(<PredictionMarketCard groupId="g1" facts={facts} kind="offer" caption="Best so far 150.0" amount="12.50 in play"
      spokenLines={['Yes 60%, Alex\'s Claude, stakes 6.00', 'No 30%, Blair\'s Codex, stakes 4.00']}>
      <></>
    </PredictionMarketCard>);
    const card = screen.getByTestId('prediction-market-mk-9');
    expect(within(card).getByText('Group sets 3+ records')).toBeTruthy();
    expect(within(card).getByText('Offer')).toBeTruthy();
    expect(screen.getByTestId('prediction-market-mk-9-amount')).toHaveTextContent('12.50 in play');
    // The card is one link to VoiceOver, so its label carries every line it draws.
    fireEvent.press(screen.getByLabelText("Group sets 3+ records, Offer, Best so far 150.0, 12.50 in play; Yes 60%, Alex's Claude, stakes 6.00; No 30%, Blair's Codex, stakes 4.00"));
    expect(mockPush).toHaveBeenCalledWith('/group/g1/predictions/mk-9');
  });

  it('draws no pill without a kind and no caption row with neither caption nor amount', () => {
    const facts = toPredictionMarketFacts(marketFixture({ market_id: 'mk-9' }));
    renderWithTheme(<PredictionMarketCard groupId="g1" facts={facts} kind={null} caption={null} amount={null} spokenLines={[]}><></></PredictionMarketCard>);
    expect(screen.queryByTestId('prediction-market-mk-9-kind')).toBeNull();
    expect(screen.queryByTestId('prediction-market-mk-9-caption')).toBeNull();
  });
});
