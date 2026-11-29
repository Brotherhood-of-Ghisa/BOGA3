import type { Href } from 'expo-router';
import type { ExerciseDateFormat } from '../preferences/model';
import { formatOneRepMax } from '../exercise-calculations/format';
import { formatCalendarWeek, formatCalendarWeekHeading } from '../utils/local-time';
import type { PredictionBetRow, PredictionMarketFacts, PredictionOfferRow, PredictionThreadItem, PredictionThreadView } from './prediction-view-model';
import { formatPredictionPoints, predictionSideChance, type PredictionSide } from './prediction-view-model';
import type { PredictionOutcome } from './prediction-wire';

// Words the Predictions screens draw (`docs/specs/tech/group-predictions-contract.md`, "Member screens"):
// market statements, figures, captions and routes. Statements come from template parameters, name the member
// and never use gendered pronouns: the app does not know a member's pronouns.

export const predictionMarketHref = (groupId: string, marketId: string): Href =>
  `/group/${encodeURIComponent(groupId)}/predictions/${encodeURIComponent(marketId)}` as Href;
export const predictionHistoryHref = (groupId: string): Href => `/group/${encodeURIComponent(groupId)}/predictions/history` as Href;

const METRIC_WORDS: Record<string, string> = { e1rm: '1RM', volume: 'volume', improvement: 'improvement', seconds: 'time' };
const metricWord = (metric: string | null): string => (metric && METRIC_WORDS[metric]) || 'score';

/** A line as the market names it: `100`, `97.5`. */
const lineText = (line: number): string => String(Math.round(line * 10) / 10);

// An exercise name reads inside a sentence in lower case, except one that carries an acronym (`OHP`).
const inSentence = (name: string): string => (/[A-Z]{2,}/.test(name) ? name : name.toLowerCase());

/** One market's yes/no statement, from its template parameters. */
export function predictionStatement(facts: PredictionMarketFacts): string {
  const who = facts.memberName ?? 'A member';
  const exercise = facts.exerciseName ?? 'exercise';
  const exerciseInSentence = inSentence(exercise);
  const line = facts.line === null ? '' : lineText(facts.line);
  switch (facts.template) {
    case 'e1rm_line': return `${who} beats ${line}% of their ${exerciseInSentence} best`;
    case 'sets_line': return `${who} logs ${line}+ sets`;
    case 'records_line': return `Group sets ${line}+ records`;
    case 'cow_top': return `${who} tops the CoW ${metricWord(facts.metric)}`;
    case 'lead_change': return `The ${exerciseInSentence} ${metricWord(facts.metric)} lead changes hands`;
  }
}

const countText = (value: number): string => String(Math.round(value));
// Weight units stay unspoken while kg is the only unit (`copy.no-weight-unit`); a bodyweight unit stays.
const unitSuffix = (unit: string): string => (unit === '%BW' || unit === 'percent_bw' ? ' %BW' : '');

/** A settled market's figure, or an e1RM line's target while it is still open; null when nothing is known. */
export function predictionFigure(facts: PredictionMarketFacts): string | null {
  if (facts.outcome !== null) {
    if (facts.resultValue === null || facts.resultUnit === null) return null;
    const count = countText(facts.resultValue);
    switch (facts.resultUnit) {
      case 'sets': return `${count} sets`;
      case 'records': return `${count} records`;
      case 'lead_changes': return `${count} lead changes`;
      case 'place': return `Place ${count}`;
      default: return `Best ${formatOneRepMax(facts.resultValue)}${unitSuffix(facts.resultUnit)}`;
    }
  }
  if (facts.template === 'e1rm_line' && facts.target !== null && facts.baseline !== null) {
    return `Target ${formatOneRepMax(facts.target)}${unitSuffix(facts.baseline.unit)}`;
  }
  return null;
}

const plural = (count: number, one: string, many: string): string => `${count} ${count === 1 ? one : many}`;

/**
 * A market's figure so far, while its week is in play: `32 sets so far`, `Best so far 150.0`; null when the week is
 * not in play or the figure is unknown ([[copy.prediction-so-far]]).
 */
export function predictionFigureSoFar(facts: Pick<PredictionMarketFacts, 'figureSoFar'>): string | null {
  const figure = facts.figureSoFar;
  if (figure === null) return null;
  const count = Math.round(figure.value);
  switch (figure.unit) {
    case 'sets': return `${plural(count, 'set', 'sets')} so far`;
    case 'records': return `${plural(count, 'record', 'records')} so far`;
    case 'lead_changes': return `${plural(count, 'lead change', 'lead changes')} so far`;
    default: return `Best so far ${formatOneRepMax(figure.value)}${unitSuffix(figure.unit)}`;
  }
}

export const PREDICTION_OUTCOME_LABELS: Record<PredictionOutcome, string> = { yes: 'Yes', no: 'No', void: 'Void' };

/** The figure so far (`32 sets so far`), with an e1RM line's target (`Best so far 150.0 · Target 168.0`); null when none is known. */
export const predictionInPlayCaption = (facts: PredictionMarketFacts): string | null => {
  const soFar = predictionFigureSoFar(facts);
  return soFar === null ? null : [soFar, predictionFigure(facts)].filter(Boolean).join(' · ');
};

/** A settled market's result: who won and the figure that settled it (`No won · 38 sets`, an e1RM line with its target). */
export function predictionSettledText(facts: PredictionMarketFacts): string | null {
  if (facts.outcome === null) return null;
  const word = facts.outcome === 'void' ? 'Void' : `${PREDICTION_OUTCOME_LABELS[facts.outcome]} won`;
  const figure = predictionFigure(facts);
  const target = facts.template === 'e1rm_line' && facts.target !== null && facts.baseline !== null && figure !== null
    ? `Target ${formatOneRepMax(facts.target)}${unitSuffix(facts.baseline.unit)}` : null;
  return [word, figure, target].filter(Boolean).join(' · ');
}

/** The market page's figure line: the result once settled, the figure so far while in play, else an e1RM line's target. */
export const predictionMarketFigure = (facts: PredictionMarketFacts): string | null =>
  predictionSettledText(facts) ?? predictionInPlayCaption(facts) ?? predictionFigure(facts);

/** `Closes in 2d 4h`, `Closes in 3h 20m`, `Closes in 12m`; `Closing` inside the last minute. */
export function predictionClosesIn(closesAtMs: number, nowMs: number): string {
  const minutes = Math.max(0, Math.floor((closesAtMs - nowMs) / 60_000));
  if (minutes < 1) return 'Closing';
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  if (days > 0) return `Closes in ${days}d ${hours}h`;
  if (hours > 0) return `Closes in ${hours}h ${minutes % 60}m`;
  return `Closes in ${minutes}m`;
}

/** A week's Monday start (`2026-11-30`) as a calendar-week heading (`30 Nov – 6 Dec 2026`), like the CoW weeks. */
export const predictionWeekLabel = (weekStart: string, format: ExerciseDateFormat): string => formatCalendarWeekHeading(weekStart, format);

/** The same week for speech: full numeric dates. */
export const predictionWeekSpoken = (weekStart: string, format: ExerciseDateFormat): string => formatCalendarWeek(weekStart, format);

/**
 * A side named by its own chance ([[copy.prediction-sides]]): a price of 60 is `Yes 60%` and `No 40%`.
 */
export const predictionSideText = (side: PredictionSide, price: number): string =>
  `${side === 'yes' ? 'Yes' : 'No'} ${predictionSideChance(side, price)}%`;

/** The board row's market line: `3 offers · 1 bet · Yes 60% · No 45%` (the best resting yes and no offers). */
export function predictionBoardDetail(row: { openOffers: number; matchedBets: number; bestYes: number | null; bestNo: number | null }): string {
  const parts: string[] = [];
  if (row.openOffers > 0) parts.push(plural(row.openOffers, 'offer', 'offers'));
  if (row.matchedBets > 0) parts.push(plural(row.matchedBets, 'bet', 'bets'));
  if (row.bestYes !== null) parts.push(predictionSideText('yes', row.bestYes));
  if (row.bestNo !== null) parts.push(predictionSideText('no', row.bestNo));
  return parts.join(' · ');
}

/** A matched bet awaiting or holding its result: `Yes 60% Alex · Claude · No 40% Blair · Codex · 6.00 / 4.00`. */
export function predictionBetDetail(bet: PredictionBetRow): string {
  return [`${predictionSideText('yes', bet.price)} ${bet.yes.name}`, `${predictionSideText('no', bet.price)} ${bet.no.name}`,
    `${formatPredictionPoints(bet.yesStake)} / ${formatPredictionPoints(bet.noStake)}`].join(' · ');
}

/** Who won what in a settled bet; null while it awaits a result. A void market moves nothing. */
export function predictionBetResult(bet: PredictionBetRow): string | null {
  if (bet.winner === null) return null;
  const [winner, loser] = bet.winner === 'yes' ? [bet.yes, bet.no] : [bet.no, bet.yes];
  return `${winner.name} won ${formatPredictionPoints(bet.moved)} from ${loser.name}`;
}

/** A week's state as a tag: `Open`, `In play` (started, not yet over), `Closed` (over, awaiting its result) or `Settled`. */
export const predictionWeekStateLabel = (state: 'open' | 'closed' | 'settled', endsAtMs: number, nowMs: number): string =>
  state === 'open' ? 'Open' : state === 'settled' ? 'Settled' : nowMs < endsAtMs ? 'In play' : 'Closed';

/** The caption of an offer's block: what is still open, and of what it was posted with once part of it matched. */
export const predictionOfferOpenCaption = (offer: Pick<PredictionOfferRow, 'remaining' | 'stake'>): string =>
  offer.remaining < offer.stake ? `${formatPredictionPoints(offer.remaining)} open of ${formatPredictionPoints(offer.stake)}` : `${formatPredictionPoints(offer.remaining)} open`;

/** The caption of the Bets block: the points in play; once settled, the points staked and, when any, the points that moved. */
export const predictionBetsCaption = (view: Pick<PredictionThreadView, 'inPlayLabel' | 'movedLabel' | 'moved'>, settled: boolean): string =>
  !settled ? `${view.inPlayLabel} in play` : view.moved > 0 ? `${view.inPlayLabel} · ${view.movedLabel} moved` : view.inPlayLabel;

/** One thread entry: its label (what happened) and the detail line under it. */
export function predictionThreadLine(item: PredictionThreadItem): { label: string; detail: string | null; spoken: string } {
  switch (item.kind) {
    case 'offer': {
      const label = `${item.bettor.name} offered ${predictionSideText(item.side, item.price)} · ${formatPredictionPoints(item.stake)}`;
      return { label, detail: null, spoken: label };
    }
    case 'counter': {
      const label = `${item.bettor.name} countered with ${predictionSideText(item.side, item.price)} · ${formatPredictionPoints(item.stake)}`;
      // A counter takes the other side of the offer it answers.
      const answered = item.answeredPrice === null || item.answeredName === null ? null
        : `Answers ${predictionSideText(item.side === 'yes' ? 'no' : 'yes', item.answeredPrice)} from ${item.answeredName}`;
      return { label, detail: answered, spoken: label };
    }
    case 'take': {
      const label = `${item.taker.name} took ${predictionSideText(item.side, item.price)} · ${formatPredictionPoints(item.stake)}`;
      const total = formatPredictionPoints(item.bet.yesStake + item.bet.noStake);
      return { label, detail: item.settled ? `Bet: ${total}` : `Bet: ${total} in play`, spoken: label };
    }
    case 'withdrawn':
    case 'expired': {
      const label = `${item.kind === 'withdrawn' ? 'Withdrawn' : 'Expired'}: ${formatPredictionPoints(item.released)} of ${item.bettor.name}'s ${predictionSideText(item.side, item.price)}`;
      return { label, detail: null, spoken: label };
    }
    case 'result': {
      const label = `Result: ${predictionSettledText(item.facts)}`;
      return { label, detail: null, spoken: label };
    }
  }
}
