import { useCallback } from 'react';

import { listGroupExerciseVotes } from './api';
import { groupCacheKeys } from './cache';
import { useGroupResource } from './use-group-resource';

export function useGroupExerciseVotes(groupId: string, userId: string) {
  const fetcher = useCallback(() => listGroupExerciseVotes(groupId), [groupId]);
  return useGroupResource({ userId, cacheKey: groupCacheKeys.exerciseVotes(groupId), fetcher, evictGroupIdOnNotFound: groupId });
}
