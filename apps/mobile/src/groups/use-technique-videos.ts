import { getTechniqueVideoSettings, listTechniqueVideos } from './api';
import { groupCacheKeys } from './cache';
import type { TechniqueVideoTarget } from './technique-video-wire';
import { useGroupResource } from './use-group-resource';

export const useTechniqueVideoSettings = (groupId: string, userId: string | null) =>
  useGroupResource({
    userId,
    cacheKey: groupCacheKeys.techniqueSettings(groupId),
    fetcher: () => getTechniqueVideoSettings(groupId),
    evictGroupIdOnNotFound: groupId,
  });

export const useTechniqueVideoLibrary = (target: TechniqueVideoTarget, userId: string | null, active = true) =>
  useGroupResource({
    userId,
    cacheKey: groupCacheKeys.techniqueVideos(target.groupId, target.exerciseId, target.shared),
    fetcher: () => listTechniqueVideos(target),
    evictGroupIdOnNotFound: target.groupId,
    evictOnForbidden: true,
    active,
  });
