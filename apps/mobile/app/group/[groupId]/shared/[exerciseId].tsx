import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useState } from 'react';
import { View } from 'react-native';

import { ActionButton, FormSection, ListRow, ScreenScroll, ValueRow, makeStyles, uiSpace } from '@/components/ui';
import { useAuth } from '@/src/auth';
import { LOAD_INPUT_MODE_LABELS } from '@/src/exercise-core';
import { groupCacheKeys, useGroupResource } from '@/src/groups';
import { listGroupSharedLibrary } from '@/src/groups/api';
import type { GroupSharedLibraryItem } from '@/src/groups/competition-wire';
import { formatMemberName } from '@/src/groups/stream-view-model';
import { GroupStateView, GroupMissingDataState, GroupsSignInRequired, GroupWriteNotice } from '@/components/groups';
import { GroupExerciseVoteSection } from '@/components/groups/group-exercise-vote';
import { GroupTechniqueVideoLibrary } from '@/components/groups/group-technique-video-library';
import { useSharedExerciseImport } from '@/components/groups/use-shared-exercise-import';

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
      {visible ? <SharedExerciseFields item={item} userId={userId} />
        : resource.data || resource.lostAccess ? <GroupStateView title="This exercise is no longer available" testID="group-shared-detail-unavailable" />
          : <GroupMissingDataState error={resource.error} offline={resource.offline} onRetry={resource.refresh} testIDPrefix="group-shared-detail" />}
    </ScreenScroll>
  );
}

function SharedExerciseFields({ item, userId }: { item: GroupSharedLibraryItem; userId: string }) {
  const styles = useStyles();
  const router = useRouter();
  const [feedback, setFeedback] = useState<{ tone: 'error' | 'success'; message: string } | null>(null);
  const setResult = useCallback((ok: boolean, message: string) => setFeedback({ tone: ok ? 'success' : 'error', message }), []);
  const { importing, isAdded, add, customize } = useSharedExerciseImport(setResult);
  const { exercise } = item;
  const related = exercise.group_exercise_id;
  const active = item.deleted_at_ms === null;
  const added = isAdded(item);
  return (
    <>
      <Stack.Screen options={{ title: exercise.name }} />
      {feedback ? <GroupWriteNotice message={feedback.message} tone={feedback.tone} testID="group-shared-detail-feedback" /> : null}
      <FormSection>
        <ValueRow label="Shared by" value={item.shared_by.user_id === userId ? 'You' : formatMemberName(item.shared_by.username)} />
        <ValueRow divider label="Weight entry" value={LOAD_INPUT_MODE_LABELS[exercise.load_input_mode]} />
        <ValueRow divider label="Recording" value={item.recording_mode === 'hold' ? 'Hold' : 'Reps'} />
        {active && added ? <ValueRow divider label="Your exercises" value="Added" testID="group-shared-detail-in-your-exercises" /> : null}
        {item.deleted_at_ms !== null ? <ValueRow divider label="Status" value="Deleted" /> : null}
        {related ? <ListRow density="list" label="Related group exercise" description={exercise.group_exercise_name ?? undefined}
          onPress={() => router.push({
            pathname: '/group/[groupId]/exercises/[exerciseId]/edit',
            params: { groupId: item.group_id, exerciseId: related, mode: 'detail' },
          })} /> : null}
      </FormSection>
      {active && !added ? (
        <View style={styles.actionsRow}>
          <ActionButton accessibilityLabel={`Add ${exercise.name} to my exercises`} disabled={importing}
            label="Add to my exercises" onPress={() => void add(item)} testID="group-shared-detail-add-btn" variant="primary" />
          <ActionButton disabled={importing} label="Customize…" onPress={() => void customize(item)}
            testID="group-shared-detail-customize-btn" variant="outline" />
        </View>
      ) : null}
      {active ? <>
        <GroupExerciseVoteSection groupId={item.group_id} exerciseId={item.id} userId={userId} shared />
        <GroupTechniqueVideoLibrary target={{ groupId: item.group_id, exerciseId: item.id, shared: true }} userId={userId} />
      </> : null}
    </>
  );
}

const useStyles = makeStyles(() => ({
  actionsRow: { flexDirection: 'row', flexWrap: 'wrap', gap: uiSpace.sm },
}));
