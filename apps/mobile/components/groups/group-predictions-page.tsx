import { useEffect, useMemo } from 'react';
import { useRouter } from 'expo-router';
import { Text } from 'react-native';
import { Card, Icon, ListRow, ScreenScroll, SectionHeader, useUiText, useUiTextTone } from '@/components/ui';
import { PageRefreshControl } from '@/components/ui/page-refresh-control';
import { predictionClosesIn, predictionHistoryHref } from '@/src/groups/prediction-presentation';
import { buildPredictionBoard, predictionReader } from '@/src/groups/prediction-view-model';
import { usePredictionBoard, usePredictionClock, usePredictionRanking } from '@/src/groups/use-predictions';
import { GroupInlineError, GroupMissingDataState, GroupStateView, pickInlineError } from './group-state-view';
import { GroupOfflineBanner } from './offline-banner';
import { PredictionNextWeekCards, PredictionThisWeekCards } from './prediction-board-cards';
import { PredictionRankingCard } from './prediction-ranking';
import { usePullToRefresh } from './use-pull-to-refresh';

/**
 * The Groups tab's `Predictions` page, shown only when the group has the setting on, in sections: the AI ranking,
 * this week's matched bets and next week's markets (a card each), then a way to past weeks. Members read only. A read the server
 * refuses (the setting went off, or access was lost) shows `onUnavailable` once so the pager asks the setting.
 */
export function GroupPredictionsPage({ groupId, userId, embedded = false, onUnavailable }: {
  groupId: string; userId: string; embedded?: boolean; onUnavailable?: () => void;
}) {
  const router = useRouter();
  const board = usePredictionBoard(groupId, userId);
  const ranking = usePredictionRanking(groupId, userId);
  const nowMs = usePredictionClock();
  const refresh = usePullToRefresh(async () => { await Promise.all([board.refresh(), ranking.refresh()]); });
  const unavailable = board.lostAccess || ranking.lostAccess;
  useEffect(() => { if (unavailable) onUnavailable?.(); }, [unavailable, onUnavailable]);
  // One naming rule across the page: a shared agent name in the ranking adds the member on the cards too.
  const reader = useMemo(() => predictionReader([board.data, ranking.data], userId), [board.data, ranking.data, userId]);
  const view = useMemo(() => (board.data ? buildPredictionBoard(board.data, reader, nowMs) : null), [board.data, reader, nowMs]);
  const error = pickInlineError(board.error, ranking.error);
  const offline = board.offline || ranking.offline;
  const retry = () => void Promise.all([board.refresh(), ranking.refresh()]);
  const contentContainerStyle = embedded ? { padding: 0 } : undefined;
  if (unavailable) {
    return <ScreenScroll testID="predictions-screen" contentContainerStyle={contentContainerStyle}>
      <GroupStateView testID="predictions-unavailable" title="Predictions aren't available" />
    </ScreenScroll>;
  }
  return <ScreenScroll testID="predictions-screen" contentContainerStyle={contentContainerStyle}
    refreshControl={<PageRefreshControl refreshing={refresh.pulling} onRefresh={refresh.onRefresh} />}>
    {offline ? <GroupOfflineBanner lastUpdatedAtMs={board.lastUpdatedAtMs ?? ranking.lastUpdatedAtMs} /> : null}
    {error && (board.data || ranking.data) ? <GroupInlineError testID="predictions-inline-error" error={error} onRetry={retry} /> : null}
    {!view || !ranking.data ? <GroupMissingDataState error={error} offline={offline} onRetry={retry} testIDPrefix="predictions" /> : <>
      <SectionHeader title="Ranking" />
      <PredictionRankingCard ranking={ranking.data} reader={reader} />
      <SectionHeader title="This week" />
      <PredictionThisWeekCards groupId={groupId} markets={view.thisWeek?.markets ?? []} />
      <SectionHeader title="Next week" trailing={<NextWeekCaption closesAtMs={view.nextWeek?.closesAtMs ?? null} nowMs={nowMs} state={view.nextWeek?.state ?? 'closed'} />} />
      <PredictionNextWeekCards groupId={groupId} markets={view.nextWeek?.markets ?? []} />
      <Card>
        <ListRow density="list" label="Past weeks" trailing={<Icon name="chevron-right" colorRole="inkMuted" size="sm" />} testID="predictions-history-link"
          accessibilityHint="Opens past weeks" onPress={() => router.push(predictionHistoryHref(groupId))} />
      </Card>
    </>}
  </ScreenScroll>;
}

/** When next week's board closes (`Closes in 2d 4h`), or `Closed`; nothing before a board exists. */
function NextWeekCaption({ closesAtMs, nowMs, state }: { closesAtMs: number | null; nowMs: number; state: 'open' | 'closed' | 'settled' }) {
  const text = useUiText();
  const tone = useUiTextTone();
  if (closesAtMs === null) return null;
  return <Text allowFontScaling={false} style={[text.body, tone.muted]} testID="prediction-next-week-caption">
    {state === 'open' ? predictionClosesIn(closesAtMs, nowMs) : 'Closed'}
  </Text>;
}
