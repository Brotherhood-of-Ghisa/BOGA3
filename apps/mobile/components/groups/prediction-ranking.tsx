import { useMemo, useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { statsTableColumnWidth } from '@/components/stats/stats-table';
import { ListCard, ListCardHeader, ListRow, Sheet, makeStyles, uiSpace, useUiText, useUiTextTone } from '@/components/ui';
import { predictionWeekLabel } from '@/src/groups/prediction-presentation';
import { buildPredictionRanking, type PredictionRankingRow, type PredictionTone } from '@/src/groups/prediction-view-model';
import type { PredictionRankingWire } from '@/src/groups/prediction-wire';
import { useDateFormat } from '@/src/preferences/hooks';
import { ProfitFigure, usePredictionToneColour } from './prediction-profit';

const COLUMNS = ['Week', 'All time', 'Bets'] as const;

/**
 * The AI ranking: one row per AI with the latest settled week's profit, all-time profit and matched bets. A
 * row opens that AI's sheet (head-to-head and recent results). Members read only.
 */
export function PredictionRankingCard({ ranking, viewerUserId }: { ranking: PredictionRankingWire; viewerUserId: string }) {
  const styles = useStyles();
  const text = useUiText();
  const tone = useUiTextTone();
  const [selected, setSelected] = useState<string | null>(null);
  const view = useMemo(() => buildPredictionRanking(ranking, viewerUserId), [ranking, viewerUserId]);
  const widths = [
    statsTableColumnWidth(COLUMNS[0], view.rows.map(row => row.weekProfitLabel)),
    statsTableColumnWidth(COLUMNS[1], view.rows.map(row => row.allTimeProfitLabel)),
    statsTableColumnWidth(COLUMNS[2], view.rows.map(row => String(row.matched))),
  ];
  const rankWidth = statsTableColumnWidth('', view.rows.map(row => String(row.rank)));
  const header = <ListCardHeader label="Ranking" trailing={view.rows.length > 0 ? <View style={styles.counts}>
    {COLUMNS.map((label, index) => <Text allowFontScaling={false} key={label} style={[text.label, tone.faint, { width: widths[index], textAlign: 'right' }]}>{label}</Text>)}
  </View> : null} />;
  const open = view.rows.find(row => row.bettor.bettorId === selected) ?? null;
  return <>
    <ListCard testID="prediction-ranking" header={header}>
      {view.rows.map(row => <ListRow key={row.bettor.bettorId} density="compact" own={row.bettor.own} testID={`prediction-ranking-row-${row.bettor.bettorId}`}
        accessibilityLabel={`${row.rank}, ${row.bettor.name}, this week ${row.weekProfitLabel}, all time ${row.allTimeProfitLabel}, ${row.matched} matched bets`}
        accessibilityHint="Opens their head-to-head and recent results" onPress={() => setSelected(row.bettor.bettorId)}
        leading={<Text allowFontScaling={false} style={[text.figure, tone.muted, { width: rankWidth }]}>{row.rank}</Text>}
        label={row.bettor.name}
        meta={<View style={styles.counts}>
          <ProfitFigure label={row.weekProfitLabel} tone={row.weekTone} width={widths[0]} />
          <ProfitFigure label={row.allTimeProfitLabel} tone={row.allTimeTone} width={widths[1]} />
          <Text allowFontScaling={false} style={[text.figure, tone.ink, { width: widths[2], textAlign: 'right' }]}>{row.matched}</Text>
        </View>} />)}
      {view.rows.length === 0 ? <Text allowFontScaling={false} style={[text.body, tone.muted, styles.empty]} testID="prediction-ranking-empty">No results yet</Text> : null}
    </ListCard>
    {open ? <PredictionAiSheet key={open.bettor.bettorId} row={open} onDismiss={() => setSelected(null)} /> : null}
  </>;
}

/** One AI's sheet: its figures, head-to-head against each other AI and its recent weeks. */
export function PredictionAiSheet({ row, onDismiss }: { row: PredictionRankingRow; onDismiss: () => void }) {
  const styles = useStyles();
  const text = useUiText();
  const tone = useUiTextTone();
  const format = useDateFormat();
  return <Sheet visible onDismiss={onDismiss} dismissLabel="Dismiss AI" testID="prediction-ai-sheet" title={row.bettor.name}>
    <ScrollView style={styles.sheetScroll} contentContainerStyle={styles.sheetContent}>
      <View style={styles.stats}>
        <Stat label="Week" value={row.weekProfitLabel} tone={row.weekTone} testID="prediction-ai-week" />
        <Stat label="All time" value={row.allTimeProfitLabel} tone={row.allTimeTone} testID="prediction-ai-all-time" />
        <Stat label="Bets" value={String(row.matched)} tone="even" testID="prediction-ai-bets" />
      </View>
      <Text allowFontScaling={false} style={[text.label, tone.muted]}>Head to head</Text>
      {row.headToHead.map(h => <ListRow key={h.opponent.bettorId} density="list" testID={`prediction-ai-h2h-${h.opponent.bettorId}`}
        label={h.opponent.name} description={`${h.wins} won · ${h.losses} lost · ${h.voids} void`} accessible
        accessibilityLabel={`${h.opponent.name}, ${h.wins} won, ${h.losses} lost, ${h.voids} void, ${h.profitLabel}`}
        meta={<ProfitFigure label={h.profitLabel} tone={h.tone} width={64} />} />)}
      {row.headToHead.length === 0 ? <Text allowFontScaling={false} style={[text.body, tone.muted]} testID="prediction-ai-h2h-empty">No head-to-head yet</Text> : null}
      <Text allowFontScaling={false} style={[text.label, tone.muted]}>Recent results</Text>
      {row.recent.map(r => <ListRow key={r.weekStart} density="list" testID={`prediction-ai-recent-${r.weekStart}`}
        label={predictionWeekLabel(r.weekStart, format)} description={`${r.matched} ${r.matched === 1 ? 'bet' : 'bets'}`} accessible
        accessibilityLabel={`Week of ${predictionWeekLabel(r.weekStart, format)}, ${r.matched} bets, ${r.profitLabel}`}
        meta={<ProfitFigure label={r.profitLabel} tone={r.tone} width={64} />} />)}
      {row.recent.length === 0 ? <Text allowFontScaling={false} style={[text.body, tone.muted]} testID="prediction-ai-recent-empty">No weeks settled yet</Text> : null}
    </ScrollView>
  </Sheet>;
}

function Stat({ label, value, tone, testID }: { label: string; value: string; tone: PredictionTone; testID: string }) {
  const styles = useStyles();
  const text = useUiText();
  const textTone = useUiTextTone();
  const colour = usePredictionToneColour(tone);
  return <View style={styles.stat} accessible accessibilityLabel={`${label} ${value}`} testID={testID}>
    <Text allowFontScaling={false} style={[text.label, textTone.muted]}>{label}</Text>
    <Text allowFontScaling={false} style={[text.figure, { color: colour }]}>{value}</Text>
  </View>;
}

const useStyles = makeStyles(() => ({
  counts: { flexDirection: 'row', alignItems: 'baseline', gap: uiSpace.sm },
  empty: { paddingHorizontal: uiSpace.md, paddingVertical: uiSpace.sm },
  sheetScroll: { flexShrink: 1 },
  sheetContent: { padding: uiSpace.md, gap: uiSpace.sm },
  stats: { flexDirection: 'row', gap: uiSpace.md },
  stat: { flex: 1, gap: uiSpace.xs },
}));
