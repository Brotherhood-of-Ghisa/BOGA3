import type { RecordLine } from '@/src/session-insights/record-band';

import { formatCompetitionHistoricalFigure, HISTORICAL_METRIC_LABELS } from './competition-view-model';
import { splitRecordBoards } from './record-boards';
import type { CompetitionHistoryValueWire } from './competition-wire';
import type { WorkoutWatchRecord } from './workout-watch-wire';

function watchRecordLine(id: string, kind: 'PR' | 'GR', figure: CompetitionHistoryValueWire): RecordLine {
  const metric = HISTORICAL_METRIC_LABELS[figure.metric];
  const value = formatCompetitionHistoricalFigure(figure);
  return {
    key: `${id}:${figure.metric}`,
    label: `${kind} · New ${metric}`,
    set: value,
    spoken: `${kind === 'GR' ? 'Group record' : 'Personal record'} for ${metric}, ${value}`,
  };
}

export function workoutWatchRecordLines(records: readonly WorkoutWatchRecord[], setIds: ReadonlySet<string>): RecordLine[] {
  return records.flatMap(({ event, group_record_metrics }) => {
    if (!event.set_id || !setIds.has(event.set_id)) return [];
    const boards = splitRecordBoards(event, { group_record_metrics });
    return [
      ...boards.groupRecords.map(figure => watchRecordLine(event.event_id, 'GR', figure)),
      ...boards.personalRecords.map(figure => watchRecordLine(event.event_id, 'PR', figure)),
    ];
  });
}
