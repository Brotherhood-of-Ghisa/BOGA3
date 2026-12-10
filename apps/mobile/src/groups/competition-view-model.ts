import type { ExerciseDateFormat } from '@/src/preferences/model';
// Presentation preserves server values, ordering, units and public disclosure.
import { formatWeight } from '@/src/exercise-calculations/format';
import { formatBoardDate, formatBoardMemberLabel, formatOrdinal,
  type BoardRowViewModel, type GroupBoardScope, type PodiumCardViewModel } from './board-view-model';
import { competitionUnit, type CompetitionMetric, type CompetitionValue } from './competition-contract';
import type { AddedOneRepMaxDisplay } from './competition-set-display';
import type { CompetitionBoardRowWire, CompetitionEventWire,CompetitionHistoryValueWire, CompetitionExerciseWire,
  CompetitionHistoricalMetric, CompetitionPerformanceWire, CompetitionPodiumsWire, CompetitionRulesWire } from './competition-wire';
import { formatMemberName, formatMetricFigure } from './stream-view-model';
import type { GroupExercise } from './types';

export const COMPETITION_LABELS = { volume: 'Volume', e1rm: '1RM', seconds: 'Seconds' } as const;
// Unit labels follow [[copy.no-weight-unit]]; wire units remain unchanged.
export const COMPETITION_UNIT_LABELS = { kg_reps: '', kg: '', percent_bw_reps: '%BW', percent_bw: '%BW', seconds: 's' } as const;
const withUnit = (text: string, unit: string): string => unit ? `${text} ${unit}` : text;
export const speakHoldSeconds = (text: string): string => text.replace(/\b(\d+) s\b/g, '$1 seconds');
/** A competition figure with its unit label: `213.3`, `142.5 %BW`. */
export const formatCompetitionFigure = (value: number, unit: string): string =>
  withUnit(unit === 'seconds' ? String(value) : formatMetricFigure('e1rm',value), COMPETITION_UNIT_LABELS[unit as keyof typeof COMPETITION_UNIT_LABELS] ?? unit);
export const HISTORICAL_METRIC_LABELS: Record<CompetitionHistoricalMetric,string> = {
  weight: 'Weight',volume: 'Volume',e1rm: '1RM',seconds: 'Seconds',bodyweight_reps: 'Bodyweight reps',
  relative_strength: 'Relative strength',absolute_strength: 'Absolute strength',
};
export function competitionViewLabel(metric: CompetitionMetric,rules: CompetitionRulesWire): string {
  if (metric === 'seconds') return COMPETITION_LABELS.seconds;
  return withUnit(COMPETITION_LABELS[metric], COMPETITION_UNIT_LABELS[competitionUnit(metric,
    rules.bodyweight_calculations_enabled && rules.bodyweight_contribution > 0)]);
}
export function competitionDisplayValue(score: { metric: string; unit: string; value: number | null } & AddedOneRepMaxDisplay): number | null {
  return score.metric === 'e1rm' && score.unit === 'percent_bw' ? score.added_e1rm_percent_bw ?? null : score.value;
}
export function formatCompetitionValue(score: Pick<CompetitionValue,'metric'|'unit'|'value'> & AddedOneRepMaxDisplay): string {
  if (!Number.isFinite(score.value) || score.value <= 0) return 'Score unavailable';
  const value = competitionDisplayValue(score);
  return value === null || !Number.isFinite(value) ? 'Score unavailable' : formatCompetitionFigure(value,score.unit);
}
export function formatCompetitionPerformance(performance: CompetitionPerformanceWire): string {
  if (performance.recording_mode === 'hold') return formatSetFigure(performance);
  if (performance.visibility === 'normalized') return formatSetFigure(performance);
  const distribution = performance.source_load_input_mode === 'per_side_load' ? ' per side' : '';
  const value = Number(performance.weight_value);
  return `Weight ${Number.isFinite(value) ? formatWeight(value) : performance.weight_value}${distribution} × ${performance.reps}`;
}
/** A performed set as the session cards show it: `120.0 × 5`, `20.0 × 5 per side`; `5 reps` where the group hides loads. */
export function formatSetFigure(performance: CompetitionPerformanceWire): string {
  if (performance.recording_mode === 'hold') {
    const time = `${performance.duration_sec} s`;
    if (performance.visibility === 'normalized') return time;
    const distribution = performance.source_load_input_mode === 'per_side_load' ? ' per side' : '';
    return `${formatWeight(Number(performance.weight_value))}${distribution} × ${time}`;
  }
  if (performance.visibility === 'normalized') {
    const added = performance.normalized_metrics?.added_load_percent_bw;
    return added === null || added === undefined ? `${performance.reps} reps`
      : `${formatCompetitionFigure(added, 'percent_bw')} × ${performance.reps}`;
  }
  const distribution = performance.source_load_input_mode === 'per_side_load' ? ' per side' : '';
  const value = Number(performance.weight_value);
  return `${Number.isFinite(value) ? formatWeight(value) : performance.weight_value} × ${performance.reps}${distribution}`;
}
export const formatContributionPercent = (contribution: number): string =>
  String(Number((contribution * 100).toPrecision(15)));

export function buildCompetitionRow(row: CompetitionBoardRowWire,scope: GroupBoardScope,userId: string | null,
  dateFormat: ExerciseDateFormat): BoardRowViewModel {
  const memberLabel=formatBoardMemberLabel(row.member,row.former,userId);
  const valueLabel=formatCompetitionValue(row);
  const detailLabel=formatCompetitionPerformance(row.performance);
  const dateLabel=formatBoardDate(row.performance.achieved_at_ms,dateFormat);
  const certification=scope === 'all' ? row.certification ? 'certified' : 'uncertified' : null;
  return { key: row.member.user_id,rank: row.rank,rankLabel: String(row.rank),memberLabel,
    isMe: row.member.user_id === userId,former: row.former,valueLabel,detailLabel,dateLabel,certification,
    accessibilityLabel: speakHoldSeconds([formatOrdinal(row.rank),memberLabel,COMPETITION_LABELS[row.metric],valueLabel,
      detailLabel,dateLabel,certification].filter(Boolean).join(', ')) };
}
export function buildCompetitionPodiums(payload: CompetitionPodiumsWire,userId: string | null,
  dateFormat: ExerciseDateFormat): PodiumCardViewModel[] {
  return payload.podiums.map(({ exercise,board }) => {
    const podium=board.state === 'rebuilding' ? [] : board.entries.filter(row => row.rank <= 3);
    const rows=podium.map(row => ({ key: row.member.user_id,
      rank: row.rank,memberLabel: formatBoardMemberLabel(row.member,row.former,userId),isMe: row.member.user_id === userId,
      valueLabel: formatCompetitionValue(row),dateLabel: formatBoardDate(row.performance.achieved_at_ms,dateFormat) }));
    const viewLabel=`${board.certified ? 'Certified' : 'All'} · ${competitionViewLabel(board.metric,board.rules)}`;
    const emptyLabel=board.state === 'rebuilding' ? 'Recalculating under the new rules…'
      : rows.length === 0 ? board.certified ? 'No certified sets yet' : 'No sets yet' : null;
    const youLabel=board.state === 'rebuilding' ? null : board.me && board.me.rank > 3 ? `You: ${formatOrdinal(board.me.rank)}`
      : !board.me && rows.length > 0 ? 'You: not ranked' : null;
    const archived=exercise.archived_at_ms !== null;
    const latestRecordAtMs=podium.length > 0 ? Math.max(...podium.map(row => row.performance.achieved_at_ms)) : null;
    return { exerciseId: exercise.group_exercise_id,name: exercise.name,archived,viewLabel,rows,emptyLabel,youLabel,latestRecordAtMs,
      accessibilityLabel: speakHoldSeconds([exercise.name,archived ? 'archived' : null,viewLabel,
        ...rows.map(row => `${formatOrdinal(row.rank)} ${row.memberLabel} ${row.valueLabel} ${row.dateLabel}`),emptyLabel,youLabel].filter(Boolean).join(', ')) };
  });
}
export function describeCompetitionEvent(event: CompetitionEventWire,userId: string | null = null): string {
  if (event.kind === 'rules_change') return 'Group rules changed.';
  if (event.kind === 'record_voided' || event.voided) return 'Certification ended. Score unavailable.';
  const who=event.member?.user_id === userId ? 'You' : formatMemberName(event.member?.username ?? null);
  if (event.kind === 'link' || event.kind === 'unlink') return `${who} ${event.kind === 'link' ? 'linked' : 'unlinked'} an exercise to ${event.group_exercise.name}.`;
  const value=event.values.find(row => row.role === (event.kind === 'lead_change' ? 'leader' : 'record'));
  const figure=value ? formatCompetitionHistoricalFigure(value) : 'Score unavailable';
  const label=value ? HISTORICAL_METRIC_LABELS[value.metric] : event.metric ? HISTORICAL_METRIC_LABELS[event.metric] : 'Score';
  const holder=value?.member?.user_id === userId ? 'You' : value?.member ? formatMemberName(value.member.username) : who;
  return event.kind === 'lead_change' ? `${holder} · #1 ${label} · ${figure}.` : `${who} · ${label} ${figure}${event.reps === null ? '' : ` · ${event.reps} reps`}.`;
}

export function formatCompetitionHistoricalValue(value: CompetitionHistoryValueWire): string {
  const figure = formatCompetitionHistoricalFigure(value);
  return figure === 'Score unavailable' ? figure : `${HISTORICAL_METRIC_LABELS[value.metric]} ${figure}`;
}

export function formatCompetitionHistoricalFigure(value: CompetitionHistoryValueWire): string {
  const display = competitionDisplayValue(value);
  return value.unavailable || value.value === null || display === null || !Number.isFinite(display)
    ? 'Score unavailable' : formatCompetitionFigure(display,value.unit);
}

/** Linking consumes public catalogue identity; it never copies personal settings. */
export function competitionLinkExercise(exercise: CompetitionExerciseWire): GroupExercise {
  return { group_exercise_id: exercise.group_exercise_id,name: exercise.name,
    ...(exercise.rules.default_metric === 'seconds' ? { recording_mode: 'hold' as const } : {}),
    load_input_mode: exercise.rules.load_input_mode,source_exercise_id: exercise.source_exercise_id,
    archived_at_ms: exercise.archived_at_ms };
}
