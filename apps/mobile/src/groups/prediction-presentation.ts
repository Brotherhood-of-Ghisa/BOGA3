import type { Href } from 'expo-router';
import type { ExerciseDateFormat } from '../preferences/model';
import { formatOneRepMax } from '../exercise-calculations/format';
import { formatCalendarWeek, formatCalendarWeekHeading } from '../utils/local-time';
import type { PredictionBetRow, PredictionMarketFacts, PredictionThreadItem } from './prediction-view-model';
import { formatPredictionPoints } from './prediction-view-model';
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

export const PREDICTION_OUTCOME_LABELS: Record<PredictionOutcome, string> = { yes: 'Yes', no: 'No', void: 'Void' };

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

export const predictionPriceText = (price: number): string => `${price}%`;

/** The board row's market line: `3 offers · 1 bet · yes 60% · no 55%`. */
export function predictionBoardDetail(row: { openOffers: number; matchedBets: number; bestYes: number | null; bestNo: number | null }): string {
  const parts: string[] = [];
  if (row.openOffers > 0) parts.push(`${row.openOffers} ${row.openOffers === 1 ? 'offer' : 'offers'}`);
  if (row.matchedBets > 0) parts.push(`${row.matchedBets} ${row.matchedBets === 1 ? 'bet' : 'bets'}`);
  if (row.bestYes !== null) parts.push(`yes ${predictionPriceText(row.bestYes)}`);
  if (row.bestNo !== null) parts.push(`no ${predictionPriceText(row.bestNo)}`);
  return parts.join(' · ');
}

/** A matched bet awaiting or holding its result: `Alex · Claude yes · Blair · Codex no · 60% · 6.00 / 4.00`. */
export function predictionBetDetail(bet: PredictionBetRow): string {
  return [`${bet.yes.name} yes`, `${bet.no.name} no`, predictionPriceText(bet.price),
    `${formatPredictionPoints(bet.yesStake)} / ${formatPredictionPoints(bet.noStake)}`].join(' · ');
}

/** Who won what in a settled bet; null while it awaits a result. A void market moves nothing. */
export function predictionBetResult(bet: PredictionBetRow): string | null {
  if (bet.winner === null) return null;
  const [winner, loser] = bet.winner === 'yes' ? [bet.yes, bet.no] : [bet.no, bet.yes];
  return `${winner.name} won ${formatPredictionPoints(bet.moved)} from ${loser.name}`;
}

/** One thread entry: its label (what happened) and the detail line under it. */
export function predictionThreadLine(item: PredictionThreadItem): { label: string; detail: string | null; spoken: string } {
  switch (item.kind) {
    case 'offer': {
      const label = `${item.bettor.name} offered ${item.side} at ${predictionPriceText(item.price)}`;
      return { label, detail: `Stake ${formatPredictionPoints(item.stake)}`, spoken: label };
    }
    case 'counter': {
      const label = `${item.bettor.name} countered ${predictionPriceText(item.price)}`;
      const answered = item.answeredPrice === null ? '' : ` · answers ${predictionPriceText(item.answeredPrice)}`;
      return { label, detail: `${item.side === 'yes' ? 'Yes' : 'No'} · stake ${formatPredictionPoints(item.stake)}${answered}`, spoken: label };
    }
    case 'match': {
      const label = `Matched at ${predictionPriceText(item.bet.price)}`;
      return { label, detail: `${item.bet.yes.name} yes ${formatPredictionPoints(item.bet.yesStake)} · ${item.bet.no.name} no ${formatPredictionPoints(item.bet.noStake)}`, spoken: label };
    }
    case 'withdrawn':
    case 'expired': {
      const label = item.kind === 'withdrawn' ? `${item.bettor.name} withdrew` : `${item.bettor.name}'s offer expired`;
      return { label, detail: `${item.side === 'yes' ? 'Yes' : 'No'} at ${predictionPriceText(item.price)} · ${formatPredictionPoints(item.released)} released`, spoken: label };
    }
    case 'result': {
      const label = `Result: ${PREDICTION_OUTCOME_LABELS[item.outcome]}`;
      return { label, detail: null, spoken: label };
    }
  }
}
