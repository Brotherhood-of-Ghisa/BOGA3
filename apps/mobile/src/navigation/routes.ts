import type { Href } from 'expo-router';

import type { HeatmapView } from '@/src/preferences/model';
import type { CalendarHeatmapMetric } from '@/src/data/muscle-analytics';
import { encodeGymRouteParam } from '@/src/utils/gym-scope-route';
import { exerciseScopeIds, normalizeProgressSelection, type ExerciseReadScope } from '@/src/utils/progress-selection';

export const SIGN_IN_ROUTE = '/sign-in';
export const YEAR_IN_REVIEW_ROUTE = '/year-in-review';
export const yearInReviewHref = (year?: number): Href =>
  (year !== undefined ? `${YEAR_IN_REVIEW_ROUTE}?year=${encodeURIComponent(String(year))}` : YEAR_IN_REVIEW_ROUTE) as Href;
export const EXERCISE_LINK_ROUTE = '/exercise-link';
export const PLANNER_ROUTE = '/planner';
// The Gyms screen, from the session view's gym sheet (`Manage gyms`) and More.
export const GYMS_ROUTE = '/gyms';
export const BODY_WEIGHT_ROUTE = '/body-weight';
export const INJURIES_ROUTE = '/injuries';
export const injuriesHref = (muscleGroupId?: string | null): Href =>
  (muscleGroupId ? `${INJURIES_ROUTE}?muscleGroupId=${encodeURIComponent(muscleGroupId)}` : INJURIES_ROUTE) as Href;
// Training notes: all of them (More), or one exercise's (the exercise page's ⋮).
export const NOTES_ROUTE = '/notes';
export const notesHref = (exerciseDefinitionId?: string | null): Href =>
  (exerciseDefinitionId ? `${NOTES_ROUTE}?exerciseId=${encodeURIComponent(exerciseDefinitionId)}` : NOTES_ROUTE) as Href;

export const plannerHref = (): Href => PLANNER_ROUTE as Href;

/** Settings' sub pages, one per Settings row; Bodyweight's is `BODY_WEIGHT_ROUTE`. */
export const SETTINGS_SUB_PAGES = {
  restTimer: '/settings-rest-timer',
  progress: '/settings-progress',
  recovery: '/settings-recovery',
  muscles: '/settings-muscles',
  muscleTargets: '/settings-muscle-targets',
  muscleList: '/settings-muscle-list',
  muscle: '/settings-muscle',
  combinedMuscles: '/settings-combined-muscles',
  combinedMuscle: '/settings-combined-muscle',
  effort: '/settings-effort',
  appearance: '/settings-appearance',
  notifications: '/settings-notifications',
  everythingElse: '/settings-everything-else',
  dataSync: '/settings-data-sync',
  reviewChanges: '/settings-review-changes',
  sprites: '/settings-sprites',
  spritesCharacter: '/settings-sprites-character',
  spritesColour: '/settings-sprites-colour',
  spritesShowcase: '/settings-sprites-showcase',
} as const;

/** One part's colours on Settings → Sprites → Character. */
export const spritesColourHref = (part: string): Href =>
  `${SETTINGS_SUB_PAGES.spritesColour}?part=${encodeURIComponent(part)}` as Href;

/** One muscle's page in Settings → Muscles: Off, On or a combined muscle ([[muscle.report-groups]]). */
export const settingsMuscleHref = (muscleId: string): Href =>
  `${SETTINGS_SUB_PAGES.muscle}?id=${encodeURIComponent(muscleId)}` as Href;

/**
 * The combined-muscle editor: an existing one by `key`, or a new one, its
 * family and first member chosen already when opened from a muscle's page.
 */
export const settingsCombinedMuscleHref = (
  target: { key: string } | { family?: string; memberId?: string } = {},
): Href => {
  const params = 'key' in target
    ? [`key=${encodeURIComponent(target.key)}`]
    : [
      target.family ? `family=${encodeURIComponent(target.family)}` : null,
      target.memberId ? `member=${encodeURIComponent(target.memberId)}` : null,
    ].filter(Boolean);
  return `${SETTINGS_SUB_PAGES.combinedMuscle}${params.length > 0 ? `?${params.join('&')}` : ''}` as Href;
};

/** The Link screen for one of my exercises (E0.3). */
export const exerciseLinkHref = (exerciseDefinitionId: string): Href =>
  `${EXERCISE_LINK_ROUTE}?exerciseDefinitionId=${encodeURIComponent(exerciseDefinitionId)}` as Href;

/** The exercise editor page: edit one of my exercises by id, or create one. `request` names the caller's in-memory request (prefill, save callbacks). */
export const EXERCISE_EDIT_ROUTE = '/exercise-edit';
export const exerciseEditHref = ({ exerciseDefinitionId, request }: { exerciseDefinitionId?: string | null; request?: string | null }): Href => {
  const params = [
    exerciseDefinitionId ? `exerciseDefinitionId=${encodeURIComponent(exerciseDefinitionId)}` : null,
    request ? `request=${encodeURIComponent(request)}` : null,
  ].filter(Boolean);
  return `${EXERCISE_EDIT_ROUTE}${params.length > 0 ? `?${params.join('&')}` : ''}` as Href;
};
/** Settings → Appearance → Custom: one part's picker (`background`, `ink`, `text`, `accent`, `record`, `viz`). */
export const THEME_CUSTOM_ROUTE = '/theme-custom';
export const themeCustomHref = (part: string): Href => `${THEME_CUSTOM_ROUTE}?part=${encodeURIComponent(part)}` as Href;

/** Effort history for one subject or a selection, pushed from Progress. */
export const PROGRESS_HISTORY_ROUTE = '/progress-history';

/** Session-by-session exercise history, carrying Progress's selected gym. */
export const exerciseHistoryHref = (exerciseDefinitionId: string | readonly string[], gymId?: string | null): Href => {
  const gym = encodeGymRouteParam(gymId);
  const scope = typeof exerciseDefinitionId === 'string' ? { exerciseDefinitionId } : { exerciseDefinitionIds: exerciseDefinitionId };
  return `/exercise-history?${exerciseScopeParam(scope)}${gym === undefined ? '' : `&gymId=${encodeURIComponent(gym)}`}` as Href;
};

const exerciseScopeParam = (scope: ExerciseReadScope): string => scope.exerciseDefinitionIds === undefined
  ? `exerciseDefinitionId=${encodeURIComponent(scope.exerciseDefinitionId)}`
  : `exerciseDefinitionIds=${encodeURIComponent(JSON.stringify(exerciseScopeIds(scope)))}`;

/** The selected exercise's descriptive RM chart, pushed from History. */
export const rmCurveHref = (exerciseDefinitionId: string): Href =>
  `/rm-curve?exerciseDefinitionId=${encodeURIComponent(exerciseDefinitionId)}` as Href;

/** `?metric=` on the history page: Progress's Sets / Volume choice, carried over. */
export const PROGRESS_HISTORY_METRIC_PARAMS: Record<CalendarHeatmapMetric, string> = {
  totalVolume: 'volume',
  workingSetCount: 'sets',
  estimatedRM1: '1rm',
  highestWeight: 'weight',
};

/** `?secondary=` on a muscle's history: Progress counted primary work only ([[muscle.secondary-filter]]). */
export const PROGRESS_HISTORY_PRIMARY_ONLY_PARAM = 'hidden';
export const encodeProgressHistorySecondary = (countSecondary: boolean): string =>
  countSecondary ? 'shown' : PROGRESS_HISTORY_PRIMARY_ONLY_PARAM;

type MuscleHistoryScope = (
  | { muscleGroupId: string; muscleGroupIds?: never }
  | { muscleGroupId?: never; muscleGroupIds: readonly string[] }
) & { countSecondary?: boolean; countSecondaryVolume?: boolean };

const muscleScopeParam = (scope: MuscleHistoryScope): string => {
  if (scope.muscleGroupIds === undefined) return `muscleGroupId=${encodeURIComponent(scope.muscleGroupId)}`;
  const ids = normalizeProgressSelection(scope.muscleGroupIds);
  if (!ids) throw new Error('Choose between 2 and 5 muscles.');
  return `muscleGroupIds=${encodeURIComponent(JSON.stringify(ids))}`;
};

/** The subject may carry a three-state gym and either of the muscle effort filters. */
export const progressHistoryHref = (
  subject: (MuscleHistoryScope | ExerciseReadScope) & { gymId?: string | null },
  metric?: CalendarHeatmapMetric,
  view?: HeatmapView
): Href => {
  const muscle = 'muscleGroupId' in subject || 'muscleGroupIds' in subject;
  const id = muscle ? muscleScopeParam(subject) : exerciseScopeParam(subject);
  const gym = encodeGymRouteParam(subject.gymId);
  const carried = metric ? `&metric=${PROGRESS_HISTORY_METRIC_PARAMS[metric]}` : '';
  const secondary = muscle && subject.countSecondary !== undefined
    ? `&secondary=${encodeProgressHistorySecondary(subject.countSecondary)}` : '';
  const volume = muscle && subject.countSecondaryVolume !== undefined
    ? `&secondaryVolume=${encodeProgressHistorySecondary(subject.countSecondaryVolume)}` : '';
  return `${PROGRESS_HISTORY_ROUTE}?${id}${carried}${gym === undefined ? '' : `&gymId=${encodeURIComponent(gym)}`}${secondary}${volume}${view ? `&view=${view}` : ''}` as Href;
};

/** The same subject's sets, bounded to the tapped local day or week. */
export const historyDetailHref = (
  subject: Parameters<typeof progressHistoryHref>[0],
  period: { day: string } | { week: string },
  metric: CalendarHeatmapMetric,
): Href => `${progressHistoryHref(subject, metric)}&${'day' in period
  ? `day=${encodeURIComponent(period.day)}` : `week=${encodeURIComponent(period.week)}`}` as Href;

/** One completed session's view. */
export const completedSessionHref = (sessionId: string): Href =>
  `/completed-session/${encodeURIComponent(sessionId)}` as Href;

/** A member's session as their group sees it. */
export const groupSessionHref = (memberUserId: string, sessionId: string, groupId: string): Href =>
  `/group-session/${memberUserId}/${sessionId}?groupId=${encodeURIComponent(groupId)}` as Href;

/** CoW links carry public identity and one opening metric, never a score/context. */
export const coWsHref = (groupId: string, cowId?: string, metric?: string): Href => {
  const query = [cowId ? `cowId=${encodeURIComponent(cowId)}` : null, metric ? `metric=${encodeURIComponent(metric)}` : null].filter(Boolean).join('&');
  return `/group/${encodeURIComponent(groupId)}/cows${query ? `?${query}` : ''}` as Href;
};
export const coWStandingsHref = (groupId: string, cowId: string, metric: string): Href =>
  `/group/${encodeURIComponent(groupId)}/cows/${encodeURIComponent(cowId)}?metric=${encodeURIComponent(metric)}` as Href;
export const coWScheduleHref = (groupId: string, cowId?: string): Href =>
  `/group/${encodeURIComponent(groupId)}/cows/schedule${cowId ? `?cowId=${encodeURIComponent(cowId)}` : ''}` as Href;
