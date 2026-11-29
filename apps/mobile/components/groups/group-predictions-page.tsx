import { useEffect, useMemo } from 'react';
import { useRouter } from 'expo-router';
import { Icon, ListRow, ScreenScroll, Card } from '@/components/ui';
import { PageRefreshControl } from '@/components/ui/page-refresh-control';
import { predictionHistoryHref } from '@/src/groups/prediction-presentation';
import { buildPredictionBoard } from '@/src/groups/prediction-view-model';
import { usePredictionBoard, usePredictionClock, usePredictionRanking } from '@/src/groups/use-predictions';
import { GroupInlineError, GroupMissingDataState, GroupStateView, pickInlineError } from './group-state-view';
import { GroupOfflineBanner } from './offline-banner';
import { PredictionNextWeekCard, PredictionThisWeekCard } from './prediction-board-cards';
import { PredictionRankingCard } from './prediction-ranking';
import { usePullToRefresh } from './use-pull-to-refresh';

/**
 * The Groups tab's `Predictions` page, shown only when the group has the setting on: the AI ranking, this
 * week's matched bets, next week's open markets and a way to past weeks. Members read only. A read the server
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
  const view = useMemo(() => (board.data ? buildPredictionBoard(board.data, userId, nowMs) : null), [board.data, userId, nowMs]);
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
      <PredictionRankingCard ranking={ranking.data} viewerUserId={userId} />
      <PredictionThisWeekCard groupId={groupId} markets={view.thisWeek?.markets ?? []} />
      <PredictionNextWeekCard groupId={groupId} markets={view.nextWeek?.markets ?? []} closesAtMs={view.nextWeek?.closesAtMs ?? null}
        nowMs={nowMs} state={view.nextWeek?.state ?? 'closed'} />
      <Card>
        <ListRow density="list" label="Past weeks" trailing={<Icon name="chevron-right" colorRole="inkMuted" size="sm" />} testID="predictions-history-link"
          accessibilityHint="Opens past weeks" onPress={() => router.push(predictionHistoryHref(groupId))} />
      </Card>
    </>}
  </ScreenScroll>;
}
