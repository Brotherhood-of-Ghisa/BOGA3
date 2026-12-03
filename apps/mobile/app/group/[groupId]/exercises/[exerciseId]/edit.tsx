import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback } from 'react';

import {
  GroupLostAccessState,
  GroupMissingDataState,
  GroupStateView,
  GroupsSignInRequired,
  pickInlineError,
} from '@/components/groups';
import { ScreenScroll } from '@/components/ui';
import { useAuth } from '@/src/auth';
import { GroupComparisonFormFields,comparisonRulesFromWire,emptyComparisonRules } from '@/components/groups/group-comparison-form';
import { GroupExerciseVoteSection } from '@/components/groups/group-exercise-vote';
import { GroupTechniqueVideoLibrary } from '@/components/groups/group-technique-video-library';
import { GroupExerciseLinkSection } from '@/components/groups/group-exercise-link-section';
import { useGroupExerciseLinkFlow } from '@/components/groups/use-group-exercise-link-flow';
import { competitionLinkExercise } from '@/src/groups/competition-view-model';
import { useComparisonDraft } from '@/components/groups/use-comparison-draft';
import type { CompetitionRules as GroupExerciseRules } from '@/src/groups/competition-contract';
import type { CompetitionExerciseListWire as GroupMetricExerciseListWire } from '@/src/groups/competition-wire';
import { listCompetitionExercises, updateCompetitionExercise } from '@/src/groups/api';
import {
  canManageGroup,
  describeGroupExerciseWriteError,
  getGroup,
  groupCacheKeys,
  useGroupAction,
  useGroupResource,
  useMountedRef,
  type GroupGetResult,
} from '@/src/groups';

const firstParam = (value: string | string[] | undefined): string | null =>
  (Array.isArray(value) ? value[0] : value) ?? null;

/**
 * A group exercise's page, opened from its Exercise library row: `Your link`
 * (which of my exercises is linked, Link / Unlink) for every member, then the
 * read-only vote tally and comparison rules — rules edited by the owner and admins through the versioned
 * competition writer, read only for members and on an archived exercise.
 */
export default function EditGroupExerciseRoute() {
  const { isConfigured, user } = useAuth();
  const params = useLocalSearchParams<{ groupId?: string | string[]; exerciseId?: string | string[]; mode?: string | string[] }>();
  const groupId = firstParam(params.groupId);
  const exerciseId = firstParam(params.exerciseId);
  const browse = firstParam(params.mode) === 'detail';
  if (!isConfigured || !user) {
    return <GroupsSignInRequired isConfigured={isConfigured} />;
  }
  if (!groupId || !exerciseId) {
    return null;
  }
  return <EditGroupExerciseContent key={`${user.id}:${groupId}:${exerciseId}`} browse={browse} exerciseId={exerciseId} groupId={groupId} userId={user.id} />;
}

function EditGroupExerciseContent({ userId, groupId, exerciseId, browse }: { userId: string; groupId: string; exerciseId: string; browse: boolean }) {
  const router = useRouter();
  const groupFetcher = useCallback(() => getGroup(groupId), [groupId]);
  const group = useGroupResource<GroupGetResult>({
    userId,
    cacheKey: groupCacheKeys.group(groupId),
    fetcher: groupFetcher,
    evictGroupIdOnNotFound: groupId,
  });
  const exercisesFetcher = useCallback(() => listCompetitionExercises(groupId), [groupId]);
  const exercises = useGroupResource<GroupMetricExerciseListWire>({
    userId,
    cacheKey: groupCacheKeys.groupExercises(groupId),
    fetcher: exercisesFetcher,
    evictGroupIdOnNotFound: groupId,
  });
  const update = useGroupAction((core: GroupExerciseRules, revision: number) => updateCompetitionExercise({ groupId,exerciseId,revision,name: core.name,mode: core.loadInputMode,contribution: core.bodyweightContribution,metric: core.defaultMetric }));
  const mounted = useMountedRef();

  const onSubmit = async (core: GroupExerciseRules, revision: number | null) => {
    if (revision === null) return;
    const result = await update.run(core, revision);
    // Back during a slow save already left this screen: going back again would pop the group screen.
    if (!mounted.current) return;
    if (result.ok) {
      // The group screen's Exercises segment refreshes on focus.
      router.back();
      return;
    }
    if (result.error.code === 'FORBIDDEN' || result.error.code === 'NOT_FOUND' || result.error.code === 'VALIDATION' || result.error.code === 'CONFLICT') {
      void group.refresh();
      void exercises.refresh();
    }
  };

  const exercise = exercises.data?.exercises.find((candidate) => candidate.group_exercise_id === exerciseId) ?? null;

  const draft=useComparisonDraft(exercise ? comparisonRulesFromWire(exercise) : emptyComparisonRules,exercise ?? undefined);

  const groupName = group.data?.group.name ?? '';
  const flow = useGroupExerciseLinkFlow({ groupId, groupName, offline: group.offline || exercises.offline });

  let body;
  if (group.lostAccess || exercises.lostAccess) {
    body = <GroupLostAccessState testID="group-exercise-edit-lost-access" />;
  } else if (!group.data || !exercises.data) {
    body = (
      <GroupMissingDataState
        error={pickInlineError(group.error, exercises.error)}
        offline={group.offline || exercises.offline}
        onRetry={() => {
          void group.refresh();
          void exercises.refresh();
        }}
        testIDPrefix="group-exercise-edit"
      />
    );
  } else if (!exercise) {
    body = <GroupStateView testID="group-exercise-edit-missing" title="This exercise is no longer available" />;
  } else {
    const archived = exercise.archived_at_ms !== null;
    const editable = !browse && canManageGroup(group.data.group.my_role) && !archived;
    body = (
      <>
        <Stack.Screen options={{ title: editable ? 'Edit rules' : exercise.name }} />
        {!editable ? <>
          <GroupExerciseLinkSection exercise={competitionLinkExercise(exercise)} flow={flow} />
          <GroupExerciseVoteSection groupId={groupId} exerciseId={exerciseId} userId={userId} />
          <GroupTechniqueVideoLibrary target={{ groupId, exerciseId }} userId={userId} />
        </> : null}
        {archived ? <GroupStateView testID="group-exercise-edit-archived" title="Archived" /> : null}
        <GroupComparisonFormFields
          draft={draft}
          bodyweightCalculationsEnabled={group.data.group.bodyweight_calculations_enabled}
          errorMessage={update.error ? describeGroupExerciseWriteError(update.error) : null}
          existing={exercise}
          onSubmit={(core, revision) => void onSubmit(core, revision)}
          pending={update.pending}
          pendingLabel="Saving…"
          readOnly={!editable}
          submitLabel="Save changes"
        />
        {flow.sheets}
      </>
    );
  }

  return (
    <ScreenScroll automaticallyAdjustKeyboardInsets keyboardDismissMode="on-drag" keyboardShouldPersistTaps="handled" testID="group-exercise-edit-screen">
      {body}
    </ScreenScroll>
  );
}
