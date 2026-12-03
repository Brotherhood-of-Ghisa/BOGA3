import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback } from 'react';

import { FormSection, ListRow, ScreenScroll, ValueRow } from '@/components/ui';
import { useAuth } from '@/src/auth';
import { LOAD_INPUT_MODE_LABELS } from '@/src/exercise-core';
import { groupCacheKeys, useGroupResource } from '@/src/groups';
import { listGroupSharedLibrary } from '@/src/groups/api';
import type { GroupSharedLibraryItem } from '@/src/groups/competition-wire';
import { formatMemberName } from '@/src/groups/stream-view-model';
import { GroupStateView, GroupMissingDataState, GroupsSignInRequired, GroupOfflineBanner } from '@/components/groups';
import { GroupExerciseVoteSection } from '@/components/groups/group-exercise-vote';
import { GroupTechniqueVideoLibrary } from '@/components/groups/group-technique-video-library';

export default function SharedExerciseDetailsRoute() {
  const { isConfigured, user } = useAuth();
  const { groupId, exerciseId } = useLocalSearchParams<{ groupId: string; exerciseId: string }>();
  if (!isConfigured || !user) return <GroupsSignInRequired isConfigured={isConfigured} />;
  if (!groupId || !exerciseId) return null;
  return <SharedExerciseDetails groupId={groupId} exerciseId={exerciseId} userId={user.id} />;
}

function SharedExerciseDetails({ groupId, exerciseId, userId }: { groupId: string; exerciseId: string; userId: string }) {
  const fetcher = useCallback(() => listGroupSharedLibrary(groupId), [groupId]);
  const resource = useGroupResource({ userId, cacheKey: groupCacheKeys.sharedLibrary(groupId), fetcher, evictGroupIdOnNotFound: groupId });
  const item = resource.data?.shared_exercises.find(candidate => candidate.id === exerciseId);
  const visible = item && (item.deleted_at_ms === null || item.shared_by.user_id === userId
    || (resource.dataReadEpoch >= 0 && !resource.offline && !resource.error && !resource.refreshing));
  return (
    <ScreenScroll testID="group-shared-exercise-details">
      {resource.offline ? <GroupOfflineBanner lastUpdatedAtMs={resource.lastUpdatedAtMs} /> : null}
      {visible ? <SharedExerciseFields item={item} userId={userId} />
        : resource.data || resource.lostAccess ? <GroupStateView title="This exercise is no longer available" testID="group-shared-detail-unavailable" />
          : <GroupMissingDataState error={resource.error} offline={resource.offline} onRetry={resource.refresh} testIDPrefix="group-shared-detail" />}
    </ScreenScroll>
  );
}

function SharedExerciseFields({ item, userId }: { item: GroupSharedLibraryItem; userId: string }) {
  const router = useRouter();
  const { exercise } = item;
  const related = exercise.group_exercise_id;
  return (
    <>
      <Stack.Screen options={{ title: exercise.name }} />
      <FormSection>
        <ValueRow label="Shared by" value={item.shared_by.user_id === userId ? 'You' : formatMemberName(item.shared_by.username)} />
        <ValueRow divider label="Weight entry" value={LOAD_INPUT_MODE_LABELS[exercise.load_input_mode]} />
        <ValueRow divider label="Recording" value={item.recording_mode === 'hold' ? 'Hold' : 'Reps'} />
        {item.deleted_at_ms !== null ? <ValueRow divider label="Status" value="Deleted" /> : null}
        {related ? <ListRow density="list" label="Related group exercise" description={exercise.group_exercise_name ?? undefined}
          onPress={() => router.push({
            pathname: '/group/[groupId]/exercises/[exerciseId]/edit',
            params: { groupId: item.group_id, exerciseId: related, mode: 'detail' },
          })} /> : null}
      </FormSection>
      {item.deleted_at_ms === null ? <>
        <GroupExerciseVoteSection groupId={item.group_id} exerciseId={item.id} userId={userId} shared />
        <GroupTechniqueVideoLibrary target={{ groupId: item.group_id, exerciseId: item.id, shared: true }} userId={userId} />
      </> : null}
    </>
  );
}
