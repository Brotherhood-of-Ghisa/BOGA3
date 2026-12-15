import { isGroupExerciseVotesWire } from './exercise-vote-wire';
import { isGroupTechniqueLibrary, isTechniqueVideoSettings } from './technique-video-wire';
import { isMeetDetailWire, isMeetListWire } from './meet-wire';
import { isMeetLeaderboardWire } from './meet-results-wire';
import { isPredictionBoardWire, isPredictionRankingWire, isPredictionSettingWire, isPredictionThreadWire } from './prediction-wire';
import { isObservedCompetitionPolicy } from './competition-cache-policy';
import { coWSummaryCacheKey, isCoWSummaryWire } from './cow-wire';
import { isCompetitionExerciseListWire, isCompetitionPodiumsWire, isCompetitionSessionDetailWire,
  isCompetitionPeriodTotalsWire, isCompetitionStreamWire, isCompetitionWeekSummaryWire, isGroupSharedExercisesListWire, isGroupSharedLibraryWire } from './competition-reader-guards';

const record = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);
const exact = (v: unknown, keys: string[]): v is Record<string, unknown> => record(v) &&
  Object.keys(v).length === keys.length && keys.every(key => Object.hasOwn(v,key));
const id = (v: unknown) => typeof v === 'string' && v.trim().length > 0;
const role = (v: unknown) => v === 'owner' || v === 'admin' || v === 'member';
const member = (v: unknown) => exact(v,['user_id','username','role']) && id(v.user_id) &&
  (v.username === null || typeof v.username === 'string') && role(v.role);
const summary = (v: unknown) => exact(v,['group_id','name','description','member_count','my_role','bodyweight_calculations_enabled']) &&
  id(v.group_id) && typeof v.name === 'string' && (v.description === null || typeof v.description === 'string') &&
  typeof v.member_count === 'number' && Number.isSafeInteger(v.member_count) && v.member_count >= 0 && role(v.my_role) &&
  typeof v.bodyweight_calculations_enabled === 'boolean';

const workoutMembershipPeriod = (v: unknown) => exact(v, ['group_id', 'joined_at_ms', 'ended_at_ms']) &&
  id(v.group_id) && Number.isSafeInteger(v.joined_at_ms) &&
  (v.ended_at_ms === null || Number.isSafeInteger(v.ended_at_ms));

function isMine(value: unknown): boolean {
  if (exact(value, ['groups'])) return Array.isArray(value.groups) && value.groups.every(summary);
  return exact(value, ['groups', 'workout_memberships']) && Array.isArray(value.groups) && value.groups.every(summary) &&
    Array.isArray(value.workout_memberships) && value.workout_memberships.every(workoutMembershipPeriod);
}

/** Disk data crosses the same closed public boundary as an RPC response. */
export function isCompetitionCachePayload(key: string, value: unknown): boolean {
  const [kind,version,...scope] = key.split(':');
  if (version !== 'v10') return false;
  if (kind === 'groups') return scope.join(':') === 'mine' && isMine(value);
  const groupId = scope[0];
  if (!groupId) return false;
  if (kind === 'cow-summary' || kind === 'cow-previous-summary') {
    const previous = kind === 'cow-previous-summary';
    return isCoWSummaryWire(value) && value.group_id === groupId &&
      (value.selection === 'none' || (previous ? value.selection === 'previous' : value.selection !== 'previous')) &&
      key === coWSummaryCacheKey(value, previous);
  }
  if (Object.hasOwn(SCOPED_PAYLOADS, kind)) return SCOPED_PAYLOADS[kind](kind, scope, value);
  if (kind === 'group-policy') return isObservedCompetitionPolicy(value);
  if (kind === 'group') return exact(value,['group','members']) && summary(value.group) && record(value.group) &&
    value.group.group_id === groupId && Array.isArray(value.members) && value.members.every(member);
  if (kind === 'group-exercises') return isCompetitionExerciseListWire(value);
  if (kind === 'boards') return scope[1] === 'all' && scope[2] === 'places-v1' && scope.length === 3 && isCompetitionPodiumsWire(value) && !value.certified;
  if (kind === 'week') return exact(value,['windowStartMs','summary']) &&
    Number.isSafeInteger(value.windowStartMs) && isCompetitionWeekSummaryWire(value.summary) && value.summary.group_id === groupId;
  if (kind === 'glance') return scope[1] === 'week' && /^(0|-[1-9][0-9]*)$/.test(scope[2] ?? '') &&
    scope.length === 3 && isCompetitionPeriodTotalsWire(value) && value.group_id === groupId;
  if (kind === 'session') return scope[1] === 'incognito-v1' && isCompetitionSessionDetailWire(value) && value.group_id === groupId &&
    value.session.member.user_id === scope[2] && value.session.session_id === scope.slice(3).join(':');
  if (kind === 'stream') return streamCachePayload(scope, value, groupId);
  return false;
}

/** Validate both the payload and its key scope for these resources. */
const SCOPED_PAYLOADS: Record<string, (kind: string, scope: string[], value: unknown) => boolean> = {
  meets: meetCachePayload, meet: meetCachePayload, 'meet-leaderboard': meetCachePayload,
  'shared-library': (_kind, scope, value) => isGroupSharedLibraryWire(value) && value.group_id === scope[0],
  'shared-exercises': (_kind, scope, value) => isGroupSharedExercisesListWire(value) && value.group_id === scope[0],
  'exercise-votes': (_kind, scope, value) => (scope.length === 1 || (scope.length === 2 && scope[1] === 'shared')) && isGroupExerciseVotesWire(value) && value.group_id === scope[0],
  'technique-settings': (_kind, scope, value) => scope.length === 2 && scope[1] === 'v1' &&
    isTechniqueVideoSettings(value) && value.group_id === scope[0],
  'technique-videos': (_kind, scope, value) => scope.length === 3 && (scope[2] === 'v1' || scope[2] === 'shared-v1') &&
    isGroupTechniqueLibrary(value) && value.group_id === scope[0] && value.exercise_id === scope[1],
  'prediction-setting': predictionCachePayload, 'prediction-board': predictionCachePayload,
  'prediction-ranking': predictionCachePayload, 'prediction-thread': predictionCachePayload,
};

function predictionCachePayload(kind: string, scope: string[], value: unknown): boolean {
  const groupId = scope[0];
  if (kind === 'prediction-thread') return scope.length === 3 && scope[2] === 'v2' && isPredictionThreadWire(value) && value.group_id === groupId && value.market.market_id === scope[1];
  if (kind === 'prediction-board') return scope.length === 2 && scope[1] === 'v2' && isPredictionBoardWire(value) && value.group_id === groupId;
  if (scope.length !== 2 || scope[1] !== 'v1') return false;
  if (kind === 'prediction-setting') return isPredictionSettingWire(value) && value.group_id === groupId;
  return kind === 'prediction-ranking' && isPredictionRankingWire(value) && value.group_id === groupId;
}

function meetCachePayload(kind: string, scope: string[], value: unknown): boolean {
  if (kind === 'meet-leaderboard') return scope.length === 2 && scope[1] === 'v1' && isMeetLeaderboardWire(value);
  if (kind === 'meets') return scope.length === 2 && scope[1] === 'v1' && isMeetListWire(value) && [...value.upcoming, ...value.past].every(m => m.group_id === scope[0]);
  return scope.length === 3 && scope[2] === 'v1' && isMeetDetailWire(value) && value.meet.group_id === scope[0] && value.meet.meet_id === scope[1];
}

function streamCachePayload(scope: string[], value: unknown, groupId: string): boolean {
  return scope.length === 2 && scope[1] === 'incognito-v1' && isCompetitionStreamWire(value) && value.items.every(item => item.kind === 'session'
    ? item.groups.every(group => group.group_id === groupId)
    : item.kind === 'cow' ? item.definition.group_id === groupId
    : item.kind === 'meet' ? true
    : item.kind === 'shared_exercise' ? item.group_id === groupId
    : (item.kind === 'competition' ? item.event.group.group_id : item.group.group_id) === groupId);
}
