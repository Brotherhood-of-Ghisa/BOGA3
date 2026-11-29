/**
 * The shared prediction blocks (side line, bet block, offer block, card header): the side wording, risk and win
 * figures, `Own`, the settled Risked/Result mode with its faint losing line, and one column header per card.
 */
import { screen, within } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';

import { ListCard } from '@/components/ui';
import {
  PredictionBetBlock, PredictionCardHeader, PredictionOfferBlock, PredictionReleasedOfferBlock, PredictionSideLine, predictionBlockWidths,
} from '@/components/groups/prediction-blocks';
import { buildPredictionBoard, buildPredictionHistoryWeek } from '@/src/groups/prediction-view-model';
import { statsTableColumnWidth } from '@/components/stats/stats-table';
import { renderWithTheme } from './helpers/theme';
import { bettorFixture, boardFixture, historyFixture, matchFixture } from './helpers/prediction-fixtures';

const widths = { risk: 48, win: 56 };
const colour = (node: { props: { style?: unknown } }) => StyleSheet.flatten(node.props.style as never)?.color;

describe('PredictionSideLine', () => {
  it('names the side by its own chance with the AI, Own, risk and win', () => {
    renderWithTheme(<PredictionSideLine side="no" price={40} name="Alex · Claude" own risk="2.50" win="1.66" widths={widths} testID="line" />);
    const line = within(screen.getByTestId('line'));
    expect(line.getByText('No 60%')).toBeTruthy();
    expect(line.getByText('Alex · Claude')).toBeTruthy();
    expect(line.getByText('Own')).toBeTruthy();
    expect(line.getByText('2.50')).toBeTruthy();
    expect(line.getByText('1.66')).toBeTruthy();
    expect(screen.getByTestId('line').props.accessibilityLabel).toBe('No 60%, Alex · Claude, Own, risks 2.50, wins 1.66');
  });

  it('draws no Own tag for another member and reads a settled figure as a result', () => {
    renderWithTheme(<PredictionSideLine side="yes" price={40} name="Blair · ChatGPT" own={false} risk="5.00" win="+7.50" resultTone="gain" widths={widths} testID="line" />);
    expect(screen.queryByText('Own')).toBeNull();
    expect(screen.getByTestId('line').props.accessibilityLabel).toBe('Yes 40%, Blair · ChatGPT, risked 5.00, result +7.50');
  });
});

describe('a line with nothing to win', () => {
  it('draws a released offer faint, with no win figure, and speaks what it released', () => {
    renderWithTheme(<PredictionSideLine side="no" price={40} name="Alex · Claude" own risk="2.50" win={null} widths={widths} faint testID="line" />);
    const line = within(screen.getByTestId('line'));
    expect(line.getByText('2.50')).toBeTruthy();
    expect(screen.getByTestId('line').props.accessibilityLabel).toBe('No 60%, Alex · Claude, Own, released 2.50');
  });
  it('names an offer block by a tag and draws a released offer under its Withdrawn or Expired tag', () => {
    const offer = buildPredictionBoard(boardFixture(), 'u-alex', 0).nextWeek!.markets[0].offers[0];
    const released = { offerId: 'o-r', bettor: offer.bettor, side: 'no' as const, price: 40, state: 'expired' as const, counter: false, released: 2.5, riskLabel: '2.50', winLabel: '', releasedLabel: '2.50' };
    renderWithTheme(<>
      <PredictionOfferBlock offers={[offer]} caption="4.00 open of 10.00" tag="Counter" widths={widths} testID="offers" />
      <PredictionReleasedOfferBlock offer={released} widths={widths} testID="released" />
      <PredictionReleasedOfferBlock offer={{ ...released, offerId: 'o-w', state: 'withdrawn' }} widths={widths} testID="withdrawn" />
    </>);
    expect(within(screen.getByTestId('offers')).getByText('Counter')).toBeTruthy();
    expect(within(screen.getByTestId('offers')).getByText('4.00 open of 10.00')).toBeTruthy();
    expect(within(screen.getByTestId('released')).getByText('Expired')).toBeTruthy();
    expect(within(screen.getByTestId('released')).getByText('2.50 released')).toBeTruthy();
    expect(within(screen.getByTestId('withdrawn')).getByText('Withdrawn')).toBeTruthy();
  });
});

describe('the bet and offer blocks', () => {
  const settledBet = (winner: 'yes' | 'no' | null) => {
    const history = historyFixture();
    const week = buildPredictionHistoryWeek({ ...history.weeks[0],
      markets: [{ ...history.weeks[0].markets[0], bets: [matchFixture({ market_id: 'mk-old', winner, yes_bettor: bettorFixture('blair'), no_bettor: bettorFixture('alex'), yes_stake: 4, no_stake: 6, price: 60 })] }] }, 'u-alex');
    return week.markets[0].bets;
  };

  it('settled mode names Risked and Result once, signs the result and draws the losing line faint', () => {
    const bets = settledBet('no');
    const settledWidths = predictionBlockWidths('settled', bets);
    renderWithTheme(<ListCard testID="card" header={<PredictionCardHeader label="Past" mode="settled" widths={settledWidths} />}>
      <PredictionBetBlock bets={bets} mode="settled" widths={settledWidths} />
    </ListCard>);
    const card = within(screen.getByTestId('card'));
    expect(card.getAllByText('Risked')).toHaveLength(1);
    expect(card.getAllByText('Result')).toHaveLength(1);
    expect(card.queryByText('Risks')).toBeNull();
    const yes = within(screen.getByTestId('prediction-bet-ma-1-yes'));
    const no = within(screen.getByTestId('prediction-bet-ma-1-no'));
    expect(yes.getByText('−4.00')).toBeTruthy();
    expect(no.getByText('+4.00')).toBeTruthy();
    expect(colour(yes.getByText('Yes 60%'))).toBe(colour(card.getByText('Risked')));
    expect(colour(no.getByText('No 40%'))).not.toBe(colour(card.getByText('Risked')));
    expect(no.getByText('Own')).toBeTruthy();
  });

  it('settled mode draws a void bet with no winner, faint line or sign', () => {
    renderWithTheme(<PredictionBetBlock bets={settledBet(null)} mode="settled" widths={widths} />);
    expect(screen.getAllByText('0.00')).toHaveLength(2);
    expect(colour(screen.getByText('Yes 60%'))).toBe(colour(screen.getByText('No 40%')));
  });

  it('the bet block pluralises its heading and the offer block shows each offer at its open remainder', () => {
    const board = buildPredictionBoard(boardFixture(), 'u-alex', 0);
    const market = board.nextWeek!.markets.find(row => row.offers.length > 1)!;
    renderWithTheme(<>
      <PredictionBetBlock bets={[...market.bets, ...board.nextWeek!.markets[0].bets, ...board.nextWeek!.markets[0].bets]} caption="x in play" widths={widths} testID="bets" />
      <PredictionOfferBlock offers={market.offers} caption={`${market.openLabel} open`} widths={widths} testID="offers" />
    </>);
    expect(within(screen.getByTestId('bets')).getByText('Bets')).toBeTruthy();
    const offers = within(screen.getByTestId('offers'));
    expect(offers.getByText('Offers')).toBeTruthy();
    expect(offers.getByText('9.50 open')).toBeTruthy();
    expect(offers.getByText('No 30%')).toBeTruthy();
    expect(offers.getByText('Yes 55%')).toBeTruthy();
  });

  it('draws nothing for an empty block', () => {
    renderWithTheme(<><PredictionBetBlock bets={[]} widths={widths} testID="bets" /><PredictionOfferBlock offers={[]} caption="0.00 open" widths={widths} testID="offers" /></>);
    expect(screen.queryByTestId('bets')).toBeNull();
    expect(screen.queryByTestId('offers')).toBeNull();
  });
});

describe('predictionBlockWidths', () => {
  const board = buildPredictionBoard(boardFixture(), 'u-alex', 0).nextWeek!.markets;
  const offers = board.flatMap(market => market.offers);

  it('sizes the settled columns from the signed results the lines draw', () => {
    const history = historyFixture();
    const bets = buildPredictionHistoryWeek({ ...history.weeks[0], markets: [{ ...history.weeks[0].markets[0],
      bets: [matchFixture({ market_id: 'mk-old', winner: 'no', yes_stake: 4, no_stake: 6, price: 60 })] }] }, 'u-alex').markets[0].bets;
    const widths = predictionBlockWidths('settled', bets);
    expect(widths.win).toBe(statsTableColumnWidth('Result', ['−4.00', '+4.00']));
    expect(widths.risk).toBe(statsTableColumnWidth('Risked', ['4.00', '6.00']));
  });

  it('widens the open columns for the offers it is given', () => {
    const bare = predictionBlockWidths('open', []);
    const withOffers = predictionBlockWidths('open', [], offers);
    expect(bare).toEqual({ risk: statsTableColumnWidth('Risks', []), win: statsTableColumnWidth('Wins', []) });
    expect(withOffers.risk).toBeGreaterThanOrEqual(bare.risk);
    expect(withOffers.win).toBe(statsTableColumnWidth('Wins', offers.map(offer => offer.winLabel)));
  });
});
