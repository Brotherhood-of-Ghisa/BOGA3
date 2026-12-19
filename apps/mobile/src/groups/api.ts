import { previewBuild } from '@/src/config/preview';
import { isWorkoutAudience, isWorkoutShareState, isWorkoutWatch, matchesWorkoutWatch, type WorkoutCheer, type WorkoutWatchScope } from './workout-watch-wire';
import { isGroupExerciseVotesWire, isGroupExerciseVoteWriteWire, type GroupExerciseVote } from './exercise-vote-wire';
import { isMeetLeaderboardWire, isMeetResultsWire, isMeetTrophiesWire } from './meet-results-wire';
import { isMeetWriteWire, isMeetDetailWire, isMeetListWire, isMeetChallengeWriteWire, isMeetChallengeRemoveWire, isMeetJoinWire, isMeetSelectionWire, type MeetWire, type MeetMetric } from './meet-wire';
import { isPredictionBoardWire, isPredictionHistoryWire, isPredictionRankingWire, isPredictionSettingWire, isPredictionThreadWire,
  type PredictionBoardWire, type PredictionHistoryWire, type PredictionRankingWire, type PredictionThreadWire } from './prediction-wire';
import { isCompetitionCachePayload } from './competition-cache-guards';
import { isGroupTechniqueLibrary, isTechniqueVideoReceipt, isTechniqueVideoSettings, isTechniqueVideoVoteResult,
  type TechniqueVideoSource, type TechniqueVideoTarget, type TechniqueVideoVote } from './technique-video-wire';
import { isCompetitionBoardWire } from './competition-wire-guards';
import { isCompetitionCertificationResultWire, isCompetitionCertifyResultWire, isCompetitionExerciseListWire,
  isCompetitionExerciseWriteWire, isCompetitionHistoryWire, isCompetitionRecordsHistoryWire, isCompetitionPodiumsWire, isCompetitionRevisionsWire,
  isCompetitionSessionDetailWire, isCompetitionSessionRecordsWire, isCompetitionPeriodTotalsWire, isCompetitionStreamWire, isCompetitionWeekSummaryWire,
  isGroupSharedExerciseDeleteWire, isGroupSharedExercisesListWire, isGroupSharedExerciseWriteWire, isGroupSharedLibraryWire } from './competition-reader-guards';
import type { CompetitionBoardWire, CompetitionCertifyResultWire, CompetitionCertificationResultWire,
  CompetitionExerciseListWire, CompetitionExerciseWriteWire, CompetitionHistoricalMetric, CompetitionHistoryWire, CompetitionRecordsHistoryWire,
  CompetitionPodiumsWire, CompetitionRevisionsWire, CompetitionSessionDetailWire, CompetitionSessionRecordsWire, CompetitionPeriodTotalsWire, CompetitionStreamWire, CompetitionWeekSummaryWire,
  GroupSharedExerciseDeleteWire, GroupSharedExercisesListWire, GroupSharedExerciseWriteWire, GroupSharedLibraryWire } from './competition-wire';
import type { CompetitionMetric } from './competition-contract';
import type { CoWMetric } from './cow-scoring';
import { isCoWCalendarWire, isCoWListWire, isCoWWriteWire, isCoWResultWire, isCoWSummaryWire,
  type CoWCalendarWire, type CoWListWire, type CoWWriteWire, type CoWResultWire, type CoWSummaryWire } from './cow-wire';

// The typed group RPC client (`docs/specs/tech/groups-contract.md`).
// It is the ONLY code that calls Supabase for groups. Every failure leaves this
// module as a `GroupApiError` with a contract code:
//
//   - a PostgREST error whose message starts with a known `<TOKEN>:` → that token;
//   - a transport failure (postgrest-js reports a failed fetch as `status: 0`,
//     or the call itself throws) → `NETWORK`;
//   - anything else (unknown error, unconfigured backend, malformed payload)
//     → `INTERNAL`.

import { getRequiredSupabaseMobileClient } from '@/src/auth/supabase';
import type { ExerciseCore } from '@/src/exercise-core';

import {
  GROUP_SERVER_ERROR_CODES,
  type GroupCreateResult,
  type GroupErrorCode,
  type GroupExercise,
  type GroupGetResult,
  type GroupInviteCodeResult,
  type GroupInvitePreviewResult,
  type GroupJoinResult,
  type GroupLeaveResult,
  type GroupListMineResult,
  type GroupMemberWriteResult,
  type GroupServerErrorCode,
  type GroupUpdateResult,
} from './types';

export class GroupApiError extends Error {
  readonly code: GroupErrorCode;

  constructor(code: GroupErrorCode, message: string, readonly invalidPayload = false) {
    super(message);
    this.name = 'GroupApiError';
    this.code = code;
  }
}

export const isGroupApiError = (value: unknown): value is GroupApiError => value instanceof GroupApiError;

const describeUnknownError = (error: unknown, fallback: string): string => {
  if (error instanceof Error && error.message.trim().length > 0) {
    return error.message;
  }
  if (typeof error === 'string' && error.trim().length > 0) {
    return error;
  }
  return fallback;
};

/** Normalizes anything caught around a group call into a `GroupApiError` (`INTERNAL` unless already mapped). */
export const toGroupApiError = (error: unknown): GroupApiError =>
  isGroupApiError(error)
    ? error
    : new GroupApiError('INTERNAL', describeUnknownError(error, 'Something went wrong with groups.'));

const SERVER_ERROR_CODES: ReadonlySet<string> = new Set(GROUP_SERVER_ERROR_CODES);
const TOKEN_PREFIX_PATTERN = /^([A-Z][A-Z_]*)(?::\s*(.*))?$/s;

/** Returns the contract token a server message starts with (`'<TOKEN>: …'`), or null. */
export const matchGroupErrorToken = (message: string): GroupServerErrorCode | null => {
  const match = TOKEN_PREFIX_PATTERN.exec(message.trim());
  if (!match || !SERVER_ERROR_CODES.has(match[1])) {
    return null;
  }
  return match[1] as GroupServerErrorCode;
};

type RpcErrorLike = { message?: string | null };

/** Maps a PostgREST `{ error, status }` pair to a `GroupApiError` (see module header). */
export const mapGroupRpcError = (error: RpcErrorLike, status: number | null | undefined): GroupApiError => {
  const message = (error.message ?? '').trim();
  const token = matchGroupErrorToken(message);
  if (token) {
    const detail = message.slice(token.length).replace(/^:\s*/, '').trim();
    return new GroupApiError(token, detail.length > 0 ? detail : token);
  }
  if (status === 0) {
    return new GroupApiError('NETWORK', message.length > 0 ? message : 'Network request failed.');
  }
  return new GroupApiError('INTERNAL', message.length > 0 ? message : 'Unexpected group service error.');
};

export type GroupRpcName =
  | 'group_list_mine'
  | 'group_get'
  | 'group_invite_preview'
  | 'group_create'
  | 'group_update'
  | 'group_invite_get'
  | 'group_invite_regenerate'
  | 'group_join'
  | 'group_leave'
  | 'group_remove_member'
  | 'group_set_role'
  | 'group_transfer_ownership'
  | 'group_competition_board'
  | 'group_competition_podiums'
  | 'group_competition_exercise_list'
  | 'group_exercise_votes_list' | 'group_exercise_vote_set'
  | 'group_shared_exercise_votes_list' | 'group_shared_exercise_vote_set'
  | 'group_shared_exercise_publish' | 'group_shared_library_list' | 'group_shared_exercise_adopt'
  | 'group_shared_technique_videos_list' | 'group_shared_technique_video_add'
  | 'group_shared_technique_video_vote_set' | 'group_shared_technique_video_remove'
  | 'group_technique_settings_get' | 'group_technique_settings_set' | 'group_technique_videos_list'
  | 'group_technique_video_add' | 'group_technique_video_vote_set' | 'group_technique_video_remove'
  | 'group_competition_exercise_create'
  | 'group_competition_exercise_update'
  | 'group_competition_exercise_archive'
  | 'group_competition_certify'
  | 'group_competition_certification_get'
  | 'group_competition_certification_end'
  | 'group_competition_revisions'
  | 'group_competition_history'
  | 'group_competition_records_history'
  | 'group_competition_stream_v6'
  | 'group_competition_session_detail_v2'
  | 'group_competition_session_records'
  | 'group_workout_watch_v2' | 'group_workout_watch_audience_v2' | 'group_workout_share_state'
  | 'group_competition_week_summary'
  | 'group_competition_period_totals'
  | 'group_shared_exercise_create'
  | 'group_shared_exercises_list'
  | 'group_shared_exercise_delete'
  | 'group_cow_calendar_get'
  | 'group_cow_calendar_set'
  | 'group_cow_create'
  | 'group_cow_update'
  | 'group_cow_cancel'
  | 'group_cow_get'
  | 'group_cow_list'
  | 'group_cow_results'
  | 'group_cow_summary'
  | 'group_cow_previous_summary'
  | 'group_competition_stream_v7' | 'group_meet_get' | 'group_meet_list' | 'group_meet_create' | 'group_meet_update'
  | 'group_meet_cancel' | 'group_meet_join' | 'group_meet_leave' | 'group_meet_challenge_add' | 'group_meet_challenge_update' | 'group_meet_challenge_remove'
  | 'group_meet_ballot_set' | 'group_meet_ballot_open' | 'group_meet_ballot_vote'
  | 'group_meet_results' | 'group_meet_refresh_results' | 'group_meet_leaderboard' | 'group_meet_trophies'
  | 'group_prediction_settings_get' | 'group_prediction_settings_set' | 'group_prediction_board_v2' | 'group_prediction_market_v2'
  | 'group_prediction_ranking' | 'group_prediction_history';

type RpcResponse = { data: unknown; error: RpcErrorLike | null; status?: number | null };

// Every group RPC requires the contract-4 header. Headers belong to the
// request, never mutable client-wide auth/config.
const callGroupRpc = async (name: GroupRpcName, args: Record<string, unknown>): Promise<unknown> => {
  if (previewBuild() && (name.startsWith('group_invite_') || name === 'group_join')) {
    throw new GroupApiError('FORBIDDEN', 'Invites are disabled in Boga3 Preview.');
  }
  let client: ReturnType<typeof getRequiredSupabaseMobileClient>;
  try {
    client = getRequiredSupabaseMobileClient();
  } catch (error) {
    throw new GroupApiError('INTERNAL', describeUnknownError(error, 'Groups are unavailable in this build.'));
  }

  let response: RpcResponse;
  try {
    const request = client.schema('app_public').rpc(name, args).setHeader('x-boga-group-contract','4')
      .setHeader('x-boga-group-set-metrics','1')
      .setHeader('x-boga-group-seconds','1')
      .setHeader('x-boga-group-added-load','1')
      .setHeader('x-boga-group-shared-places', '1');
    if (name === 'group_competition_session_detail_v2' || name === 'group_workout_watch_v2' ||
        name.startsWith('group_competition_stream_')) {
      request.setHeader('x-boga-group-incognito', '1').setHeader('x-boga-group-incognito-names', '1');
    }
    if (name.startsWith('group_competition_stream_')) request.setHeader('x-boga-shared-recording-mode', '1');
    if (name === 'group_workout_watch_v2') request.setHeader('x-boga-group-watch-recovery', '1');
    if (name === 'group_meet_get') request.setHeader('x-boga-group-meet-ballot', '1');
    if (name === 'group_meet_get' || name.startsWith('group_meet_ballot_')) request.setHeader('x-boga-group-meet-vote-limit', '1');
    response = (await request) as RpcResponse;
  } catch (error) {
    throw new GroupApiError('NETWORK', describeUnknownError(error, 'Network request failed.'));
  }

  if (response.error) {
    throw mapGroupRpcError(response.error, response.status);
  }
  return response.data;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

/**
 * Minimal top-level shape check: a payload missing its contract keys is a
 * server/client contract break and fails loud as `INTERNAL` rather than
 * reaching the cache or a screen half-formed.
 */
const expectShape = <T>(rpc: GroupRpcName, data: unknown, isValid: (record: Record<string, unknown>) => boolean): T => {
  if (!isRecord(data) || !isValid(data)) {
    throw new GroupApiError('INTERNAL', `${rpc} returned an unexpected payload.`,true);
  }
  return data as T;
};

const isString = (value: unknown): value is string => typeof value === 'string';

// ---- Reads --------------------------------------------------------------------

export const listMyGroups = async (): Promise<GroupListMineResult> =>
  expectShape('group_list_mine', await callGroupRpc('group_list_mine', {}), (r) => isCompetitionCachePayload('groups:v10:mine',r));

export const getGroup = async (groupId: string): Promise<GroupGetResult> =>
  expectShape('group_get', await callGroupRpc('group_get', { p_group_id: groupId }), (r) =>
    isCompetitionCachePayload(`group:v10:${groupId}`,r),
  );

export const previewGroupInvite = async (code: string): Promise<GroupInvitePreviewResult> =>
  expectShape('group_invite_preview', await callGroupRpc('group_invite_preview', { p_code: code }), (r) =>
    isString(r.group_id),
  );

// ---- Writes -------------------------------------------------------------------

export type GroupDetailsInput = {
  name: string;
  description: string | null;
};
export type GroupUpdateInput = GroupDetailsInput & { bodyweightCalculationsEnabled: boolean };

export const createGroup = async ({ name, description, timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone }:
  GroupDetailsInput & { timeZone?: string }): Promise<GroupCreateResult> =>
  expectShape(
    'group_create',
    await callGroupRpc('group_create', { p_name: name, p_description: description, p_time_zone: timeZone }),
    (r) => isString(r.group_id),
  );

export const updateGroup = async (groupId: string, {
  name, description, bodyweightCalculationsEnabled,
}: GroupUpdateInput): Promise<GroupUpdateResult> =>
  expectShape(
    'group_update',
    await callGroupRpc('group_update', { p_group_id: groupId, p_name: name, p_description: description,
      p_bodyweight_calculations_enabled: bodyweightCalculationsEnabled }),
    (r) => isRecord(r.group),
  );

export const getGroupInviteCode = async (groupId: string): Promise<GroupInviteCodeResult> =>
  expectShape('group_invite_get', await callGroupRpc('group_invite_get', { p_group_id: groupId }), (r) =>
    isString(r.code),
  );

export const regenerateGroupInviteCode = async (groupId: string): Promise<GroupInviteCodeResult> =>
  expectShape(
    'group_invite_regenerate',
    await callGroupRpc('group_invite_regenerate', { p_group_id: groupId }),
    (r) => isString(r.code),
  );

export const joinGroup = async (code: string): Promise<GroupJoinResult> =>
  expectShape('group_join', await callGroupRpc('group_join', { p_code: code }), (r) =>
    isString(r.group_id) && typeof r.joined === 'boolean',
  );

// Membership writes (contract): `group_leave` returns
// `{ group_id }`; the three member-management writes return the post-write
// `group_get` payload `{ group, members }`.

const isGroupGetPayload = (r: Record<string, unknown>): boolean => isRecord(r.group) && Array.isArray(r.members);

export const leaveGroup = async (groupId: string): Promise<GroupLeaveResult> =>
  expectShape('group_leave', await callGroupRpc('group_leave', { p_group_id: groupId }), (r) => isString(r.group_id));

export const removeGroupMember = async (groupId: string, userId: string): Promise<GroupMemberWriteResult> =>
  expectShape(
    'group_remove_member',
    await callGroupRpc('group_remove_member', { p_group_id: groupId, p_user_id: userId }),
    isGroupGetPayload,
  );

export const setGroupMemberRole = async (
  groupId: string,
  userId: string,
  role: 'admin' | 'member',
): Promise<GroupMemberWriteResult> =>
  expectShape(
    'group_set_role',
    await callGroupRpc('group_set_role', { p_group_id: groupId, p_user_id: userId, p_role: role }),
    isGroupGetPayload,
  );

export const transferGroupOwnership = async (groupId: string, userId: string): Promise<GroupMemberWriteResult> =>
  expectShape(
    'group_transfer_ownership',
    await callGroupRpc('group_transfer_ownership', { p_group_id: groupId, p_user_id: userId }),
    isGroupGetPayload,
  );

// ---- Group exercises (contract) -----------------------------------

/** The `ExerciseCore` of a group exercise, e.g. to prefill the shared exercise form. */
export const groupExerciseCore = (exercise: GroupExercise): ExerciseCore => ({
  name: exercise.name,
  loadInputMode: exercise.load_input_mode,
});

// ---- Errors -------------------------------------------------------------------

const isNotFoundMessage = (error: unknown, message: string): boolean =>
  isGroupApiError(error) && error.code === 'NOT_FOUND' && error.message.trim().toLowerCase() === message;

/**
 * `NOT_FOUND: group exercise not found` (the board's target is not in the
 * group) as opposed to `NOT_FOUND: group not found` (access lost,
 * order). Only the latter may evict the group.
 */
export const isGroupExerciseNotFound = (error: unknown): boolean => isNotFoundMessage(error, 'group exercise not found') || isNotFoundMessage(error, 'shared exercise not found');
export const isCoWNotFound = (error: unknown): boolean => isNotFoundMessage(error, 'cow not found');

/** `NOT_FOUND: group not found`: the caller is not (or no longer) a member. The only `NOT_FOUND` that evicts. */
export const isGroupNotFound = (error: unknown): boolean => isNotFoundMessage(error, 'group not found');

/** `NOT_FOUND: member not found`: the lifter is no longer a current member. */
export const isGroupMemberNotFound = (error: unknown): boolean => isNotFoundMessage(error, 'member not found');

const competitionRpc = async <T>(name: GroupRpcName, args: Record<string, unknown>, guard: (v: unknown) => v is T, matches?: (v: T) => boolean): Promise<T> => {
  const data = await callGroupRpc(name,args);
  if (!guard(data) || (matches !== undefined && !matches(data))) throw new GroupApiError('INTERNAL', `${name} returned an unexpected competition payload.`,true);
  return data;
};
export function updateWorkoutWatch(scope: WorkoutWatchScope, action: 'join' | 'refresh' | 'leave' | 'cheer',
  watchId: string | null = null, emoji: WorkoutCheer | null = null) {
  return competitionRpc('group_workout_watch_v2', {
    p_group_id: scope.groupId, p_member_user_id: scope.memberId, p_session_id: scope.sessionId,
    p_action: action, p_watch_id: watchId, p_emoji: emoji,
  }, isWorkoutWatch, value => matchesWorkoutWatch(value, scope, watchId));
}

export const getWorkoutAudience = (sessionId: string) =>
  competitionRpc('group_workout_watch_audience_v2', { p_session_id: sessionId }, isWorkoutAudience);

export const getWorkoutShareState = (sessionId: string) =>
  competitionRpc('group_workout_share_state', { p_session_id: sessionId }, isWorkoutShareState, state => state.session_id === sessionId);

export const listGroupExerciseVotes = (groupId: string, shared = false) =>
  competitionRpc(shared ? 'group_shared_exercise_votes_list' : 'group_exercise_votes_list', { p_group_id: groupId }, isGroupExerciseVotesWire, result => result.group_id === groupId);

export const setGroupExerciseVote = (groupId: string, exerciseId: string, vote: GroupExerciseVote | null, shared = false) =>
  competitionRpc(shared ? 'group_shared_exercise_vote_set' : 'group_exercise_vote_set', { p_group_id: groupId, p_exercise_id: exerciseId, p_vote: vote },
    isGroupExerciseVoteWriteWire, result => result.group_id === groupId && result.vote.exercise_id === exerciseId && result.vote.my_vote === vote);

export const getTechniqueVideoSettings = (groupId: string) =>
  competitionRpc('group_technique_settings_get', { p_group_id: groupId }, isTechniqueVideoSettings,
    result => result.group_id === groupId);

export const setTechniqueVideoSettings = (groupId: string, enabled: boolean) =>
  competitionRpc('group_technique_settings_set', { p_group_id: groupId, p_enabled: enabled },
    isTechniqueVideoSettings, result => result.group_id === groupId);

const techniqueVideoArgs = ({ groupId, exerciseId }: TechniqueVideoTarget) =>
  ({ p_group_id: groupId, p_exercise_id: exerciseId });

const matchesTechniqueTarget = (target: TechniqueVideoTarget, result: { group_id: string; exercise_id: string }) =>
  result.group_id === target.groupId && result.exercise_id === target.exerciseId;

export const listTechniqueVideos = (target: TechniqueVideoTarget) =>
  competitionRpc(target.shared ? 'group_shared_technique_videos_list' : 'group_technique_videos_list', techniqueVideoArgs(target), isGroupTechniqueLibrary,
    result => matchesTechniqueTarget(target, result));

export const addTechniqueVideo = (target: TechniqueVideoTarget, source: TechniqueVideoSource, title: string | null) =>
  competitionRpc(target.shared ? 'group_shared_technique_video_add' : 'group_technique_video_add', { ...techniqueVideoArgs(target), p_youtube_id: source.videoId,
    p_start_seconds: source.startSeconds, p_end_seconds: source.endSeconds ?? null, p_title: title },
    isTechniqueVideoReceipt, result => matchesTechniqueTarget(target, result));

export const voteOnTechniqueVideo = (target: TechniqueVideoTarget, clipId: string, vote: TechniqueVideoVote) =>
  competitionRpc(target.shared ? 'group_shared_technique_video_vote_set' : 'group_technique_video_vote_set', { ...techniqueVideoArgs(target), p_clip_id: clipId, p_vote: vote },
    isTechniqueVideoVoteResult, result => matchesTechniqueTarget(target, result) &&
      result.clip.id === clipId && result.clip.my_vote === vote);

export const removeTechniqueVideo = (target: TechniqueVideoTarget, clipId: string) =>
  competitionRpc(target.shared ? 'group_shared_technique_video_remove' : 'group_technique_video_remove', { ...techniqueVideoArgs(target), p_clip_id: clipId },
    isTechniqueVideoReceipt, result => matchesTechniqueTarget(target, result) && result.clip_id === clipId);

export const listCompetitionExercises = (groupId: string): Promise<CompetitionExerciseListWire> =>
  competitionRpc('group_competition_exercise_list',{ p_group_id: groupId },isCompetitionExerciseListWire);
export const getCompetitionBoard = ({ groupId, exerciseId, metric, certified = true, limit = 50, cursor = null }: {
  groupId: string; exerciseId: string; metric: CompetitionMetric; certified?: boolean; limit?: number; cursor?: string | null }): Promise<CompetitionBoardWire> =>
  competitionRpc('group_competition_board',{ p_group_id: groupId, p_group_exercise_id: exerciseId, p_metric: metric,
    p_certified: certified, p_limit: limit, p_cursor: cursor },isCompetitionBoardWire,b => b.group_exercise_id === exerciseId && b.metric === metric && b.certified === certified);
export const getCompetitionPodiums = (groupId: string, certified = true): Promise<CompetitionPodiumsWire> =>
  competitionRpc('group_competition_podiums',{ p_group_id: groupId, p_certified: certified },isCompetitionPodiumsWire,p => p.certified === certified);
export const getCompetitionRevisions = (groupId: string, exerciseId: string): Promise<CompetitionRevisionsWire> =>
  competitionRpc('group_competition_revisions',{ p_group_id: groupId, p_group_exercise_id: exerciseId },isCompetitionRevisionsWire,p => p.exercise.group_exercise_id === exerciseId);
export const getCompetitionHistory = ({ groupId, exerciseId, metric, certified, revision = null, before = null, limit = 50 }: {
  groupId: string; exerciseId: string; metric: CompetitionHistoricalMetric; certified: boolean; revision?: number | null; before?: string | null; limit?: number }): Promise<CompetitionHistoryWire> =>
  competitionRpc('group_competition_history',{ p_group_id: groupId, p_group_exercise_id: exerciseId, p_metric: metric,
    p_certified: certified, p_revision: revision, p_before: before, p_limit: limit },isCompetitionHistoryWire,p => p.exercise.group_exercise_id === exerciseId && p.metric === metric &&
      p.certified === certified && p.revision.rules_revision === (revision ?? p.exercise.rules.rules_revision));
/** A board's records log (All: new bests; Certified: new #1s) across every rules revision, newest first. */
export const getCompetitionRecordsHistory = ({ groupId, exerciseId, metric, certified, before = null, limit = 50 }: {
  groupId: string; exerciseId: string; metric: CompetitionMetric; certified: boolean; before?: string | null; limit?: number }): Promise<CompetitionRecordsHistoryWire> =>
  competitionRpc('group_competition_records_history',{ p_group_id: groupId, p_group_exercise_id: exerciseId, p_metric: metric,
    p_certified: certified, p_before: before, p_limit: limit },isCompetitionRecordsHistoryWire,
    p => p.exercise.group_exercise_id === exerciseId && p.metric === metric && p.certified === certified);
export const getCompetitionStream = (groupId: string | null = null, before: string | null = null, limit = 20): Promise<CompetitionStreamWire> =>
  competitionRpc('group_competition_stream_v7',{ p_group_id: groupId, p_before: before, p_limit: limit },isCompetitionStreamWire,
    p => groupId === null || p.items.every(item => item.kind === 'session' ? item.groups.every(g => g.group_id === groupId) :
      item.kind === 'competition' ? item.event.group.group_id === groupId :
      item.kind === 'cow' ? item.definition.group_id === groupId :
      item.kind === 'meet' ? true :
      item.kind === 'shared_exercise' ? item.group_id === groupId : item.group.group_id === groupId));
export const getCompetitionSession = (groupId: string, memberId: string, sessionId: string): Promise<CompetitionSessionDetailWire> =>
  competitionRpc('group_competition_session_detail_v2',{ p_group_id: groupId, p_member_user_id: memberId, p_session_id: sessionId },isCompetitionSessionDetailWire,p => p.group_id === groupId && p.session.member.user_id === memberId && p.session.session_id === sessionId);
export const getCompetitionSessionRecords = (groupId: string, memberId: string, sessionId: string): Promise<CompetitionSessionRecordsWire> =>
  competitionRpc('group_competition_session_records',{ p_group_id: groupId, p_member_user_id: memberId, p_session_id: sessionId },isCompetitionSessionRecordsWire,p => p.group_id === groupId && p.member_user_id === memberId && p.session_id === sessionId);
export const getCompetitionWeek = (groupId: string, start: number, end: number): Promise<CompetitionWeekSummaryWire> =>
  competitionRpc('group_competition_week_summary',{ p_group_id: groupId, p_window_start_ms: start, p_window_end_ms: end },isCompetitionWeekSummaryWire,p => p.group_id === groupId);
/** One window, as the client's local calendar draws it: `[start_ms, end_ms)`. */
export type CompetitionPeriodWindow = { start_ms: number; end_ms: number };
/** The windows' totals, answered for exactly the windows asked, in order. */
export const getCompetitionPeriodTotals = (groupId: string, windows: CompetitionPeriodWindow[]): Promise<CompetitionPeriodTotalsWire> =>
  competitionRpc('group_competition_period_totals',{ p_group_id: groupId, p_windows: windows },isCompetitionPeriodTotalsWire,
    p => p.group_id === groupId && p.periods.length === windows.length &&
      p.periods.every((entry,index) => entry.start_ms === windows[index]?.start_ms && entry.end_ms === windows[index]?.end_ms));
export const certifyCompetition = ({ groupId, exerciseId, memberId, setId, metric, revision, token }: {
  groupId: string; exerciseId: string; memberId: string; setId: string; metric: CompetitionMetric; revision: number; token: string }): Promise<CompetitionCertifyResultWire> =>
  competitionRpc('group_competition_certify',{ p_group_id: groupId, p_group_exercise_id: exerciseId, p_member_user_id: memberId,
    p_set_id: setId, p_metric: metric, p_expected_revision: revision, p_write_token: token },isCompetitionCertifyResultWire,p => p.certification.metric === metric);
export const getCompetitionCertification = (groupId: string, certificateId: string, metric: CompetitionMetric): Promise<CompetitionCertificationResultWire> =>
  competitionRpc('group_competition_certification_get',{ p_group_id: groupId, p_certification_id: certificateId, p_metric: metric },isCompetitionCertificationResultWire,p => p.certification.metric === metric && p.certification.certification_id === certificateId);
export const endCompetitionCertification = (groupId: string, certificateId: string, metric: CompetitionMetric,
  action: 'withdraw' | 'cancel'): Promise<CompetitionCertificationResultWire> =>
  competitionRpc('group_competition_certification_end',{ p_group_id: groupId, p_certification_id: certificateId, p_metric: metric,
    p_action: action },isCompetitionCertificationResultWire,p => p.certification.metric === metric && p.certification.certification_id === certificateId);
export const createCompetitionExercise = ({ groupId, name, mode, contribution = 0, metric = 'e1rm', sourceId = null }: {
  groupId: string; name: string; mode: 'total_load' | 'per_side_load'; contribution?: number; metric?: CompetitionMetric; sourceId?: string | null }): Promise<CompetitionExerciseWriteWire> =>
  competitionRpc('group_competition_exercise_create',{ p_group_id: groupId, p_name: name, p_load_input_mode: mode,
    p_bodyweight_contribution: contribution, p_default_metric: metric, p_source_exercise_id: sourceId },isCompetitionExerciseWriteWire,p => p.exercise.rules.load_input_mode === mode &&
      p.exercise.rules.bodyweight_contribution === contribution && p.exercise.rules.default_metric === metric);
export const updateCompetitionExercise = ({ groupId, exerciseId, revision, name, mode, contribution, metric }: {
  groupId: string; exerciseId: string; revision: number; name: string; mode: 'total_load' | 'per_side_load'; contribution: number; metric: CompetitionMetric }): Promise<CompetitionExerciseWriteWire> =>
  competitionRpc('group_competition_exercise_update',{ p_group_id: groupId, p_exercise_id: exerciseId, p_expected_revision: revision,
    p_name: name, p_load_input_mode: mode, p_bodyweight_contribution: contribution, p_default_metric: metric },isCompetitionExerciseWriteWire,p => p.exercise.group_exercise_id === exerciseId &&
      p.exercise.rules.load_input_mode === mode && p.exercise.rules.bodyweight_contribution === contribution && p.exercise.rules.default_metric === metric);
export const archiveCompetitionExercise = (groupId: string, exerciseId: string, archived: boolean): Promise<CompetitionExerciseWriteWire> =>
  competitionRpc('group_competition_exercise_archive',{ p_group_id: groupId, p_exercise_id: exerciseId, p_archived: archived },isCompetitionExerciseWriteWire,p => p.exercise.group_exercise_id === exerciseId && (p.exercise.archived_at_ms !== null) === archived);

export const createGroupSharedExercise = ({
  groupId,
  name,
  mode,
  contribution = 0,
  mappings = [],
  groupExerciseId = null,
}: {
  groupId: string;
  name: string;
  mode: 'total_load' | 'per_side_load';
  contribution?: number;
  mappings?: { muscle_group_id: string; weight: number; role?: 'primary' | 'secondary' | 'stabilizer' | null }[];
  groupExerciseId?: string | null;
}): Promise<GroupSharedExerciseWriteWire> =>
  competitionRpc(
    'group_shared_exercise_create',
    {
      p_group_id: groupId,
      p_name: name,
      p_load_input_mode: mode,
      p_bodyweight_contribution: contribution,
      p_mappings: mappings,
      p_group_exercise_id: groupExerciseId,
    },
    isGroupSharedExerciseWriteWire,
    (p) => p.group_id === groupId && p.shared_exercise.exercise.name === name.trim(),
  );

export const publishGroupSharedExercise = ({ groupId, name, mode, contribution, mappings, recordingMode }:
  Omit<Parameters<typeof createGroupSharedExercise>[0], 'groupExerciseId'> & { recordingMode: 'reps' | 'hold' }) =>
  competitionRpc('group_shared_exercise_publish', {
    p_group_id: groupId, p_name: name, p_load_input_mode: mode, p_bodyweight_contribution: contribution ?? 0,
    p_mappings: mappings ?? [], p_recording_mode: recordingMode,
  }, isGroupSharedExerciseWriteWire, result => result.group_id === groupId);

export const listGroupSharedLibrary = (groupId: string): Promise<GroupSharedLibraryWire> =>
  competitionRpc('group_shared_library_list', { p_group_id: groupId }, isGroupSharedLibraryWire, p => p.group_id === groupId);

export const adoptGroupSharedExercise = (groupId: string, exerciseId: string, name?: string) =>
  competitionRpc('group_shared_exercise_adopt', { p_group_id: groupId, p_shared_exercise_id: exerciseId, p_name: name ?? null },
    isCompetitionExerciseWriteWire);

export const listGroupSharedExercises = (groupId: string): Promise<GroupSharedExercisesListWire> =>
  competitionRpc(
    'group_shared_exercises_list',
    { p_group_id: groupId },
    isGroupSharedExercisesListWire,
    (p) => p.group_id === groupId,
  );

export const deleteGroupSharedExercise = (
  groupId: string,
  sharedExerciseId: string,
): Promise<GroupSharedExerciseDeleteWire> =>
  competitionRpc(
    'group_shared_exercise_delete',
    { p_group_id: groupId, p_shared_exercise_id: sharedExerciseId },
    isGroupSharedExerciseDeleteWire,
    (p) => p.group_id === groupId && p.shared_exercise_id === sharedExerciseId && p.deleted === true,
  );

export const getCoWCalendar = (groupId: string): Promise<CoWCalendarWire> =>
  competitionRpc('group_cow_calendar_get', { p_group_id: groupId }, isCoWCalendarWire);

export const setCoWCalendar = (groupId: string, revision: number, timeZone: string): Promise<CoWCalendarWire> =>
  competitionRpc('group_cow_calendar_set', {
    p_group_id: groupId, p_expected_revision: revision, p_time_zone: timeZone,
  }, isCoWCalendarWire);

export type CoWCreateInput = { cowId: string; groupExerciseId: string; metrics: CoWMetric[];
  calendarRevision: number; weekStart: string };
export type CoWUpdateInput = { revision: number; groupExerciseId: string; metrics: CoWMetric[] };

export const createCoW = (groupId: string, input: CoWCreateInput): Promise<CoWWriteWire> =>
  competitionRpc('group_cow_create', { p_group_id: groupId,
    p_cow_id: input.cowId, p_group_exercise_id: input.groupExerciseId, p_metrics: input.metrics,
    p_calendar_revision: input.calendarRevision, p_week_start: input.weekStart }, isCoWWriteWire,
  p => p.cow.group_id === groupId && p.cow.cow_id === input.cowId);

export const updateCoW = (groupId: string, cowId: string, input: CoWUpdateInput): Promise<CoWWriteWire> =>
  competitionRpc('group_cow_update', { p_group_id: groupId, p_cow_id: cowId,
    p_expected_revision: input.revision, p_group_exercise_id: input.groupExerciseId, p_metrics: input.metrics }, isCoWWriteWire,
  p => p.cow.group_id === groupId && p.cow.cow_id === cowId);

export const cancelCoW = (groupId: string, cowId: string, revision: number): Promise<CoWWriteWire> =>
  competitionRpc('group_cow_cancel', {
    p_group_id: groupId, p_cow_id: cowId, p_expected_revision: revision,
  }, isCoWWriteWire, p => p.cow.group_id === groupId && p.cow.cow_id === cowId);

export const getCoW = (groupId: string, cowId: string): Promise<CoWWriteWire> =>
  competitionRpc('group_cow_get', { p_group_id: groupId, p_cow_id: cowId }, isCoWWriteWire,
    p => p.cow.group_id === groupId && p.cow.cow_id === cowId);

export const listCoWs = (groupId: string, before: string | null = null, limit = 20): Promise<CoWListWire> =>
  competitionRpc('group_cow_list', {
    p_group_id: groupId, p_before: before, p_limit: limit,
  }, isCoWListWire, p => p.cows.every(cow => cow.group_id === groupId));

export const getCoWResults = (groupId: string, cowId: string, metric: CoWMetric,
  before: string | null = null, limit = 20): Promise<CoWResultWire> =>
  competitionRpc('group_cow_results', { p_group_id: groupId, p_cow_id: cowId, p_metric: metric, p_before: before, p_limit: limit },
    isCoWResultWire, p => p.cow.group_id === groupId && p.cow.cow_id === cowId &&
      p.rankings.length === 1 && p.rankings[0].metric === metric);

export const getCoWSummary = (groupId: string): Promise<CoWSummaryWire> =>
  competitionRpc('group_cow_summary', { p_group_id: groupId }, isCoWSummaryWire, p => p.group_id === groupId && p.selection !== 'previous');

export const getPreviousCoWSummary = (groupId: string): Promise<CoWSummaryWire> =>
  competitionRpc('group_cow_previous_summary', { p_group_id: groupId }, isCoWSummaryWire,
    p => p.group_id === groupId && (p.selection === 'previous' || p.selection === 'none'));

// Meet writes retain their caller-held identity/version across uncertain delivery.
export type MeetFields = Pick<MeetWire, 'title' | 'starts_at_ms' | 'ends_at_ms' | 'venue_name' | 'address' | 'latitude' | 'longitude' | 'entry_note'>;
const meetFieldsArgs = (fields: MeetFields) => Object.fromEntries(Object.entries(fields).map(([key, value]) => [`p_${key}`, value]));
export const getMeet = (groupId: string, meetId: string) => competitionRpc('group_meet_get',
  { p_group_id: groupId, p_meet_id: meetId }, isMeetDetailWire, p => p.meet.group_id === groupId && p.meet.meet_id === meetId);
export type MeetSelectionSettings = { candidateIds: string[]; winnerCount: number; cutoffAtMs: number | null; votesPerMember?: number | null };
export const setMeetSelection = (groupId: string, meetId: string, version: number, settings: MeetSelectionSettings) =>
  competitionRpc('group_meet_ballot_set', { p_group_id: groupId, p_meet_id: meetId, p_expected_version: version,
    p_candidate_ids: settings.candidateIds, p_winner_count: settings.winnerCount, p_cutoff_at_ms: settings.cutoffAtMs,
    ...(settings.votesPerMember === undefined ? {} : { p_votes_per_member: settings.votesPerMember ?? 0 }) }, isMeetSelectionWire);
export const openMeetBallot = (groupId: string, meetId: string, version: number) =>
  competitionRpc('group_meet_ballot_open', { p_group_id: groupId, p_meet_id: meetId, p_expected_version: version }, isMeetSelectionWire);
export const submitMeetBallot = (groupId: string, meetId: string, roundId: string, ranking: string[]) =>
  competitionRpc('group_meet_ballot_vote', { p_group_id: groupId, p_meet_id: meetId, p_round_id: roundId, p_ranking: ranking }, isMeetSelectionWire);
export const listMeets = (groupId: string, before: string | null = null) => competitionRpc('group_meet_list',
  { p_group_id: groupId, p_before: before, p_limit: 20 }, isMeetListWire,
  p => [...p.upcoming, ...p.past].every(m => m.group_id === groupId));
export const createMeet = (groupId: string, meetId: string, fields: MeetFields) => competitionRpc('group_meet_create',
  { p_group_id: groupId, p_meet_id: meetId, ...meetFieldsArgs(fields) }, isMeetWriteWire,
  p => p.meet.group_id === groupId && p.meet.meet_id === meetId);
export const updateMeet = (groupId: string, meetId: string, version: number, fields: MeetFields) => competitionRpc('group_meet_update',
  { p_group_id: groupId, p_meet_id: meetId, p_expected_version: version, ...meetFieldsArgs(fields) }, isMeetWriteWire,
  p => p.meet.group_id === groupId && p.meet.meet_id === meetId);
export const cancelMeet = (groupId: string, meetId: string, version: number) => competitionRpc('group_meet_cancel',
  { p_group_id: groupId, p_meet_id: meetId, p_expected_version: version }, isMeetWriteWire,
  p => p.meet.group_id === groupId && p.meet.meet_id === meetId);
export const setMeetJoined = (groupId: string, meetId: string, joined: boolean) => competitionRpc(joined ? 'group_meet_join' : 'group_meet_leave',
  { p_group_id: groupId, p_meet_id: meetId }, isMeetJoinWire, p => p.meet_id === meetId && p.joined === joined);
export const saveMeetChallenge = (input: { groupId: string; meetId: string; challengeId: string; exerciseId: string; metric: MeetMetric; version: number | null }) =>
  competitionRpc(input.version === null ? 'group_meet_challenge_add' : 'group_meet_challenge_update',
    { p_group_id: input.groupId, p_meet_id: input.meetId, p_challenge_id: input.challengeId,
      p_group_exercise_id: input.exerciseId, p_metric: input.metric, ...(input.version === null ? {} : { p_expected_version: input.version }) },
    isMeetChallengeWriteWire, p => p.challenge.meet_id === input.meetId && p.challenge.challenge_id === input.challengeId);
export const removeMeetChallenge = (groupId: string, meetId: string, challengeId: string, version: number) => competitionRpc('group_meet_challenge_remove',
  { p_group_id: groupId, p_meet_id: meetId, p_challenge_id: challengeId, p_expected_version: version }, isMeetChallengeRemoveWire, p => p.challenge_id === challengeId);
export const getMeetResults = (groupId: string, meetId: string) => competitionRpc('group_meet_results',
  { p_group_id: groupId, p_meet_id: meetId }, isMeetResultsWire, p => p.meet.group_id === groupId && p.meet.meet_id === meetId);
export const refreshMeetResults = (groupId: string, meetId: string) => competitionRpc('group_meet_refresh_results',
  { p_group_id: groupId, p_meet_id: meetId }, isMeetResultsWire, p => p.meet.group_id === groupId && p.meet.meet_id === meetId);
export const getMeetLeaderboard = (groupId: string) => competitionRpc('group_meet_leaderboard', { p_group_id: groupId }, isMeetLeaderboardWire);
export const listMeetTrophies = (groupId: string, memberUserId: string, before: string | null = null) => competitionRpc('group_meet_trophies',
  { p_group_id: groupId, p_member_user_id: memberUserId, p_before: before, p_limit: 20 }, isMeetTrophiesWire);
export const isMeetNotFound = (error: unknown) => isNotFoundMessage(error, 'meet not found');

// Group predictions: members read only (`docs/specs/tech/group-predictions-contract.md`). The readers answer
// `NOT_FOUND: group not found` both for a lost membership and for the setting being off, so callers must not
// evict the group on it (`useGroupResource` without `evictGroupIdOnNotFound`). The board and the market thread
// are the `_v2` readers (v1's payload plus offers, bets and the figure so far); v1 stays on the server for shipped apps.
export const getPredictionSetting = (groupId: string) => competitionRpc('group_prediction_settings_get',
  { p_group_id: groupId }, isPredictionSettingWire, p => p.group_id === groupId);
export const setPredictionSetting = (groupId: string, enabled: boolean) => competitionRpc('group_prediction_settings_set',
  { p_group_id: groupId, p_enabled: enabled }, isPredictionSettingWire, p => p.group_id === groupId && p.enabled === enabled);
export const getPredictionBoard = (groupId: string): Promise<PredictionBoardWire> => competitionRpc('group_prediction_board_v2',
  { p_group_id: groupId }, isPredictionBoardWire, p => p.group_id === groupId &&
    [...(p.this_week?.markets ?? []).map(m => m.market), ...(p.next_week?.markets ?? []).map(m => m.market)].every(m => m.group_id === groupId));
export const getPredictionThread = (groupId: string, marketId: string): Promise<PredictionThreadWire> => competitionRpc('group_prediction_market_v2',
  { p_group_id: groupId, p_market_id: marketId }, isPredictionThreadWire, p => p.group_id === groupId && p.market.group_id === groupId && p.market.market_id === marketId);
export const getPredictionRanking = (groupId: string): Promise<PredictionRankingWire> => competitionRpc('group_prediction_ranking',
  { p_group_id: groupId }, isPredictionRankingWire, p => p.group_id === groupId);
export const listPredictionHistory = (groupId: string, before: string | null = null, limit = 4): Promise<PredictionHistoryWire> => competitionRpc('group_prediction_history',
  { p_group_id: groupId, p_before: before, p_limit: limit }, isPredictionHistoryWire,
  p => p.group_id === groupId && p.weeks.every(w => w.markets.every(m => m.market.group_id === groupId)));
/** `NOT_FOUND: market not found`: a market of this group that does not exist (not a lost group). */
export const isPredictionMarketNotFound = (error: unknown) => isNotFoundMessage(error, 'market not found');
