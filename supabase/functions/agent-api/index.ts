import { forward, receive, routing, type Broker, type Receiver, type Grant, type Permissions } from './coach-route.ts';
import { authTrace, claimFailure, claimObservations, privateTag, type Trace } from './auth-diagnostics.ts';
import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2.98.0';

import {
  ACTIVE_SESSION_MAX_MS, ACTIVITY_COLUMNS, ActivityQueryError, activityCursorFrom, buildCardioSummary, cardioReadStart,
  overlapReadWindows,
  parseActivityRange, projectActivity, type ActivityRow, type OverlapSessionRow,
} from './activities.ts';
import { createRecordBook } from '../../../apps/mobile/src/exercise-calculations/records.ts';
import { isRestTimerSec } from '../../../apps/mobile/src/exercise-core/rest-timer.ts';
import {
  parseStoredCombinedMuscles, resolveCombinedMuscleSetup,
} from '../../../apps/mobile/src/data/combined-muscles.ts';
import {
  AUTH_RETRY_AFTER_SECONDS, authUpstreamFetch, isTokenRejection,
} from './auth-upstream.ts';
import {
  ExerciseEditError, normalizeExerciseCreate, normalizeExerciseRevision, normalizeExerciseUpdate,
} from './exercise-edit.ts';
import {
  normalizePlanMutation, normalizeProgrammeMutation, normalizeSetInput, PlanEditError,
  type PlanMutation, type ProgrammeMutation,
} from './plan-edit.ts';
import {
  GymBucketError, gymBucketFromCursor, gymBucketFromParam, rankGymBuckets,
  type GymBucketRank,
} from './gym-buckets.ts';
import {
  checkOverrideIds, MuscleTargetsError, normalizeMuscleTargetsWrite, reportedMuscleIds,
} from './muscle-targets.ts';
import {
  DEFAULT_INJURY_LIMIT, INJURY_COLUMNS, InjuryInputError, MAX_INJURY_LIMIT,
  injuryCursorFrom, injuryCursorOf, injuryKeysetFilter, injuryMuscleIds,
  normalizeInjuryAdd, normalizeInjuryUpdate, parseInjuryQuery, projectInjury,
  type InjuryRow,
} from './injuries.ts';
import {
  DEFAULT_NOTE_LIMIT, EMBEDDED_NOTE_LIMIT, MAX_NOTE_LIMIT, NOTE_COLUMNS, NoteInputError, normalizeNoteAdd,
  normalizeNoteRemove, noteCursorFrom, noteCursorOf, noteExerciseIds, noteKeysetFilter, noteToday, parseNoteTargetFilter,
  parseNoteRange, projectNote, statusNotesFrom, type NoteRow,
} from './notes.ts';
import {
  asMuscleReportRows, buildTrainingStatus, rankFavouriteExercises, resolveStatusTimeZone, STATUS_READ_DAYS, statusReadComplete,
  statusSettings, trainingStatusWindow,
  type StatusBlockRow, type StatusDefinitionRow, type StatusMappingRow, type StatusMuscleRow,
  type StatusSessionRow, type StatusSetRow, type StatusSettingsRow, type StatusTraining, type TrainingStatusWindow,
} from './training-status.ts';
import {
  METRIC_REVISION, exerciseLoadPayload, projectTrainingSets, sessionWeightPayload, summarizeTrainingVolume, volumePayload,
  type ExerciseLoadRow, type SessionWeightRow, type EnteredSetRow,
} from './training-metrics.ts';
import {
  canonicalJson, GROUP_READ_RATE_LIMIT_REQUESTS, GROUP_WRITE_RATE_LIMIT_REQUESTS, groupPredictionError,
  GroupPredictionError, groupRouteFor, groupToolNameForPath, isWriteRoute, normalizeCowSchedule, normalizePostOffer,
  normalizeWithdraw, withoutNotes, type GroupRoute,
} from './group-predictions.ts';
import { normalizeWorkoutInput, WorkoutInputError, type WorkoutOperation } from './workout-input.ts';
import { TECHNIQUE_VIDEO_PATH, techniqueVideoInput } from './technique-videos.ts';
import { readTechniqueVideoTitle } from '../../../apps/mobile/src/groups/technique-video-source.ts';

const API_VERSION = 'v1';
const DEFAULT_EXERCISE_LIMIT = 20;
const MAX_EXERCISE_LIMIT = 50;
const DEFAULT_RECENT_SESSIONS = 5;
const MAX_RECENT_SESSIONS = 20;
/** The longest `gym_buckets` list a split exercise reports, newest first. */
const MAX_GYM_BUCKETS = 50;
const DEFAULT_WORKOUT_LIMIT = 10;
const MAX_WORKOUT_LIMIT = 25;
const DEFAULT_SET_LIMIT = 20;
const MAX_SET_LIMIT = 100;
const MAX_CONTEXT_BLOCKS = 500;
const MAX_RESPONSE_BYTES = 256 * 1024;
const MAX_REQUEST_BYTES = 64 * 1024;
const RATE_LIMIT_REQUESTS = 120;
const RATE_LIMIT_WINDOW_MS = 60_000;
const WRITE_RATE_LIMIT_REQUESTS = 30;
const DEFAULT_PLAN_LIMIT = 20;
const MAX_PLAN_LIMIT = 50;
const MIN_PROGRAMME_PLANS = 2;
const MAX_PROGRAMME_PLANS = 50;
const MAX_PLAN_BLOCKS = 30;
const MAX_PLAN_SETS = 30;
const MAX_TITLE_LENGTH = 100;
const MAX_DESCRIPTION_LENGTH = 500;
const MAX_IDEMPOTENCY_KEY_LENGTH = 128;
const ISO_DATE_MIN_MS = -8_640_000_000_000_000;
const ISO_DATE_MAX_MS = 8_640_000_000_000_000;

const CORS_HEADERS = {
  'access-control-allow-headers': 'authorization, content-type, x-request-id, idempotency-key',
  'access-control-allow-methods': 'GET, POST, PUT, PATCH, OPTIONS',
  'access-control-allow-origin': '*',
};

type JsonObject = Record<string, unknown>;

type AuthenticatedAgent = Grant;

type RateWindow = {
  count: number;
  resetAt: number;
};

type ExerciseDefinitionRow = ExerciseLoadRow & {
  id: string;
  load_input_mode: string;
  name: string;
  split_by_gym: boolean;
  /** The exercise's own rest timer in seconds; null uses the device's global timer. */
  rest_timer_sec: number | null;
};

/** The revision an exercise edit must quote is the definition's LWW stamp. */
type CatalogExerciseRow = ExerciseDefinitionRow & {
  client_updated_at_ms: number;
  deleted_at: number | null;
};

type MappingRow = {
  exercise_definition_id: string;
  muscle_group_id: string;
  role: string | null;
  weight: number;
};

type MuscleGroupRow = {
  display_name: string;
  family_name: string;
  id: string;
};

type SessionExerciseRow = {
  exercise_definition_id: string | null;
  id: string;
  machine_name: string | null;
  name: string;
  order_index: number;
  session_id: string;
};

type SessionRow = SessionWeightRow & {
  completed_at: number | null;
  duration_sec: number | null;
  gym_id: string | null;
  id: string;
  started_at: number;
};

type SetRow = EnteredSetRow & { session_exercise_id: string };

/** An out-of-range stored value reads as null, as the app ignores it ([[timer.rest-default]]). */
const projectRestTimerSec = (value: number | null): number | null => (isRestTimerSec(value) ? value : null);

const EXERCISE_COLUMNS = 'id,name,recording_mode,load_input_mode,bodyweight_contribution,split_by_gym,rest_timer_sec';
/** Catalog reads add what an exercise edit needs: its revision and deleted state. */
const CATALOG_EXERCISE_COLUMNS = `${EXERCISE_COLUMNS},client_updated_at_ms,deleted_at`;
const SESSION_COLUMNS = 'id,gym_id,started_at,completed_at,duration_sec';

class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly retryAfterSeconds?: number,
  ) {
    super(message);
  }
}

const rateWindows = new Map<string, RateWindow>();
const writeRateWindows = new Map<string, RateWindow>();
// Exercise edits count apart from plan writes, so curating a catalog does not
// use up a coach's plan-writing allowance (and the reverse).
const exerciseWriteRateWindows = new Map<string, RateWindow>();
const muscleTargetsWriteRateWindows = new Map<string, RateWindow>();
const workoutWriteRateWindows = new Map<string, RateWindow>();
const noteWriteRateWindows = new Map<string, RateWindow>();
const injuryWriteRateWindows = new Map<string, RateWindow>();
// Group prediction reads (the form and the board are heavy) and writes count apart from every other route.
const groupReadRateWindows = new Map<string, RateWindow>();
const groupWriteRateWindows = new Map<string, RateWindow>();

const getRequiredEnv = (name: string): string => {
  const value = Deno.env.get(name)?.trim();
  if (!value) {
    throw new Error(`Missing required Edge Function environment variable: ${name}`);
  }
  return value;
};

const getSupabaseUrl = () => getRequiredEnv('SUPABASE_URL').replace(/\/+$/, '');
const getAnonKey = () =>
  Deno.env.get('SUPABASE_ANON_KEY')?.trim() ||
  Deno.env.get('SUPABASE_PUBLISHABLE_KEY')?.trim() ||
  getRequiredEnv('ANON_KEY');
const getServiceRoleKey = () => getRequiredEnv('SUPABASE_SERVICE_ROLE_KEY');

const createServerClient = (key: string, fetchImpl?: typeof fetch): SupabaseClient =>
  createClient(getSupabaseUrl(), key, {
    auth: {
      autoRefreshToken: false,
      detectSessionInUrl: false,
      persistSession: false,
    },
    ...(fetchImpl ? { global: { fetch: fetchImpl } } : {}),
  });

const extractBearerToken = (request: Request): string => {
  const authorization = request.headers.get('authorization') ?? '';
  const match = /^Bearer ([^\s]+)$/i.exec(authorization);
  if (!match) {
    throw new ApiError(401, 'UNAUTHORIZED', 'Authentication required.');
  }
  return match[1];
};

const decodeValidatedJwtPayload = (token: string): JsonObject => {
  const segments = token.split('.');
  if (segments.length !== 3) {
    throw new ApiError(401, 'UNAUTHORIZED', 'Authentication required.');
  }

  try {
    const padded = segments[1].replace(/-/g, '+').replace(/_/g, '/').padEnd(
      Math.ceil(segments[1].length / 4) * 4,
      '=',
    );
    return JSON.parse(atob(padded)) as JsonObject;
  } catch {
    throw new ApiError(401, 'UNAUTHORIZED', 'Authentication required.');
  }
};

const authUnavailable = (step: string, status: unknown): ApiError => {
  // The caller records the classified failure with its request context.
  return new ApiError(
    503,
    'UPSTREAM_UNAVAILABLE',
    'Authorization could not be verified. Try again shortly.',
    AUTH_RETRY_AFTER_SECONDS,
  );
};

const getValidatedUser = async (accessToken: string, trace: Trace, requestId: string): Promise<{ id: string }> => {
  const start = performance.now();
  let result;
  try {
    const correlatedFetch: typeof fetch = async (input, init) => {
      const headers = new Headers(init?.headers);
      headers.set('x-request-id', requestId);
      const response = await authUpstreamFetch(input, { ...init, headers });
      trace('auth.user_response', { upstream_status: response.status });
      return response;
    };
    result = await createServerClient(getAnonKey(), correlatedFetch).auth.getUser(accessToken);
  } catch {
    trace('auth.user', { latency_ms: Math.round(performance.now() - start), classification: 'auth_user_unavailable', upstream_status: null });
    throw authUnavailable('user', null);
  }
  const { data: { user }, error } = result;
  if (error && !isTokenRejection(error.status)) {
    trace('auth.user', { latency_ms: Math.round(performance.now() - start), classification: 'auth_user_unavailable', upstream_status: error.status ?? null });
    throw authUnavailable('user', error.status);
  }
  trace('auth.user', { latency_ms: Math.round(performance.now() - start), classification: error || !user ? 'auth_token_rejected' : 'auth_user_validated',
    upstream_status: error?.status ?? null,
    rejection_detail: error?.code === 'session_not_found' ? 'session_not_found'
      : error?.code === 'user_not_found' ? 'user_not_found'
      : error?.code === 'bad_jwt' ? 'bad_jwt' : undefined });
  if (error || !user) {
    throw new ApiError(401, 'UNAUTHORIZED', 'Authentication required.');
  }
  return user;
};

const fetchActiveGrant = async (
  userId: string, clientId: string, trace: Trace, requestId: string, paired: boolean,
): Promise<string | null> => {
  const start = performance.now();
  let result;
  try {
    const correlatedFetch: typeof fetch = (input, init) => {
      const headers = new Headers(init?.headers);
      headers.set('x-request-id', requestId);
      return authUpstreamFetch(input, { ...init, headers });
    };
    // This client has only server credentials. Never forward the OAuth bearer
    // to the grant-management endpoint or to this service-only RPC.
    const service = createServerClient(getServiceRoleKey(), correlatedFetch);
    const args = { p_owner: userId, p_client_id: clientId };
    // The issuer revokes direct access to the legacy lookup at cutover.
    // Losing the routing secret must never reopen its frozen snapshot.
    result = paired
      ? await service.schema('app_public').rpc('coach_grant', args)
      : await service.rpc('agent_active_oauth_grant', args);
  } catch {
    trace('auth.grants', { classification: 'grants_unavailable',
      latency_ms: Math.round(performance.now() - start) });
    throw authUnavailable('grants', null);
  }
  trace('auth.grants_response', { upstream_status: result.status,
    verification_source: 'service_role_rpc', latency_ms: Math.round(performance.now() - start) });
  // A failed server-credential/database request says nothing about the OAuth
  // token. Do not turn infrastructure or deployment failures into re-consent.
  if (result.error) {
    trace('auth.grants', { classification: 'grants_unavailable', upstream_status: result.status });
    throw authUnavailable('grants', result.status);
  }
  if (result.data === null) return null;
  if (typeof result.data !== 'string' || !Number.isFinite(Date.parse(result.data))) {
    trace('auth.grants', { classification: 'grants_invalid_response' });
    throw authUnavailable('grants', result.status);
  }
  return result.data;
};

const authenticateAgentInner = async (request: Request, requestId: string, paired: boolean): Promise<AuthenticatedAgent> => {
  const trace = authTrace(requestId);
  trace('auth.verify.start', { authorization_present: request.headers.has('authorization'),
    bearer_present: /^Bearer [^\s]+$/i.test(request.headers.get('authorization') ?? '') });
  let accessToken: string;
  try { accessToken = extractBearerToken(request); } catch (error) {
    trace('auth.rejected', { classification: request.headers.has('authorization') ? 'malformed_credentials' : 'missing_credentials' });
    throw error;
  }
  trace('auth.credential', { token_tag: await privateTag(Deno.env.get('AUTH_DIAGNOSTIC_HMAC_KEY'), 'token', accessToken) });
  // Unverified observations help classify Auth rejections, never authorize them.
  try {
    const observed = decodeValidatedJwtPayload(accessToken);
    if (typeof observed === 'object' && observed !== null) {
      trace('auth.token_observations', { ...claimObservations(observed, `${getSupabaseUrl()}/auth/v1`), provenance: 'unverified' });
    }
  } catch { /* Malformed input remains Auth's decision. */ }
  const user = await getValidatedUser(accessToken, trace, requestId);

  // Decode claims only after Supabase Auth has validated the token and live
  // session. Identity still comes from the validated Auth user, never from an
  // unverified caller field.
  let claims: JsonObject;
  try { claims = decodeValidatedJwtPayload(accessToken); } catch (error) {
    trace('auth.rejected', { classification: 'malformed_validated_claims' }); throw error;
  }
  trace('auth.claim_observations', claimObservations(claims, `${getSupabaseUrl()}/auth/v1`));
  const clientId = claims.client_id;
  const subject = claims.sub;
  const expiry = claims.exp;
  const rawScope = claims.scope;
  if (
    typeof clientId !== 'string' ||
    clientId.trim().length === 0 ||
    typeof subject !== 'string' ||
    subject !== user.id ||
    typeof expiry !== 'number' ||
    expiry * 1000 <= Date.now()
  ) {
    trace('auth.rejected', { classification: claimFailure(claims, user.id, Date.now()) });
    throw new ApiError(401, 'UNAUTHORIZED', 'Agent authorization required.');
  }

  const grantedAt = await fetchActiveGrant(user.id, clientId, trace, requestId, paired);
  trace('auth.grant_lookup', { classification: grantedAt ? 'active_grant_found' : 'active_grant_absent',
    verification_source: 'service_role_rpc',
    client_tag: await privateTag(Deno.env.get('AUTH_DIAGNOSTIC_HMAC_KEY'), 'client', clientId),
    grant_tag: grantedAt ? await privateTag(Deno.env.get('AUTH_DIAGNOSTIC_HMAC_KEY'), 'grant', `${clientId}:${grantedAt}`) : undefined,
    absent_cause: !grantedAt ? 'requires_auth_audit_evidence' : undefined });
  if (!grantedAt) {
    throw new ApiError(401, 'UNAUTHORIZED', 'Agent authorization required.');
  }

  return {
    clientId,
    expiresAt: expiry,
    grantedAt,
    scopes: typeof rawScope === 'string'
      ? rawScope.split(/\s+/).filter((scope) => scope.length > 0)
      : [],
    userId: user.id,
  };
};

const authenticateAgent = async (request: Request, requestId: string, paired: boolean): Promise<AuthenticatedAgent> => {
  const trace = authTrace(requestId);
  const start = performance.now();
  try {
    const agent = await authenticateAgentInner(request, requestId, paired);
    trace('auth.verify.result', { classification: 'accepted', latency_ms: Math.round(performance.now() - start) });
    return agent;
  } catch (error) {
    trace('auth.verify.result', { classification: error instanceof ApiError
      ? error.status === 401 ? 'credentials_rejected' : error.status === 503 ? 'upstream_unavailable' : 'auth_error'
      : 'internal_error', latency_ms: Math.round(performance.now() - start) });
    throw error;
  }
};

const requestIdFor = (request: Request): string => {
  const supplied = request.headers.get('x-request-id')?.trim() ?? '';
  return /^[A-Za-z0-9._:-]{1,100}$/.test(supplied) ? supplied : crypto.randomUUID();
};

const canonicalAgentPath = (url: URL): string => {
  const marker = `/${API_VERSION}/agent`;
  const markerIndex = url.pathname.indexOf(marker);
  return markerIndex >= 0 ? url.pathname.slice(markerIndex) : url.pathname;
};

const routeToolName = (path: string, method: string): string => {
  if (path === TECHNIQUE_VIDEO_PATH) {
    if (method === 'GET') return 'list_technique_video_targets';
    if (method === 'POST') return 'add_technique_video';
  }
  const groupTool = groupToolNameForPath(path, method);
  if (groupTool) return groupTool;
  if (path === '/v1/agent/workouts/active') return 'get_active_workout';
  const workoutOperation = workoutOperationFor(path);
  if (workoutOperation) return workoutOperation;
  if (path === '/v1/agent/session') return 'mcp_session';
  if (path === '/v1/agent/profile') return 'get_training_profile';
  if (path === '/v1/agent/exercises') {
    return method === 'POST' ? 'create_exercise' : 'search_exercises';
  }
  if (path === '/v1/agent/muscles') return 'list_muscles';
  if (method === 'POST' && /^\/v1\/agent\/exercises\/[^/]+\/delete$/.test(path)) return 'delete_exercise';
  if (method === 'POST' && /^\/v1\/agent\/exercises\/[^/]+\/restore$/.test(path)) return 'restore_exercise';
  if (method === 'POST' && /^\/v1\/agent\/exercises\/[^/]+$/.test(path)) return 'update_exercise';
  if (path === '/v1/agent/workouts/recent') return 'get_recent_workouts';
  if (path === '/v1/agent/training-status') return 'get_training_status';
  if (path === '/v1/agent/activities') return 'get_recent_activities';
  if (path === '/v1/agent/muscle-targets') return 'set_muscle_targets';
  if (path === '/v1/agent/notes') return method === 'POST' ? 'add_note' : 'list_notes';
  if (method === 'POST' && NOTE_REMOVE_PATH.test(path)) return 'remove_note';
  if (path === '/v1/agent/injuries') return method === 'POST' ? 'log_injury' : 'get_active_injuries';
  if (method === 'PATCH' && /^\/v1\/agent\/injuries\/[^/]+$/.test(path)) return 'update_injury_status';
  if (path === '/v1/agent/session-plans') {
    return method === 'POST' ? 'create_session_plan' : 'get_upcoming_session_plans';
  }
  if (method === 'PATCH' && /^\/v1\/agent\/session-plans\/[^/]+$/.test(path)) return 'patch_session_plan';
  if (path === '/v1/agent/programmes') return 'create_training_programme';
  if (method === 'PATCH' && /^\/v1\/agent\/programmes\/[^/]+$/.test(path)) return 'patch_training_programme';
  if (/^\/v1\/agent\/programmes\/[^/]+$/.test(path)) return 'get_programme_detail';
  if (/^\/v1\/agent\/exercises\/[^/]+\/context$/.test(path)) {
    return 'get_exercise_context';
  }
  if (/^\/v1\/agent\/exercises\/[^/]+\/history$/.test(path)) {
    return 'get_exercise_history';
  }
  if (/^\/v1\/agent\/workouts\/[^/]+$/.test(path)) {
    return 'get_workout_detail';
  }
  return 'unknown_agent_route';
};

const rejectIdentityInputs = (url: URL): void => {
  for (const key of url.searchParams.keys()) {
    const normalized = key.toLowerCase().replace(/[^a-z0-9]/g, '');
    if (normalized === 'userid' || normalized === 'owneruserid') {
      throw new ApiError(400, 'INVALID_ARGUMENT', 'User identity is derived from the token.');
    }
  }
};

const rejectUnexpectedQuery = (url: URL, allowed: ReadonlySet<string>): void => {
  for (const key of url.searchParams.keys()) {
    if (!allowed.has(key)) {
      throw new ApiError(400, 'INVALID_ARGUMENT', `Unsupported query parameter: ${key}`);
    }
  }
};

const rejectRequestBody = (request: Request): void => {
  const length = Number(request.headers.get('content-length') ?? '0');
  if (Number.isFinite(length) && length > 0) {
    throw new ApiError(400, 'INVALID_ARGUMENT', 'GET routes do not accept a request body.');
  }
};

const enforceRateLimit = (
  windows: Map<string, RateWindow>,
  agent: AuthenticatedAgent,
  limit: number,
): void => {
  const key = `${agent.userId}:${agent.clientId}`;
  const now = Date.now();
  const existing = windows.get(key);
  if (!existing || existing.resetAt <= now) {
    windows.set(key, { count: 1, resetAt: now + RATE_LIMIT_WINDOW_MS });
    return;
  }
  existing.count += 1;
  if (existing.count > limit) {
    throw new ApiError(429, 'RATE_LIMITED', 'Too many agent requests. Try again shortly.');
  }
};

const enforceReadRateLimit = (agent: AuthenticatedAgent): void =>
  enforceRateLimit(rateWindows, agent, RATE_LIMIT_REQUESTS);

const enforceWriteRateLimit = (agent: AuthenticatedAgent): void =>
  enforceRateLimit(writeRateWindows, agent, WRITE_RATE_LIMIT_REQUESTS);

const enforceExerciseWriteRateLimit = (agent: AuthenticatedAgent): void =>
  enforceRateLimit(exerciseWriteRateWindows, agent, WRITE_RATE_LIMIT_REQUESTS);

const enforceMuscleTargetsWriteRateLimit = (agent: AuthenticatedAgent): void =>
  enforceRateLimit(muscleTargetsWriteRateWindows, agent, WRITE_RATE_LIMIT_REQUESTS);

const enforceInjuryWriteRateLimit = (agent: AuthenticatedAgent): void =>
  enforceRateLimit(injuryWriteRateWindows, agent, WRITE_RATE_LIMIT_REQUESTS);

const parseBoundedInteger = (
  raw: string | null,
  fallback: number,
  minimum: number,
  maximum: number,
  label: string,
): number => {
  if (raw === null || raw === '') {
    return fallback;
  }
  if (!/^\d+$/.test(raw)) {
    throw new ApiError(400, 'INVALID_ARGUMENT', `${label} must be an integer.`);
  }
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < minimum || value > maximum) {
    throw new ApiError(
      400,
      'INVALID_ARGUMENT',
      `${label} must be between ${minimum} and ${maximum}.`,
    );
  }
  return value;
};

const parseOptionalText = (raw: string | null, maximum: number, label: string): string | null => {
  if (raw === null) return null;
  const value = raw.trim().replace(/\s+/g, ' ');
  if (value.length === 0) return null;
  if (value.length > maximum) {
    throw new ApiError(400, 'INVALID_ARGUMENT', `${label} is too long.`);
  }
  return value;
};

const encodeCursor = (value: JsonObject): string => {
  const json = JSON.stringify(value);
  const bytes = new TextEncoder().encode(json);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
};

const decodeCursor = (raw: string | null, expectedKind: string): JsonObject | null => {
  if (raw === null || raw === '') return null;
  if (raw.length > 500 || !/^[A-Za-z0-9_-]+$/.test(raw)) {
    throw new ApiError(400, 'INVALID_CURSOR', 'Cursor is invalid.');
  }
  try {
    const normalized = raw.replace(/-/g, '+').replace(/_/g, '/');
    const decoded = atob(normalized.padEnd(Math.ceil(normalized.length / 4) * 4, '='));
    const bytes = Uint8Array.from(decoded, (character) => character.charCodeAt(0));
    const value = JSON.parse(new TextDecoder().decode(bytes)) as JsonObject;
    if (value.kind !== expectedKind) {
      throw new Error('kind');
    }
    return value;
  } catch {
    throw new ApiError(400, 'INVALID_CURSOR', 'Cursor is invalid.');
  }
};

const postgrestQuote = (value: string): string =>
  `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;

const toIsoTimestamp = (value: number | null): string | null => {
  if (
    value === null ||
    !Number.isFinite(value) ||
    value < ISO_DATE_MIN_MS ||
    value > ISO_DATE_MAX_MS
  ) {
    return null;
  }
  return new Date(value).toISOString();
};

const jsonResponse = (
  requestId: string,
  status: number,
  body: JsonObject,
  extraHeaders: Record<string, string> = {},
): Response => {
  const json = JSON.stringify(body);
  if (new TextEncoder().encode(json).byteLength > MAX_RESPONSE_BYTES) {
    if (status >= 400) {
      throw new Error('Error response exceeded maximum size.');
    }
    return jsonResponse(requestId, 413, {
      error: {
        code: 'RESPONSE_TOO_LARGE',
        message: 'The bounded response could not be produced.',
        request_id: requestId,
      },
    });
  }
  return new Response(json, {
    status,
    headers: {
      ...CORS_HEADERS,
      'cache-control': 'no-store',
      'content-type': 'application/json; charset=utf-8',
      'x-request-id': requestId,
      ...extraHeaders,
    },
  });
};

const successResponse = (requestId: string, data: unknown): Response =>
  jsonResponse(requestId, 200, {
    data,
    meta: {
      api_version: API_VERSION,
      request_id: requestId,
    },
  });

const errorResponse = (requestId: string, error: unknown): Response => {
  const apiError = error instanceof ApiError
    ? error
    : new ApiError(500, 'INTERNAL', 'The agent request could not be completed.');
  const headers: Record<string, string> = apiError.status === 401
    ? { 'www-authenticate': 'Bearer realm="boga-agent-api"' }
    : {};
  if (apiError.retryAfterSeconds !== undefined) {
    headers['retry-after'] = String(apiError.retryAfterSeconds);
  }
  return jsonResponse(
    requestId,
    apiError.status,
    {
      error: {
        code: apiError.code,
        message: apiError.message,
        request_id: requestId,
      },
    },
    headers,
  );
};

const throwDatabaseError = (error: { message?: string } | null): void => {
  if (error) {
    authTrace('unavailable')('database.failure', { classification: 'database_operation_failed' });
    throw new ApiError(500, 'INTERNAL', 'The agent request could not be completed.');
  }
};

const uniqueStrings = (values: Array<string | null | undefined>, limit = 50): string[] =>
  Array.from(
    new Set(
      values
        .map((value) => value?.trim() ?? '')
        .filter((value) => value.length > 0),
    ),
  )
    .sort((left, right) => left.localeCompare(right))
    .slice(0, limit);

const chunk = <T>(values: T[], size: number): T[][] => {
  const result: T[][] = [];
  for (let index = 0; index < values.length; index += size) {
    result.push(values.slice(index, index + size));
  }
  return result;
};

const loadMappings = async (
  client: SupabaseClient,
  userId: string,
  exerciseIds: string[],
): Promise<Map<string, JsonObject[]>> => {
  const output = new Map<string, JsonObject[]>();
  if (exerciseIds.length === 0) return output;

  const { data: mappings, error: mappingError } = await client
    .schema('app_public')
    .from('exercise_muscle_mappings')
    .select('exercise_definition_id,muscle_group_id,weight,role')
    .eq('owner_user_id', userId)
    .is('deleted_at', null)
    .in('exercise_definition_id', exerciseIds)
    .limit(1000)
    .returns<MappingRow[]>();
  throwDatabaseError(mappingError);

  const muscleIds = uniqueStrings((mappings ?? []).map((row) => row.muscle_group_id), 500);
  const { data: muscles, error: muscleError } = muscleIds.length === 0
    ? { data: [] as MuscleGroupRow[], error: null }
    : await client
      .schema('app_public')
      .from('muscle_groups')
      .select('id,display_name,family_name')
      .eq('owner_user_id', userId)
      .is('deleted_at', null)
      .in('id', muscleIds)
      .limit(500)
      .returns<MuscleGroupRow[]>();
  throwDatabaseError(muscleError);
  const muscleById = new Map((muscles ?? []).map((row) => [row.id, row]));

  for (const mapping of mappings ?? []) {
    const muscle = muscleById.get(mapping.muscle_group_id);
    if (!muscle) continue;
    const bucket = output.get(mapping.exercise_definition_id) ?? [];
    bucket.push({
      id: muscle.id,
      name: muscle.display_name,
      family: muscle.family_name,
      role: mapping.role,
      weight: mapping.weight,
    });
    output.set(mapping.exercise_definition_id, bucket);
  }
  for (const bucket of output.values()) {
    bucket.sort((left, right) =>
      String(left.name).localeCompare(String(right.name))
    );
  }
  return output;
};

const loadEquipmentByExercise = async (
  client: SupabaseClient,
  userId: string,
  exerciseIds: string[],
): Promise<Map<string, string[]>> => {
  const output = new Map<string, string[]>();
  if (exerciseIds.length === 0) return output;
  const { data, error } = await client
    .schema('app_public')
    .from('session_exercises')
    .select('exercise_definition_id,machine_name')
    .eq('owner_user_id', userId)
    .is('deleted_at', null)
    .in('exercise_definition_id', exerciseIds)
    .not('machine_name', 'is', null)
    .limit(1000)
    .returns<Array<{ exercise_definition_id: string | null; machine_name: string | null }>>();
  throwDatabaseError(error);

  const collected = new Map<string, Array<string | null>>();
  for (const row of data ?? []) {
    if (!row.exercise_definition_id) continue;
    const values = collected.get(row.exercise_definition_id) ?? [];
    values.push(row.machine_name);
    collected.set(row.exercise_definition_id, values);
  }
  for (const [exerciseId, values] of collected) {
    output.set(exerciseId, uniqueStrings(values, 20));
  }
  return output;
};

const loadBodyweightCalculationsEnabled = async (
  client: SupabaseClient,
  userId: string,
): Promise<boolean> => {
  const { data, error } = await client
    .schema('app_public')
    .from('user_settings')
    .select('bodyweight_calculations_enabled')
    .eq('owner_user_id', userId)
    .eq('id', 'settings')
    .is('deleted_at', null)
    .maybeSingle<{ bodyweight_calculations_enabled: boolean }>();
  throwDatabaseError(error);
  return data?.bodyweight_calculations_enabled === true;
};

const getTrainingProfile = async (
  client: SupabaseClient,
  userId: string,
  bodyweightCalculationsEnabled: boolean,
): Promise<JsonObject> => {
  const { data: profile, error: profileError } = await client
    .schema('app_public')
    .from('user_profiles')
    .select('training_unit,time_zone')
    .eq('id', userId)
    .maybeSingle<{ training_unit: string; time_zone: string }>();
  throwDatabaseError(profileError);

  const { data: gyms, error: gymError } = await client
    .schema('app_public')
    .from('gyms')
    .select('id,name')
    .eq('owner_user_id', userId)
    .is('deleted_at', null)
    .order('name')
    .order('id')
    .limit(50)
    .returns<Array<{ id: string; name: string }>>();
  throwDatabaseError(gymError);

  const { data: machines, error: machineError } = await client
    .schema('app_public')
    .from('session_exercises')
    .select('machine_name')
    .eq('owner_user_id', userId)
    .is('deleted_at', null)
    .not('machine_name', 'is', null)
    .limit(500)
    .returns<Array<{ machine_name: string | null }>>();
  throwDatabaseError(machineError);

  const loadUnit = profile?.training_unit === 'kg' ? 'kg' : 'kg';
  return {
    units: {
      load: loadUnit,
      volume: `${loadUnit}_reps`,
    },
    timezone: profile?.time_zone?.trim() || 'UTC',
    active_gyms: gyms ?? [],
    available_equipment: uniqueStrings((machines ?? []).map((row) => row.machine_name)),
    training_preferences: {
      bodyweight_calculations_enabled: bodyweightCalculationsEnabled,
    },
  };
};

/**
 * The catalog view of exercises: what coaching reads plus what an edit needs —
 * the per-gym split flag, the revision to quote and the deleted state.
 */
const projectCatalogExercises = async (
  client: SupabaseClient,
  userId: string,
  rows: CatalogExerciseRow[],
  bodyweightCalculationsEnabled: boolean,
): Promise<JsonObject[]> => {
  const exerciseIds = rows.map((row) => row.id);
  const [mappings, equipmentByExercise] = await Promise.all([
    loadMappings(client, userId, exerciseIds),
    loadEquipmentByExercise(client, userId, exerciseIds),
  ]);
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    ...exerciseLoadPayload(row, bodyweightCalculationsEnabled),
    split_by_gym: row.split_by_gym === true,
    rest_timer_sec: projectRestTimerSec(row.rest_timer_sec),
    deleted: row.deleted_at !== null,
    revision: Number(row.client_updated_at_ms),
    muscles: mappings.get(row.id) ?? [],
    equipment: equipmentByExercise.get(row.id) ?? [],
  }));
};

/** The settings singleton's target and combined-muscle columns, null with no live row. */
const readMuscleSetupSettings = async (client: SupabaseClient, userId: string): Promise<StatusSettingsRow | null> => {
  const { data, error } = await client.schema('app_public').from('user_settings')
    .select('weekly_working_set_target,muscle_target_mode,muscle_target_overrides,muscle_targets,combined_muscles,count_secondary_muscles,volume_primary_only,client_updated_at_ms')
    .eq('owner_user_id', userId).eq('id', 'settings').is('deleted_at', null).maybeSingle<StatusSettingsRow>();
  throwDatabaseError(error);
  return data;
};

/**
 * The owner's muscle taxonomy: the ids an exercise's muscles must name. Each
 * entry carries the user's setup as the app reads it: `report_group`, the key
 * of the combined muscle it is a member of (null = the entry is its own
 * muscle), and whether it is `tracked`. `combined_muscles` lists each combined
 * muscle's key, name and family.
 */
const listMuscles = async (client: SupabaseClient, userId: string): Promise<JsonObject> => {
  const [{ data, error }, settings] = await Promise.all([
    client
      .schema('app_public')
      .from('muscle_groups')
      .select('id,display_name,family_name,sort_order,report_group,tracked')
      .eq('owner_user_id', userId)
      .is('deleted_at', null)
      .order('sort_order')
      .order('id')
      .limit(500)
      .returns<StatusMuscleRow[]>(),
    readMuscleSetupSettings(client, userId),
  ]);
  throwDatabaseError(error);
  const setup = resolveCombinedMuscleSetup(
    asMuscleReportRows(data ?? []), parseStoredCombinedMuscles(settings?.combined_muscles ?? null));
  const reportGroups = new Map(setup.rows.map((row) => [row.id, row.reportGroup]));
  return {
    muscles: (data ?? []).map((row) => ({
      id: row.id,
      name: row.display_name,
      family: row.family_name,
      report_group: reportGroups.get(row.id) ?? null,
      tracked: row.tracked !== 0 && row.tracked !== false,
    })),
    combined_muscles: setup.definitions,
  };
};

const searchExercises = async (
  client: SupabaseClient,
  userId: string,
  url: URL,
  bodyweightCalculationsEnabled: boolean,
): Promise<JsonObject> => {
  rejectUnexpectedQuery(url, new Set(['query', 'muscle', 'equipment', 'limit', 'cursor', 'include_deleted']));
  const query = parseOptionalText(url.searchParams.get('query'), 120, 'query');
  const includeDeleted = parseOptionalBoolean(url.searchParams.get('include_deleted'), false, 'include_deleted');
  const muscle = parseOptionalText(url.searchParams.get('muscle'), 80, 'muscle');
  const equipment = parseOptionalText(url.searchParams.get('equipment'), 80, 'equipment');
  const limit = parseBoundedInteger(
    url.searchParams.get('limit'),
    DEFAULT_EXERCISE_LIMIT,
    1,
    MAX_EXERCISE_LIMIT,
    'limit',
  );
  const cursor = decodeCursor(url.searchParams.get('cursor'), 'exercise');

  let allowedIds: Set<string> | null = null;
  if (muscle) {
    const pattern = `%${muscle.replace(/[%_]/g, '\\$&')}%`;
    const { data: matchingMuscles, error } = await client
      .schema('app_public')
      .from('muscle_groups')
      .select('id')
      .eq('owner_user_id', userId)
      .is('deleted_at', null)
      .or(`display_name.ilike.${postgrestQuote(pattern)},family_name.ilike.${postgrestQuote(pattern)}`)
      .limit(100)
      .returns<Array<{ id: string }>>();
    throwDatabaseError(error);
    const muscleIds = (matchingMuscles ?? []).map((row) => row.id);
    if (muscleIds.length === 0) {
      return { exercises: [], next_cursor: null };
    }
    const { data: mappingRows, error: mappingError } = await client
      .schema('app_public')
      .from('exercise_muscle_mappings')
      .select('exercise_definition_id')
      .eq('owner_user_id', userId)
      .is('deleted_at', null)
      .in('muscle_group_id', muscleIds)
      .limit(1000)
      .returns<Array<{ exercise_definition_id: string }>>();
    throwDatabaseError(mappingError);
    allowedIds = new Set((mappingRows ?? []).map((row) => row.exercise_definition_id));
  }

  if (equipment) {
    const { data: equipmentRows, error } = await client
      .schema('app_public')
      .from('session_exercises')
      .select('exercise_definition_id')
      .eq('owner_user_id', userId)
      .is('deleted_at', null)
      .not('exercise_definition_id', 'is', null)
      .ilike('machine_name', `%${equipment.replace(/[%_]/g, '\\$&')}%`)
      .limit(1000)
      .returns<Array<{ exercise_definition_id: string | null }>>();
    throwDatabaseError(error);
    const equipmentIds = new Set(
      (equipmentRows ?? [])
        .map((row) => row.exercise_definition_id)
        .filter((id): id is string => typeof id === 'string'),
    );
    allowedIds = allowedIds === null
      ? equipmentIds
      : new Set(Array.from(allowedIds).filter((id) => equipmentIds.has(id)));
  }

  if (allowedIds !== null && allowedIds.size === 0) {
    return { exercises: [], next_cursor: null };
  }

  let definitionsQuery = client
    .schema('app_public')
    .from('exercise_definitions')
    .select(CATALOG_EXERCISE_COLUMNS)
    .eq('owner_user_id', userId)
    .order('name')
    .order('id')
    .limit(limit + 1);
  if (!includeDeleted) {
    definitionsQuery = definitionsQuery.is('deleted_at', null);
  }
  if (query) {
    definitionsQuery = definitionsQuery.ilike('name', `%${query.replace(/[%_]/g, '\\$&')}%`);
  }
  if (allowedIds !== null) {
    definitionsQuery = definitionsQuery.in('id', Array.from(allowedIds).slice(0, 1000));
  }
  if (cursor) {
    if (typeof cursor.name !== 'string' || typeof cursor.id !== 'string') {
      throw new ApiError(400, 'INVALID_CURSOR', 'Cursor is invalid.');
    }
    definitionsQuery = definitionsQuery.or(
      `name.gt.${postgrestQuote(cursor.name)},and(name.eq.${postgrestQuote(cursor.name)},id.gt.${postgrestQuote(cursor.id)})`,
    );
  }

  const { data, error } = await definitionsQuery.returns<CatalogExerciseRow[]>();
  throwDatabaseError(error);
  const rows = data ?? [];
  const hasMore = rows.length > limit;
  const page = rows.slice(0, limit);

  return {
    exercises: await projectCatalogExercises(client, userId, page, bodyweightCalculationsEnabled),
    next_cursor: hasMore && page.length > 0
      ? encodeCursor({
        kind: 'exercise',
        name: page[page.length - 1].name,
        id: page[page.length - 1].id,
      })
      : null,
  };
};

// Resolve only already-authorized session IDs in one owner-filtered server call.
const attachSessionWeightContexts = async <T extends { id: string }>(
  client: SupabaseClient, userId: string, rows: T[], calculationsEnabled: boolean,
): Promise<Array<T & SessionWeightRow>> => {
  if (rows.length === 0) return [];
  if (!calculationsEnabled) {
    return rows.map(row => ({ ...row, body_weight_kg: null, body_weight_source: null,
      body_weight_measurement_id: null, body_weight_measured_at: null }));
  }
  const { data, error } = await client.schema('app_public').rpc('session_weight_contexts', {
    p_owner: userId, p_session_ids: rows.map(row => row.id),
  });
  throwDatabaseError(error);
  const byId = new Map((data as (SessionWeightRow & { session_id: string })[])
    .map(context => [context.session_id, context]));
  return rows.map(row => {
    const context = byId.get(row.id);
    if (!context) throw new ApiError(503, 'CONTEXT_UNAVAILABLE', 'Session context is unavailable.');
    return { ...row, ...context };
  });
};

const loadSessionsById = async (
  client: SupabaseClient,
  userId: string,
  sessionIds: string[],
  bodyweightCalculationsEnabled: boolean,
): Promise<SessionRow[]> => {
  const rows: SessionRow[] = [];
  for (const ids of chunk(uniqueStrings(sessionIds, MAX_CONTEXT_BLOCKS), 100)) {
    const { data, error } = await client
      .schema('app_public')
      .from('sessions')
      .select(SESSION_COLUMNS)
      .eq('owner_user_id', userId)
      .eq('status', 'completed')
      .is('deleted_at', null)
      .in('id', ids)
      .limit(100)
      .returns<SessionRow[]>();
    throwDatabaseError(error);
    rows.push(...(data ?? []));
  }
  return attachSessionWeightContexts(client, userId, rows, bodyweightCalculationsEnabled);
};

const loadSetsByBlock = async (
  client: SupabaseClient,
  userId: string,
  blockIds: string[],
): Promise<{ rows: SetRow[]; truncated: boolean }> => {
  const rows: SetRow[] = [];
  let truncated = false;
  for (const ids of chunk(uniqueStrings(blockIds, MAX_CONTEXT_BLOCKS), 80)) {
    const { data, error } = await client
      .schema('app_public')
      .from('exercise_sets')
      .select(
        'id,session_exercise_id,order_index,weight_value,reps_value,set_type,performance_status,recording_mode,duration_sec',
      )
      .eq('owner_user_id', userId)
      .is('deleted_at', null)
      .is('performance_status', null)
      .in('session_exercise_id', ids)
      .order('order_index')
      .order('id')
      .limit(1000)
      .returns<SetRow[]>();
    throwDatabaseError(error);
    if ((data?.length ?? 0) === 1000) truncated = true;
    rows.push(...(data ?? []));
  }
  return { rows, truncated };
};

const loadAllSetsForBlocks = async (
  client: SupabaseClient,
  userId: string,
  blockIds: string[],
): Promise<SetRow[]> => {
  const rows: SetRow[] = [];
  for (const ids of chunk(blockIds, 80)) {
    let offset = 0;
    const batchLimit = 1000;
    while (true) {
      const { data, error } = await client
        .schema('app_public')
        .from('exercise_sets')
        .select(
          'id,session_exercise_id,order_index,weight_value,reps_value,set_type,performance_status,recording_mode,duration_sec',
        )
        .eq('owner_user_id', userId)
        .is('deleted_at', null)
        .is('performance_status', null)
        .in('session_exercise_id', ids)
        .order('order_index')
        .order('id')
        .range(offset, offset + batchLimit - 1)
        .returns<SetRow[]>();
      throwDatabaseError(error);
      const batch = data ?? [];
      rows.push(...batch);
      if (batch.length < batchLimit) break;
      offset += batchLimit;
    }
  }
  return rows;
};

const loadGymNames = async (
  client: SupabaseClient, userId: string, gymIds: string[],
): Promise<Map<string, string>> => {
  if (gymIds.length === 0) return new Map();
  const { data, error } = await client
    .schema('app_public')
    .from('gyms')
    .select('id,name')
    .eq('owner_user_id', userId)
    .in('id', gymIds)
    // Every requested id, so no gym in the list reports a null name.
    .limit(gymIds.length)
    .returns<Array<{ id: string; name: string }>>();
  throwDatabaseError(error);
  return new Map((data ?? []).map((row) => [row.id, row.name]));
};

const loadDefinitionsById = async (
  client: SupabaseClient, userId: string, exerciseIds: string[],
): Promise<Map<string, ExerciseDefinitionRow>> => {
  const rows: ExerciseDefinitionRow[] = [];
  for (const ids of chunk(uniqueStrings(exerciseIds, MAX_CONTEXT_BLOCKS), 100)) {
    const { data, error } = await client.schema('app_public').from('exercise_definitions')
      .select(EXERCISE_COLUMNS).eq('owner_user_id', userId).is('deleted_at', null)
      .in('id', ids).limit(100).returns<ExerciseDefinitionRow[]>();
    throwDatabaseError(error);
    rows.push(...(data ?? []));
  }
  return new Map(rows.map(row => [row.id, row]));
};

/** Rethrows a gym-bucket rule's rejection as the API error it is. */
const asApiError = <T>(read: () => T): T => {
  try {
    return read();
  } catch (error) {
    if (error instanceof GymBucketError) throw new ApiError(400, error.code, error.message);
    throw error;
  }
};

/** The requested gym, or undefined when the request named none (the whole exercise). */
const parseGymBucket = (
  url: URL, definition: ExerciseDefinitionRow,
): string | undefined => {
  const raw = url.searchParams.get('gym_bucket');
  if (raw === null) return undefined;
  if (!definition.split_by_gym) {
    throw new ApiError(
      400,
      'INVALID_ARGUMENT',
      'gym_bucket applies only to an exercise tracked separately per gym.',
    );
  }
  const value = parseOptionalText(raw, 200, 'gym_bucket');
  if (value === null) {
    throw new ApiError(400, 'INVALID_ARGUMENT', 'gym_bucket must name a gym.');
  }
  return asApiError(() => gymBucketFromParam(value));
};

/** Gym names for a response's gym fields, and which named gyms the user owns. */
type GymNamer = {
  owns: (gymId: string) => boolean;
  field: (gymId: string | null) => JsonObject | null;
};

const loadGymNamer = async (
  client: SupabaseClient, userId: string, gymIds: Array<string | null | undefined>,
): Promise<GymNamer> => {
  const names = await loadGymNames(client, userId, uniqueStrings(gymIds, gymIds.length));
  return {
    owns: (gymId) => names.has(gymId),
    // A null gym is a session with no gym, not an unknown one.
    field: (gymId) => gymId === null ? null : { id: gymId, name: names.get(gymId) ?? null },
  };
};

/**
 * The split fields on a split exercise: the selected gym, if any, and every
 * gym. `summarize` adds the figures a route can state per gym, so one response
 * shows every gym side by side beside the whole exercise.
 */
const gymBucketFields = (
  namer: GymNamer, selected: string | undefined,
  ranked?: GymBucketRank[],
  summarize?: (gymId: string) => JsonObject,
): JsonObject => {
  // A named gym nobody owns and one owned by somebody else are the same 404,
  // as everywhere else in this API — and a 200 holding an empty bucket would
  // read as "trained there, nothing recorded".
  if (selected !== undefined && !namer.owns(selected)) {
    throw new ApiError(404, 'NOT_FOUND', 'Gym not found.');
  }
  const listed = (ranked ?? []).slice(0, MAX_GYM_BUCKETS);
  return {
    // Only a response whose figures or rows come from one gym names it.
    ...(selected === undefined ? {} : { gym: namer.field(selected) }),
    // Only the route that states per-gym figures carries the inventory.
    ...(ranked === undefined ? {} : {
      gym_buckets: listed.map((entry) => ({
        gym: namer.field(entry.gymId),
        last_performed_at: toIsoTimestamp(entry.lastPerformedAt),
        ...(summarize ? summarize(entry.gymId) : {}),
      })),
      // Never drop buckets silently.
      ...(ranked.length > listed.length ? { gym_buckets_truncated: true } : {}),
    }),
  };
};

const getExerciseContext = async (
  client: SupabaseClient,
  userId: string,
  exerciseId: string,
  url: URL,
  bodyweightCalculationsEnabled: boolean,
): Promise<JsonObject> => {
  rejectUnexpectedQuery(url, new Set(['recent_sessions', 'gym_bucket']));
  if (exerciseId.length === 0 || exerciseId.length > 200) {
    throw new ApiError(400, 'INVALID_ARGUMENT', 'exercise_id is invalid.');
  }
  const recentSessions = parseBoundedInteger(
    url.searchParams.get('recent_sessions'),
    DEFAULT_RECENT_SESSIONS,
    1,
    MAX_RECENT_SESSIONS,
    'recent_sessions',
  );

  const { data: definition, error: definitionError } = await client
    .schema('app_public')
    .from('exercise_definitions')
    .select(EXERCISE_COLUMNS)
    .eq('owner_user_id', userId)
    .eq('id', exerciseId)
    .is('deleted_at', null)
    .maybeSingle<ExerciseDefinitionRow>();
  throwDatabaseError(definitionError);
  if (!definition) {
    throw new ApiError(404, 'NOT_FOUND', 'Exercise not found.');
  }
  const requestedBucket = parseGymBucket(url, definition);

  const { data: blocks, error: blockError } = await client
    .schema('app_public')
    .from('session_exercises')
    .select('id,session_id,exercise_definition_id,order_index,name,machine_name')
    .eq('owner_user_id', userId)
    .eq('exercise_definition_id', exerciseId)
    .is('deleted_at', null)
    .order('updated_at', { ascending: false })
    .limit(MAX_CONTEXT_BLOCKS + 1)
    .returns<SessionExerciseRow[]>();
  throwDatabaseError(blockError);
  const historyTruncated = (blocks?.length ?? 0) > MAX_CONTEXT_BLOCKS;
  const boundedBlocks = (blocks ?? []).slice(0, MAX_CONTEXT_BLOCKS);

  const [sessions, setResult, mappings, equipmentByExercise, notes] = await Promise.all([
    loadSessionsById(client, userId, boundedBlocks.map((row) => row.session_id),
      bodyweightCalculationsEnabled && definition.bodyweight_contribution > 0),
    loadSetsByBlock(client, userId, boundedBlocks.map((row) => row.id)),
    loadMappings(client, userId, [exerciseId]),
    loadEquipmentByExercise(client, userId, [exerciseId]),
    loadExerciseNotes(client, userId, exerciseId),
  ]);
  const completedSessions = sessions
    .filter((row): row is SessionRow & { completed_at: number } => row.completed_at !== null)
    .sort((left, right) =>
      right.completed_at - left.completed_at || left.id.localeCompare(right.id)
    );
  const completedById = new Map(completedSessions.map((row) => [row.id, row]));
  const blocksBySession = new Map<string, SessionExerciseRow[]>();
  for (const block of boundedBlocks) {
    if (!completedById.has(block.session_id)) continue;
    const bucket = blocksBySession.get(block.session_id) ?? [];
    bucket.push(block);
    blocksBySession.set(block.session_id, bucket);
  }
  for (const bucket of blocksBySession.values()) {
    bucket.sort((left, right) =>
      left.order_index - right.order_index || left.id.localeCompare(right.id)
    );
  }

  const setsByBlock = new Map<string, SetRow[]>();
  for (const set of setResult.rows) {
    const bucket = setsByBlock.get(set.session_exercise_id) ?? [];
    bucket.push(set);
    setsByBlock.set(set.session_exercise_id, bucket);
  }

  const performanceRows = completedSessions
    .filter((session) => blocksBySession.has(session.id))
    .map((session) => ({
      session,
      ...projectTrainingSets((blocksBySession.get(session.id) ?? [])
        .flatMap(block => setsByBlock.get(block.id) ?? []), definition, session, bodyweightCalculationsEnabled),
    }))
    // A session with only warm-ups for this exercise has no stat footprint.
    .filter(row => row.workingSetCount > 0);

  // A split exercise reports the whole exercise unless the request names a gym;
  // then every figure below comes from that gym's sessions alone. Gyms are
  // ranked over the sessions these figures count — working sets only — so a
  // listed gym always holds the records beside it.
  const rankedGyms = rankGymBuckets(performanceRows.map((row) => row.session));
  const rankedBuckets = definition.split_by_gym ? rankedGyms : [];
  const bucketRows = requestedBucket === undefined
    ? performanceRows
    : performanceRows.filter((row) => row.session.gym_id === requestedBucket);
  const recentRows = bucketRows.slice(0, recentSessions);
  const seriesRows = bucketRows.slice(0, 12).reverse();
  const historyIncomplete = historyTruncated || setResult.truncated;

  // The app's record book (`records.ts`): ties keep the earliest session and a
  // zero is never a record. A bounded history has no complete volume record.
  const recordsOf = (rows: typeof performanceRows): JsonObject => {
    const records = createRecordBook();
    for (const row of [...rows].sort((left, right) =>
      left.session.completed_at - right.session.completed_at || left.session.id.localeCompare(right.session.id))) {
      const total = row.volumeCoverage.totalVolumeKgReps;
      records.add({
        oneRepMax: row.estimatedOneRepMax === null ? null : { value: row.estimatedOneRepMax },
        weight: row.topWeightSet,
        volume: total === null || historyIncomplete ? null : { value: total },
      });
    }
    const bestOneRepMax = records.holders.oneRepMax?.value ?? null;
    const topWeight = records.holders.weight;
    const maxSessionVolume = records.holders.volume?.value ?? null;
    return {
      estimated_one_rep_max: bestOneRepMax === null
        ? null
        : { value: bestOneRepMax, unit: 'kg' },
      top_weight: topWeight === null
        ? null
        : { value: topWeight.weight, reps: topWeight.reps, unit: 'kg' },
      max_session_volume: maxSessionVolume === null
        ? null
        : { value: maxSessionVolume, unit: 'kg_reps' },
    };
  };

  // Every gym's records travel with the gym list, so one call shows each gym
  // beside the others and the whole exercise. A split exercise's performances
  // and volume points name their gym, since the whole exercise mixes them.
  const gymNamer = await loadGymNamer(client, userId, [
    requestedBucket,
    ...rankedGyms.slice(0, MAX_GYM_BUCKETS).map((entry) => entry.gymId),
    ...[...recentRows, ...seriesRows].map((row) => row.session.gym_id),
  ]);
  const namer = definition.split_by_gym ? gymNamer : null;
  const gymOf = (row: typeof performanceRows[number]): JsonObject =>
    namer === null ? {} : { gym: namer.field(row.session.gym_id) };
  // Where the exercise is trained, split or not, so a coach can judge whether
  // it should be tracked per gym: sessions holding a working set, per gym.
  const gymUsage = {
    gyms: rankedGyms.slice(0, MAX_GYM_BUCKETS).map((entry) => ({
      gym: gymNamer.field(entry.gymId),
      session_count: performanceRows.filter((row) => row.session.gym_id === entry.gymId).length,
      last_performed_at: toIsoTimestamp(entry.lastPerformedAt),
    })),
    no_gym_session_count: performanceRows.filter((row) => row.session.gym_id === null).length,
    complete: !historyIncomplete && rankedGyms.length <= MAX_GYM_BUCKETS,
  };
  const splitFields = namer === null
    ? {}
    : gymBucketFields(namer, requestedBucket, rankedBuckets, (gymId) => {
      const rows = performanceRows.filter((row) => row.session.gym_id === gymId);
      return { session_count: rows.length, personal_records: recordsOf(rows) };
    });
  return {
    metric_revision: METRIC_REVISION,
    exercise: {
      id: definition.id,
      name: definition.name,
      ...exerciseLoadPayload(definition, bodyweightCalculationsEnabled),
      muscles: mappings.get(exerciseId) ?? [],
      equipment: equipmentByExercise.get(exerciseId) ?? [],
      split_by_gym: definition.split_by_gym,
      rest_timer_sec: projectRestTimerSec(definition.rest_timer_sec),
      gym_usage: gymUsage,
      ...splitFields,
    },
    recent_performances: recentRows.map((row) => ({
      session_id: row.session.id,
      ...gymOf(row),
      started_at: toIsoTimestamp(row.session.started_at),
      completed_at: toIsoTimestamp(row.session.completed_at),
      duration_seconds: row.session.duration_sec,
      ...(row.usesBodyweightContext ? { session_body_weight: sessionWeightPayload(row.session) } : {}),
      volume: volumePayload(row.volumeCoverage, historyIncomplete),
      estimated_one_rep_max: row.estimatedOneRepMax === null
        ? null : { value: row.estimatedOneRepMax, unit: 'kg' },
      sets: row.sets,
    })),
    personal_records: {
      ...recordsOf(bucketRows),
      history_truncated: historyIncomplete,
      excluded_incomplete_volume_sessions: bucketRows.filter(row => !row.volumeCoverage.complete || historyIncomplete).length,
    },
    volume_series: seriesRows.filter(row => row.volumeCoverage.eligibleSetCount > 0 || row.volumeCoverage.knownVolumeKgReps !== null).map((row) => ({
      completed_at: toIsoTimestamp(row.session.completed_at),
      ...gymOf(row),
      ...volumePayload(row.volumeCoverage, historyIncomplete),
    })),
    last_performed_at: bucketRows.length > 0
      ? toIsoTimestamp(bucketRows[0].session.completed_at)
      : null,
    ...notes,
    unavailable_fields: ['failed_set_semantics'],
    history_truncated: historyIncomplete,
  };
};

const getRecentWorkouts = async (
  client: SupabaseClient,
  userId: string,
  url: URL,
  bodyweightCalculationsEnabled: boolean,
): Promise<JsonObject> => {
  rejectUnexpectedQuery(url, new Set(['limit', 'cursor']));
  const limit = parseBoundedInteger(
    url.searchParams.get('limit'),
    DEFAULT_WORKOUT_LIMIT,
    1,
    MAX_WORKOUT_LIMIT,
    'limit',
  );
  const cursor = decodeCursor(url.searchParams.get('cursor'), 'workout');

  let sessionsQuery = client
    .schema('app_public')
    .from('sessions')
    .select(SESSION_COLUMNS)
    .eq('owner_user_id', userId)
    .eq('status', 'completed')
    .is('deleted_at', null)
    .not('completed_at', 'is', null)
    .order('completed_at', { ascending: false })
    .order('id')
    .limit(limit + 1);
  if (cursor) {
    if (
      typeof cursor.completed_at !== 'number' ||
      !Number.isSafeInteger(cursor.completed_at) ||
      typeof cursor.id !== 'string'
    ) {
      throw new ApiError(400, 'INVALID_CURSOR', 'Cursor is invalid.');
    }
    sessionsQuery = sessionsQuery.or(
      `completed_at.lt.${cursor.completed_at},and(completed_at.eq.${cursor.completed_at},id.gt.${postgrestQuote(cursor.id)})`,
    );
  }
  const { data, error } = await sessionsQuery.returns<SessionRow[]>();
  throwDatabaseError(error);
  const rows = data ?? [];
  const hasMore = rows.length > limit;
  const page = await attachSessionWeightContexts(client, userId, rows.slice(0, limit), bodyweightCalculationsEnabled);
  const sessionIds = page.map((row) => row.id);

  const { data: blocks, error: blockError } = sessionIds.length === 0
    ? { data: [] as SessionExerciseRow[], error: null }
    : await client
      .schema('app_public')
      .from('session_exercises')
      .select('id,session_id,exercise_definition_id,order_index,name,machine_name')
      .eq('owner_user_id', userId)
      .is('deleted_at', null)
      .in('session_id', sessionIds)
      .order('order_index')
      .order('id')
      .limit(500)
      .returns<SessionExerciseRow[]>();
  throwDatabaseError(blockError);
  const blocksTruncated = (blocks?.length ?? 0) === 500;
  const [setResult, definitionsById] = await Promise.all([
    loadSetsByBlock(client, userId, (blocks ?? []).map((row) => row.id)),
    loadDefinitionsById(client, userId, (blocks ?? []).flatMap(row => row.exercise_definition_id ? [row.exercise_definition_id] : [])),
  ]);

  const gymById = await loadGymNames(client, userId, uniqueStrings(page.map((row) => row.gym_id), 50));

  const blocksBySession = new Map<string, SessionExerciseRow[]>();
  for (const block of blocks ?? []) {
    const bucket = blocksBySession.get(block.session_id) ?? [];
    bucket.push(block);
    blocksBySession.set(block.session_id, bucket);
  }
  const setsByBlock = new Map<string, SetRow[]>();
  for (const set of setResult.rows) {
    const bucket = setsByBlock.get(set.session_exercise_id) ?? [];
    bucket.push(set);
    setsByBlock.set(set.session_exercise_id, bucket);
  }

  return {
    metric_revision: METRIC_REVISION,
    workouts: page.map((session) => {
      const workoutBlocks = blocksBySession.get(session.id) ?? [];
      const projections = workoutBlocks.map(block => projectTrainingSets(
        setsByBlock.get(block.id) ?? [], definitionsById.get(block.exercise_definition_id ?? '') ?? null, session,
        bodyweightCalculationsEnabled,
      ));
      const coverage = summarizeTrainingVolume(projections);
      const usesBodyweightContext = projections.some(row => row.usesBodyweightContext);
      return {
        id: session.id,
        started_at: toIsoTimestamp(session.started_at),
        completed_at: toIsoTimestamp(session.completed_at),
        duration_seconds: session.duration_sec,
        gym: session.gym_id
          ? { id: session.gym_id, name: gymById.get(session.gym_id) ?? null }
          : null,
        exercise_count: projections.filter(row => row.workingSetCount > 0).length,
        completed_set_count: projections.reduce((count, row) => count + row.workingSetCount, 0),
        ...(usesBodyweightContext ? { session_body_weight: sessionWeightPayload(session) } : {}),
        total_volume: volumePayload(coverage, blocksTruncated || setResult.truncated),
        exercises: workoutBlocks.slice(0, 50).map((block, index) => ({
          id: block.id,
          exercise_id: block.exercise_definition_id,
          name: block.name,
          equipment: block.machine_name,
          set_count: projections[index].workingSetCount,
          ...(definitionsById.has(block.exercise_definition_id ?? '')
            ? exerciseLoadPayload(
              definitionsById.get(block.exercise_definition_id ?? '')!, bodyweightCalculationsEnabled,
            )
            : {}),
          volume: volumePayload(projections[index].volumeCoverage, setResult.truncated),
        })),
        truncated: workoutBlocks.length > 50 || blocksTruncated || setResult.truncated,
      };
    }),
    next_cursor: hasMore && page.length > 0
      ? encodeCursor({
        kind: 'workout',
        completed_at: page[page.length - 1].completed_at,
        id: page[page.length - 1].id,
      })
      : null,
  };
};

const getExerciseHistory = async (
  client: SupabaseClient,
  userId: string,
  exerciseId: string,
  url: URL,
  bodyweightCalculationsEnabled: boolean,
): Promise<JsonObject> => {
  rejectUnexpectedQuery(url, new Set(['limit', 'cursor', 'gym_bucket']));
  if (exerciseId.length === 0 || exerciseId.length > 200) {
    throw new ApiError(400, 'INVALID_ARGUMENT', 'exercise_id is invalid.');
  }
  const limit = parseBoundedInteger(
    url.searchParams.get('limit'),
    DEFAULT_SET_LIMIT,
    1,
    MAX_SET_LIMIT,
    'limit',
  );
  const cursor = decodeCursor(url.searchParams.get('cursor'), 'exercise_history');

  const { data: definition, error: definitionError } = await client
    .schema('app_public')
    .from('exercise_definitions')
    .select(EXERCISE_COLUMNS)
    .eq('owner_user_id', userId)
    .eq('id', exerciseId)
    .is('deleted_at', null)
    .maybeSingle<ExerciseDefinitionRow>();
  throwDatabaseError(definitionError);
  if (!definition) {
    throw new ApiError(404, 'NOT_FOUND', 'Exercise not found.');
  }
  const requestedBucket = parseGymBucket(url, definition);
  // The cursor carries its own bucket, so draining it keeps paging that bucket
  // even when the caller does not repeat `gym_bucket` — otherwise page two
  // would silently switch buckets and apply page one's keyset filter to it.
  // An unsplit exercise has no buckets, so its cursor's filter lapses unread.
  const cursorBucket = cursor && definition.split_by_gym
    ? asApiError(() => gymBucketFromCursor(cursor.gym_bucket))
    : undefined;
  if (cursorBucket !== undefined && requestedBucket !== undefined
    && cursorBucket !== requestedBucket) {
    throw new ApiError(
      400, 'INVALID_ARGUMENT', 'gym_bucket does not match the cursor; drop one of them.',
    );
  }
  // A page is one page of sets across every gym, each set carrying its own, so
  // paging never partitions by gym. `gym_bucket` is an optional filter, and
  // only a filtered stream pins a bucket in its cursor.
  // The flag can be turned off between pages, and an unsplit exercise has no
  // buckets to filter by, so its cursor's filter lapses with it.
  const filterBucket = !definition.split_by_gym
    ? undefined
    : (cursorBucket === undefined ? requestedBucket : cursorBucket);
  // The exercise descriptor names the filtered bucket when there is one. The
  // per-bucket inventory is the context route's: here every gym's sets are in
  // the page already, each carrying its own gym.
  const exerciseField = async (pageNamer?: GymNamer): Promise<JsonObject> => ({
    id: definition.id,
    name: definition.name,
    ...exerciseLoadPayload(definition, bodyweightCalculationsEnabled),
    split_by_gym: definition.split_by_gym,
    ...(definition.split_by_gym
      ? gymBucketFields(pageNamer ?? await loadGymNamer(client, userId, [filterBucket]), filterBucket)
      : {}),
  });

  // Load all non-deleted session_exercises for this exercise definition
  const { data: blocks, error: blockError } = await client
    .schema('app_public')
    .from('session_exercises')
    .select('id,session_id,order_index,name,machine_name')
    .eq('owner_user_id', userId)
    .eq('exercise_definition_id', exerciseId)
    .is('deleted_at', null)
    .limit(5000)
    .returns<SessionExerciseRow[]>();
  throwDatabaseError(blockError);
  const allBlocks = blocks ?? [];

  if (allBlocks.length === 0) {
    return {
      metric_revision: METRIC_REVISION,
      exercise: await exerciseField(),
      sets: [],
      next_cursor: null,
    };
  }

  const sessionIds = uniqueStrings(allBlocks.map((b) => b.session_id), 5000);
  const { data: sessions, error: sessionError } = await client
    .schema('app_public')
    .from('sessions')
    .select(SESSION_COLUMNS)
    .eq('owner_user_id', userId)
    .eq('status', 'completed')
    .is('deleted_at', null)
    .not('completed_at', 'is', null)
    .in('id', sessionIds)
    .limit(5000)
    .returns<SessionRow[]>();
  throwDatabaseError(sessionError);

  const completedSessions = (sessions ?? []).filter(
    (s): s is SessionRow & { completed_at: number } => s.completed_at !== null,
  );
  if (completedSessions.length === 0) {
    return {
      metric_revision: METRIC_REVISION,
      exercise: await exerciseField(),
      sets: [],
      next_cursor: null,
    };
  }

  const completedById = new Map(completedSessions.map((s) => [s.id, s]));
  const qualifyingBlocks = allBlocks.filter((b) => completedById.has(b.session_id));
  const blockById = new Map(qualifyingBlocks.map((b) => [b.id, b]));
  const qualifyingBlockIds = qualifyingBlocks.map((b) => b.id);

  const { rows: setRows } = await loadAllSetsForBlocks(client, userId, qualifyingBlockIds).then(
    (rows) => ({ rows }),
  );

  type HistorySortableItem = {
    set: SetRow;
    block: SessionExerciseRow;
    session: SessionRow & { completed_at: number };
  };

  const allItems: HistorySortableItem[] = [];
  for (const set of setRows) {
    const block = blockById.get(set.session_exercise_id);
    if (!block) continue;
    const session = completedById.get(block.session_id);
    if (!session) continue;
    allItems.push({ set, block, session });
  }

  const bucketItems = filterBucket === undefined
    ? allItems
    : allItems.filter((item) => item.session.gym_id === filterBucket);

  bucketItems.sort((a, b) => {
    if (a.session.completed_at !== b.session.completed_at) {
      return b.session.completed_at - a.session.completed_at;
    }
    const cmpSession = a.session.id.localeCompare(b.session.id);
    if (cmpSession !== 0) return cmpSession;
    if (a.block.order_index !== b.block.order_index) {
      return a.block.order_index - b.block.order_index;
    }
    if (a.set.order_index !== b.set.order_index) {
      return a.set.order_index - b.set.order_index;
    }
    return a.set.id.localeCompare(b.set.id);
  });

  let filteredItems = bucketItems;
  if (cursor) {
    if (
      typeof cursor.session_completed_at !== 'number' ||
      !Number.isSafeInteger(cursor.session_completed_at) ||
      typeof cursor.session_id !== 'string' ||
      typeof cursor.exercise_order !== 'number' ||
      typeof cursor.set_order !== 'number' ||
      typeof cursor.set_id !== 'string'
    ) {
      throw new ApiError(400, 'INVALID_CURSOR', 'Cursor is invalid.');
    }
    filteredItems = bucketItems.filter((item) => {
      if (item.session.completed_at < cursor.session_completed_at) return true;
      if (item.session.completed_at > cursor.session_completed_at) return false;
      const cmpS = item.session.id.localeCompare(cursor.session_id);
      if (cmpS > 0) return true;
      if (cmpS < 0) return false;
      if (item.block.order_index > cursor.exercise_order) return true;
      if (item.block.order_index < cursor.exercise_order) return false;
      if (item.set.order_index > cursor.set_order) return true;
      if (item.set.order_index < cursor.set_order) return false;
      return item.set.id.localeCompare(cursor.set_id) > 0;
    });
  }

  const hasMore = filteredItems.length > limit;
  const pageItems = filteredItems.slice(0, limit);

  const neededSessions = uniqueStrings(pageItems.map((item) => item.session.id), 100);
  const sessionRowsForContext = completedSessions.filter((s) => neededSessions.includes(s.id));
  const sessionsWithContext = await attachSessionWeightContexts(
    client,
    userId,
    sessionRowsForContext,
    bodyweightCalculationsEnabled && definition.bodyweight_contribution > 0,
  );
  const contextSessionById = new Map(sessionsWithContext.map((s) => [s.id, s]));

  const pageNamer = definition.split_by_gym
    ? await loadGymNamer(client, userId, [filterBucket, ...pageItems.map((item) => item.session.gym_id)])
    : undefined;

  const projectedSets = pageItems.flatMap((item) => {
    const sessionWithContext = contextSessionById.get(item.session.id) ?? item.session;
    const projected = projectTrainingSets(
      [item.set],
      definition,
      sessionWithContext,
      bodyweightCalculationsEnabled,
    );
    const setPayload = projected.sets[0];
    if (!setPayload) return [];
    return [{
      ...setPayload,
      session_id: item.session.id,
      session_completed_at: toIsoTimestamp(item.session.completed_at),
      exercise_order: item.block.order_index,
      exercise_name: item.block.name,
      equipment: item.block.machine_name,
      // A split exercise's sets carry the gym they belong to, so one page can
      // span gyms without the reader having to guess which is which.
      ...(pageNamer === undefined ? {} : { gym: pageNamer.field(item.session.gym_id) }),
    }];
  });

  const lastItem = pageItems[pageItems.length - 1];
  return {
    metric_revision: METRIC_REVISION,
    exercise: await exerciseField(pageNamer),
    sets: projectedSets,
    next_cursor: hasMore && lastItem
      ? encodeCursor({
        kind: 'exercise_history',
        ...(filterBucket === undefined ? {} : { gym_bucket: filterBucket }),
        session_completed_at: lastItem.session.completed_at,
        session_id: lastItem.session.id,
        exercise_order: lastItem.block.order_index,
        set_order: lastItem.set.order_index,
        set_id: lastItem.set.id,
      })
      : null,
  };
};

/** Status reads: sets of the profile's last 56 days, then each favourite's history. */
const STATUS_MAX_SESSIONS = 200;
const STATUS_ROW_LIMIT = 1000;
const STATUS_MAX_MUSCLES = 500;
const DAY_MS = 24 * 60 * 60 * 1000;

type StatusRead<T> = { rows: T[]; truncated: boolean };

/** Parallel chunk reads per wave, so a heavy history never bursts the database pool. */
const STATUS_PARALLEL_READS = 8;

/** One owner-filtered read per chunk, a wave at a time; truncated when any chunk hits `STATUS_ROW_LIMIT`. */
const readChunks = async <T>(
  ids: string[], size: number, read: (chunkIds: string[]) => PromiseLike<{ data: T[] | null; error: { message?: string } | null }>,
): Promise<StatusRead<T>> => {
  const results: Array<{ data: T[] | null; error: { message?: string } | null }> = [];
  for (const wave of chunk(chunk(ids, size), STATUS_PARALLEL_READS)) {
    results.push(...await Promise.all(wave.map((chunkIds) => read(chunkIds))));
  }
  for (const result of results) throwDatabaseError(result.error);
  return {
    rows: results.flatMap((result) => result.data ?? []),
    truncated: results.some((result) => (result.data?.length ?? 0) >= STATUS_ROW_LIMIT),
  };
};

const loadStatusSessions = async (
  client: SupabaseClient, userId: string, sessionIds: string[], calculationsEnabled: boolean,
): Promise<StatusSessionRow[]> => {
  const { rows } = await readChunks([...new Set(sessionIds)], 100, (ids) =>
    client.schema('app_public').from('sessions')
      .select('id,completed_at').eq('owner_user_id', userId).eq('status', 'completed')
      .is('deleted_at', null).not('completed_at', 'is', null).in('id', ids).limit(100)
      .returns<Array<{ id: string; completed_at: number }>>());
  return attachSessionWeightContexts(client, userId, rows, calculationsEnabled);
};

const loadStatusBlocks = (
  client: SupabaseClient, userId: string, sessionIds: string[],
): Promise<StatusRead<StatusBlockRow>> =>
  readChunks(sessionIds, 100, (ids) =>
    client.schema('app_public').from('session_exercises')
      .select('id,session_id,exercise_definition_id,order_index').eq('owner_user_id', userId)
      .is('deleted_at', null).in('session_id', ids).limit(STATUS_ROW_LIMIT).returns<StatusBlockRow[]>());

const loadStatusSets = (
  client: SupabaseClient, userId: string, blockIds: string[],
): Promise<StatusRead<StatusSetRow>> =>
  readChunks(blockIds, 40, (ids) =>
    client.schema('app_public').from('exercise_sets')
      .select('id,session_exercise_id,order_index,weight_value,reps_value,set_type,performance_status,recording_mode,duration_sec')
      .eq('owner_user_id', userId).is('deleted_at', null).is('performance_status', null)
      .in('session_exercise_id', ids).order('order_index').order('id').limit(STATUS_ROW_LIMIT)
      .returns<StatusSetRow[]>());

/** Every definition the blocks name, deleted ones included: their sets still count for muscles. */
const loadStatusDefinitions = async (
  client: SupabaseClient, userId: string, exerciseIds: string[],
): Promise<Map<string, StatusDefinitionRow>> => {
  const { rows } = await readChunks(exerciseIds, 100, (ids) =>
    client.schema('app_public').from('exercise_definitions')
      .select('id,name,recording_mode,load_input_mode,bodyweight_contribution,deleted_at').eq('owner_user_id', userId)
      .in('id', ids).limit(100).returns<StatusDefinitionRow[]>());
  return new Map(rows.map((row) => [row.id, row]));
};

const loadStatusMappings = (
  client: SupabaseClient, userId: string, exerciseIds: string[],
): Promise<StatusRead<StatusMappingRow>> =>
  readChunks(exerciseIds, 100, (ids) =>
    client.schema('app_public').from('exercise_muscle_mappings')
      .select('exercise_definition_id,muscle_group_id,role').eq('owner_user_id', userId)
      .is('deleted_at', null).in('exercise_definition_id', ids).limit(STATUS_ROW_LIMIT)
      .returns<StatusMappingRow[]>());

/**
 * Each favourite's sessions over all time, as `get_exercise_context` reads one
 * exercise: its newest-edited `MAX_CONTEXT_BLOCKS` blocks. The ids of the
 * favourites whose history hit a cap come back in `truncated`.
 */
const loadFavouriteHistory = async (
  client: SupabaseClient, userId: string, exerciseIds: string[], calculationsEnabled: boolean,
): Promise<{ training: StatusTraining; truncated: Set<string> }> => {
  const perExercise = await Promise.all(exerciseIds.map(async (exerciseId) => {
    const { data, error } = await client.schema('app_public').from('session_exercises')
      .select('id,session_id,exercise_definition_id,order_index').eq('owner_user_id', userId)
      .eq('exercise_definition_id', exerciseId).is('deleted_at', null)
      .order('updated_at', { ascending: false }).order('id').limit(MAX_CONTEXT_BLOCKS + 1)
      .returns<StatusBlockRow[]>();
    throwDatabaseError(error);
    return { exerciseId, blocks: (data ?? []).slice(0, MAX_CONTEXT_BLOCKS), capped: (data?.length ?? 0) > MAX_CONTEXT_BLOCKS };
  }));
  const blocks = perExercise.flatMap((entry) => entry.blocks);
  const [sessions, sets] = await Promise.all([
    loadStatusSessions(client, userId, blocks.map((row) => row.session_id), calculationsEnabled),
    loadStatusSets(client, userId, blocks.map((row) => row.id)),
  ]);
  // A set chunk spans exercises, so its cap marks every favourite.
  const truncated = new Set(perExercise.filter((entry) => entry.capped || sets.truncated).map((entry) => entry.exerciseId));
  return { training: { sessions, blocks, sets: sets.rows }, truncated };
};

const DEFAULT_ACTIVITY_LIMIT = 20;
const MAX_ACTIVITY_LIMIT = 50;
const STATUS_MAX_ACTIVITIES = 500;
const MAX_OVERLAP_SESSIONS = 500;

const asActivityQuery = <T>(read: () => T, code = 'INVALID_ARGUMENT'): T => {
  try {
    return read();
  } catch (error) {
    if (error instanceof ActivityQueryError) throw new ApiError(400, code, error.message);
    throw error;
  }
};

/**
 * The owner's completed and active sessions that share time with any
 * strength activity in `rows` (`overlapReadWindows`): the ones such an
 * activity may duplicate. `truncated` when the read hit its cap, so a flag may
 * be missing. Every clause value is a number the server computed.
 */
const loadActivityOverlaps = async (
  client: SupabaseClient, userId: string, rows: readonly ActivityRow[],
): Promise<{ rows: OverlapSessionRow[]; truncated: boolean }> => {
  const windows = overlapReadWindows(rows);
  if (windows.length === 0) return { rows: [], truncated: false };
  const clauses = windows.map(({ fromMs, toMs }) =>
    `and(started_at.lt.${toMs},or(completed_at.gt.${fromMs},and(status.eq.active,started_at.gt.${fromMs - ACTIVE_SESSION_MAX_MS})))`);
  const { data, error } = await client.schema('app_public').from('sessions')
    .select('id,status,started_at,completed_at').eq('owner_user_id', userId).is('deleted_at', null)
    .or(clauses.join(','))
    .order('started_at', { ascending: false }).order('id').limit(MAX_OVERLAP_SESSIONS + 1)
    .returns<OverlapSessionRow[]>();
  throwDatabaseError(error);
  return { rows: (data ?? []).slice(0, MAX_OVERLAP_SESSIONS), truncated: (data?.length ?? 0) > MAX_OVERLAP_SESSIONS };
};

const getRecentActivities = async (
  client: SupabaseClient,
  userId: string,
  url: URL,
): Promise<JsonObject> => {
  rejectUnexpectedQuery(url, new Set(['from', 'to', 'limit', 'cursor']));
  const limit = parseBoundedInteger(
    url.searchParams.get('limit'), DEFAULT_ACTIVITY_LIMIT, 1, MAX_ACTIVITY_LIMIT, 'limit',
  );
  const range = asActivityQuery(() => parseActivityRange(url.searchParams.get('from'), url.searchParams.get('to')));
  const rawCursor = decodeCursor(url.searchParams.get('cursor'), 'activity');
  const cursor = rawCursor ? asActivityQuery(() => activityCursorFrom(rawCursor), 'INVALID_CURSOR') : null;

  let query = client.schema('app_public').from('health_activities').select(ACTIVITY_COLUMNS)
    .eq('user_id', userId)
    .order('started_at', { ascending: false }).order('source').order('external_id')
    .limit(limit + 1);
  if (range.from !== null) query = query.gte('started_at', range.from);
  if (range.to !== null) query = query.lt('started_at', range.to);
  if (cursor) {
    const at = postgrestQuote(cursor.started_at);
    const source = postgrestQuote(cursor.source);
    const externalId = postgrestQuote(cursor.external_id);
    query = query.or(
      `started_at.lt.${at},and(started_at.eq.${at},or(source.gt.${source},and(source.eq.${source},external_id.gt.${externalId})))`,
    );
  }
  const { data, error } = await query.returns<ActivityRow[]>();
  throwDatabaseError(error);
  const rows = data ?? [];
  const page = rows.slice(0, limit);
  const overlaps = await loadActivityOverlaps(client, userId, page);
  const nowMs = Date.now();
  const last = page[page.length - 1];
  return {
    activities: await Promise.all(page.map(async (row) => ({
      ...projectActivity(row, overlaps.rows, nowMs),
      ...await loadTargetNotes(client, userId, { activity_source: row.source, activity_external_id: row.external_id }),
    }))),
    overlap_complete: !overlaps.truncated,
    next_cursor: rows.length > limit && last
      ? encodeCursor({ kind: 'activity', started_at: last.started_at, source: last.source, external_id: last.external_id })
      : null,
  };
};

/** The status's `cardio`: the activities since the oldest listed week, flagged against the sessions they overlap. */
const loadStatusCardio = async (
  client: SupabaseClient, userId: string, now: Date, window: TrainingStatusWindow, timeZone: string,
): Promise<JsonObject> => {
  // The window's dates carry the profile's wall clock; a day's margin each side
  // covers any zone offset, and the builder keeps only the listed weeks.
  const readFrom = new Date(cardioReadStart(window).getTime() - DAY_MS);
  const readTo = new Date(window.plan.week.end.getTime() + DAY_MS);
  const { data, error } = await client.schema('app_public').from('health_activities').select(ACTIVITY_COLUMNS)
    .eq('user_id', userId).gte('started_at', readFrom.toISOString()).lt('started_at', readTo.toISOString())
    .order('started_at', { ascending: false }).order('source').order('external_id')
    .limit(STATUS_MAX_ACTIVITIES + 1).returns<ActivityRow[]>();
  throwDatabaseError(error);
  const rows = (data ?? []).slice(0, STATUS_MAX_ACTIVITIES);
  const overlaps = await loadActivityOverlaps(client, userId, rows);
  return buildCardioSummary({
    rows, sessions: overlaps.rows, window, timeZone, nowMs: now.getTime(),
    complete: (data?.length ?? 0) <= STATUS_MAX_ACTIVITIES && !overlaps.truncated,
  });
};

const NOTE_REMOVE_PATH = /^\/v1\/agent\/notes\/([^/]+)\/remove$/;

const asNoteInput = <T>(read: () => T, code = 'INVALID_ARGUMENT'): T => {
  try {
    return read();
  } catch (error) {
    if (error instanceof NoteInputError) throw new ApiError(400, code, error.message);
    throw error;
  }
};

/** The profile's zone, as the training status reads it. */
const loadProfileTimeZone = async (client: SupabaseClient, userId: string): Promise<string> => {
  const { data, error } = await client.schema('app_public').from('user_profiles').select('time_zone').eq('id', userId)
    .maybeSingle<{ time_zone: string | null }>();
  throwDatabaseError(error);
  return resolveStatusTimeZone(data?.time_zone);
};

/**
 * Live notes in list order, one more than `limit` so the caller can tell a
 * cut. Rows without a date or creation time are malformed (the app writes
 * both) and are not read.
 */
const notesQuery = (client: SupabaseClient, userId: string, limit: number) =>
  client.schema('app_public').from('training_notes').select(NOTE_COLUMNS)
    .eq('owner_user_id', userId).is('deleted_at', null)
    .not('noted_on', 'is', null).not('created_at', 'is', null).not('body', 'is', null)
    .order('noted_on', { ascending: false }).order('created_at', { ascending: false }).order('id', { ascending: false })
    .limit(limit + 1);

/** The page's notes projected, each exercise named even when it was deleted. */
const projectNotes = async (client: SupabaseClient, userId: string, rows: readonly NoteRow[]): Promise<JsonObject[]> => {
  const ids = noteExerciseIds(rows);
  const names = new Map<string, string>();
  if (ids.length > 0) {
    const { data, error } = await client.schema('app_public').from('exercise_definitions').select('id,name')
      .eq('owner_user_id', userId).in('id', ids).returns<Array<{ id: string; name: string }>>();
    throwDatabaseError(error);
    for (const row of data ?? []) names.set(row.id, row.name);
  }
  return rows.map((row) => projectNote(row, names));
};

const listNotes = async (client: SupabaseClient, userId: string, url: URL): Promise<JsonObject> => {
  rejectUnexpectedQuery(url, new Set(['exercise_id', 'session_id', 'set_id', 'activity_source', 'activity_external_id', 'from', 'to', 'limit', 'cursor']));
  const limit = parseBoundedInteger(url.searchParams.get('limit'), DEFAULT_NOTE_LIMIT, 1, MAX_NOTE_LIMIT, 'limit');
  const target = asNoteInput(() => parseNoteTargetFilter(url.searchParams));
  const range = asNoteInput(() => parseNoteRange(url.searchParams.get('from'), url.searchParams.get('to')));
  const rawCursor = decodeCursor(url.searchParams.get('cursor'), 'note');
  const cursor = rawCursor ? asNoteInput(() => noteCursorFrom(rawCursor), 'INVALID_CURSOR') : null;
  let query = notesQuery(client, userId, limit);
  for (const [key, value] of Object.entries(target)) {
    if (value !== null) query = query.eq(key === 'exercise_id' ? 'exercise_definition_id' : key, value);
  }
  if (range.from !== null) query = query.gte('noted_on', range.from);
  if (range.to !== null) query = query.lte('noted_on', range.to);
  if (cursor) query = query.or(noteKeysetFilter(cursor));
  const { data, error } = await query.returns<NoteRow[]>();
  throwDatabaseError(error);
  const rows = data ?? [];
  const page = rows.slice(0, limit);
  const last = page[page.length - 1];
  return {
    notes: await projectNotes(client, userId, page),
    next_cursor: rows.length > limit && last ? encodeCursor(noteCursorOf(last)) : null,
  };
};

/** One exercise's newest notes for its context. */
const loadExerciseNotes = async (client: SupabaseClient, userId: string, exerciseId: string): Promise<JsonObject> => {
  const { data, error } = await notesQuery(client, userId, EMBEDDED_NOTE_LIMIT)
    .eq('exercise_definition_id', exerciseId).returns<NoteRow[]>();
  throwDatabaseError(error);
  const rows = data ?? [];
  return {
    training_notes: await projectNotes(client, userId, rows.slice(0, EMBEDDED_NOTE_LIMIT)),
    training_notes_truncated: rows.length > EMBEDDED_NOTE_LIMIT,
  };
};

/** A bounded slice per target; list_notes pages the remainder. */
const loadTargetNotes = async (
  client: SupabaseClient, userId: string, target: Record<string, string>,
): Promise<JsonObject> => {
  let query = notesQuery(client, userId, EMBEDDED_NOTE_LIMIT);
  for (const [key, value] of Object.entries(target)) query = query.eq(key, value);
  const { data, error } = await query.returns<NoteRow[]>();
  throwDatabaseError(error);
  const rows = data ?? [];
  return {
    training_notes: await projectNotes(client, userId, rows.slice(0, EMBEDDED_NOTE_LIMIT)),
    training_notes_truncated: rows.length > EMBEDDED_NOTE_LIMIT,
  };
};

/** Session notes and notes on the returned page's sets, one bounded slice. */
const loadWorkoutNotes = async (
  client: SupabaseClient, userId: string, sessionId: string, setIds: string[],
): Promise<JsonObject> => {
  const scopes = [`session_id.eq.${postgrestQuote(sessionId)}`];
  if (setIds.length) scopes.push(`set_id.in.(${setIds.map(postgrestQuote).join(',')})`);
  const { data, error } = await notesQuery(client, userId, EMBEDDED_NOTE_LIMIT)
    .or(scopes.join(',')).returns<NoteRow[]>();
  throwDatabaseError(error);
  const rows = data ?? [];
  return {
    training_notes: await projectNotes(client, userId, rows.slice(0, EMBEDDED_NOTE_LIMIT)),
    training_notes_truncated: rows.length > EMBEDDED_NOTE_LIMIT,
  };
};

/** The status's general notes (no exercise) dated within its 56 days. */
const loadStatusNotes = async (
  client: SupabaseClient, userId: string, window: TrainingStatusWindow,
): Promise<JsonObject> => {
  const from = statusNotesFrom(window);
  const { data, error } = await notesQuery(client, userId, EMBEDDED_NOTE_LIMIT)
    .is('exercise_definition_id', null).is('session_id', null).is('set_id', null)
    .is('activity_source', null).is('activity_external_id', null).gte('noted_on', from).returns<NoteRow[]>();
  throwDatabaseError(error);
  const rows = data ?? [];
  return {
    from,
    notes: await projectNotes(client, userId, rows.slice(0, EMBEDDED_NOTE_LIMIT)),
    complete: rows.length <= EMBEDDED_NOTE_LIMIT,
  };
};

/**
 * The note RPCs' errors. `NOT_FOUND` from `add_note` is its exercise, a
 * reference like a plan's (`400`); from `remove_note` it is the note itself.
 */
const throwNoteWriteError = (error: { message?: string } | null, operation: 'add' | 'remove'): void => {
  if (!error) return;
  const message = error.message ?? '';
  if (message.includes('IDEMPOTENCY_CONFLICT')) {
    throw new ApiError(409, 'IDEMPOTENCY_CONFLICT', 'This idempotency key was used with a different payload.');
  }
  if (message.includes('EXERCISE_DELETED')) {
    throw new ApiError(409, 'EXERCISE_DELETED', 'The exercise is deleted. Restore it before adding a note to it.');
  }
  if (message.includes('NOT_FOUND') && operation === 'add') {
    throw new ApiError(400, 'FOREIGN_RESOURCE_REFERENCE', 'The note target is not one of the person’s available resources. Read its id before adding a note.');
  }
  if (message.includes('NOT_FOUND')) throw new ApiError(404, 'NOT_FOUND', 'Note not found.');
  if (message.includes('INVALID_ARGUMENT')) {
    throw new ApiError(400, 'INVALID_ARGUMENT', 'The request could not be accepted.');
  }
  throwDatabaseError(error);
};

/** `add_note` and `remove_note`; the receipt makes a retry with the same key and body replay the first result. */
const writeNote = async (
  client: SupabaseClient,
  agent: AuthenticatedAgent,
  request: Request,
  noteId: string | null,
): Promise<JsonObject> => {
  const idempotencyKey = readIdempotencyKey(request);
  const body = await readJsonBody(request);
  const identity = { p_owner: agent.userId, p_client_id: agent.clientId, p_idempotency_key: idempotencyKey };
  if (noteId !== null) {
    const remove = asNoteInput(() => normalizeNoteRemove(body, noteId));
    const { data, error } = await client.schema('app_public').rpc('agent_remove_note', {
      ...identity, p_payload_sha256: await sha256Hex(JSON.stringify(remove)), p_note_id: remove.note_id,
    });
    throwNoteWriteError(error, 'remove');
    return data as JsonObject;
  }
  const today = noteToday(new Date(), await loadProfileTimeZone(client, agent.userId));
  const add = asNoteInput(() => normalizeNoteAdd(body, today));
  const { data, error } = await client.schema('app_public').rpc('agent_add_note', {
    ...identity, p_payload_sha256: await sha256Hex(JSON.stringify(add.hashed)), p_note: add.note,
  });
  throwNoteWriteError(error, 'add');
  const result = data as JsonObject;
  const note = result.note as JsonObject | undefined;
  // The RPC stores `created_at` as epoch ms; the API speaks ISO 8601.
  return note && typeof note.created_at === 'number'
    ? { ...result, note: { ...note, created_at: new Date(note.created_at).toISOString(),
      target_started_at: typeof note.target_started_at === 'number' ? new Date(note.target_started_at).toISOString() : null } }
    : result;
};

/** The note id of a `POST /v1/agent/notes/{id}/remove` path, or null for another path. */
const noteRemoveId = (path: string): string | null => {
  const match = NOTE_REMOVE_PATH.exec(path);
  if (!match) return null;
  try {
    return decodeURIComponent(match[1]);
  } catch {
    throw new ApiError(400, 'INVALID_ARGUMENT', 'note_id is invalid.');
  }
};

const asInjuryInput = <T>(fn: () => T): T => {
  try {
    return fn();
  } catch (error) {
    if (error instanceof InjuryInputError) {
      throw new ApiError(error.status, error.code, error.message);
    }
    throw error;
  }
};

const projectInjuryDates = (injury: JsonObject): JsonObject => {
  const projected = { ...injury };
  for (const key of ['started_at', 'resolved_at', 'created_at', 'updated_at']) {
    if (key in projected) {
      const val = projected[key];
      if (typeof val === 'number') {
        projected[key] = new Date(val).toISOString();
      }
    }
  }
  return projected;
};

const listInjuries = async (
  client: SupabaseClient,
  userId: string,
  url: URL,
): Promise<JsonObject> => {
  const parsed = asInjuryInput(() => parseInjuryQuery(url));
  const limit = parseBoundedInteger(
    url.searchParams.get('limit'),
    DEFAULT_INJURY_LIMIT,
    1,
    MAX_INJURY_LIMIT,
    'limit',
  );
  const rawCursor = decodeCursor(url.searchParams.get('cursor'), 'injury');
  const cursor = rawCursor ? asInjuryInput(() => injuryCursorFrom(rawCursor)) : null;

  let query = client.schema('app_public').from('injuries')
    .select(INJURY_COLUMNS)
    .eq('owner_user_id', userId)
    .is('deleted_at', null);

  if (parsed.status !== null) {
    query = query.eq('status', parsed.status);
  } else if (!parsed.include_resolved) {
    query = query.neq('status', 'resolved');
  }

  if (cursor) {
    query = query.or(injuryKeysetFilter(cursor));
  }

  query = query.order('started_at', { ascending: false }).order('id', { ascending: false }).limit(limit + 1);

  const { data, error } = await query.returns<InjuryRow[]>();
  throwDatabaseError(error);

  const rows = data ?? [];
  const page = rows.slice(0, limit);
  const last = page[page.length - 1];

  const muscleIds = injuryMuscleIds(page);
  let muscleNames = new Map<string, string>();
  if (muscleIds.length > 0) {
    const { data: muscles, error: muscleError } = await client.schema('app_public')
      .from('muscle_groups')
      .select('id,display_name')
      .eq('owner_user_id', userId)
      .in('id', muscleIds)
      .returns<Array<{ display_name: string; id: string }>>();
    throwDatabaseError(muscleError);
    muscleNames = new Map((muscles ?? []).map((m) => [m.id, m.display_name]));
  }

  return {
    injuries: page.map((row) => projectInjury(row, muscleNames)),
    next_cursor: rows.length > limit && last ? encodeCursor(injuryCursorOf(last)) : null,
  };
};

const throwInjuryWriteError = (
  error: { message?: string } | null,
  operation: 'log' | 'update',
): void => {
  if (!error) return;
  const message = error.message ?? '';
  if (message.includes('IDEMPOTENCY_CONFLICT')) {
    throw new ApiError(409, 'IDEMPOTENCY_CONFLICT', 'This key already names a different operation payload.');
  }
  if (message.includes('INVALID_ANATOMY_REFERENCE')) {
    throw new ApiError(400, 'INVALID_ANATOMY_REFERENCE', 'Referenced muscle group was not found.');
  }
  if (message.includes('NOT_FOUND')) {
    throw new ApiError(404, 'INJURY_NOT_FOUND', 'Injury not found.');
  }
  if (message.includes('INVALID_ARGUMENT')) {
    throw new ApiError(400, 'INVALID_ARGUMENT', 'The request could not be accepted.');
  }
  throwDatabaseError(error);
};

const writeInjuryLog = async (
  client: SupabaseClient,
  agent: AuthenticatedAgent,
  request: Request,
): Promise<JsonObject> => {
  const idempotencyKey = readIdempotencyKey(request);
  const body = await readJsonBody(request);
  const add = asInjuryInput(() => normalizeInjuryAdd(body));
  const identity = { p_owner: agent.userId, p_client_id: agent.clientId, p_idempotency_key: idempotencyKey };
  const { data, error } = await client.schema('app_public').rpc('agent_log_injury', {
    ...identity,
    p_payload_sha256: await sha256Hex(JSON.stringify(add.hashed)),
    p_injury: add.injury,
  });
  throwInjuryWriteError(error, 'log');
  const result = data as JsonObject;
  const injury = result.injury as JsonObject | undefined;
  return injury ? { ...result, injury: projectInjuryDates(injury) } : result;
};

const writeInjuryUpdate = async (
  client: SupabaseClient,
  agent: AuthenticatedAgent,
  request: Request,
  injuryId: string,
): Promise<JsonObject> => {
  const idempotencyKey = readIdempotencyKey(request);
  const body = await readJsonBody(request);
  const update = asInjuryInput(() => normalizeInjuryUpdate(body, injuryId));
  const identity = { p_owner: agent.userId, p_client_id: agent.clientId, p_idempotency_key: idempotencyKey };
  const { data, error } = await client.schema('app_public').rpc('agent_update_injury_status', {
    ...identity,
    p_payload_sha256: await sha256Hex(
      JSON.stringify({ injury_id: update.injury_id, changes: update.changes }),
    ),
    p_injury_id: update.injury_id,
    p_changes: update.changes,
  });
  throwInjuryWriteError(error, 'update');
  const result = data as JsonObject;
  const injury = result.injury as JsonObject | undefined;
  return injury ? { ...result, injury: projectInjuryDates(injury) } : result;
};

const getTrainingStatus = async (
  client: SupabaseClient,
  userId: string,
  url: URL,
  bodyweightCalculationsEnabled: boolean,
): Promise<JsonObject> => {
  rejectUnexpectedQuery(url, new Set());
  const now = new Date();
  const [profile, settings, muscles] = await Promise.all([
    client.schema('app_public').from('user_profiles').select('time_zone').eq('id', userId)
      .maybeSingle<{ time_zone: string | null }>(),
    client.schema('app_public').from('user_settings')
      .select('weekly_working_set_target,muscle_target_mode,muscle_target_overrides,muscle_targets,combined_muscles,count_secondary_muscles,volume_primary_only,client_updated_at_ms')
      .eq('owner_user_id', userId).eq('id', 'settings').is('deleted_at', null).maybeSingle<StatusSettingsRow>(),
    client.schema('app_public').from('muscle_groups')
      .select('id,display_name,family_name,sort_order,report_group,tracked').eq('owner_user_id', userId)
      .is('deleted_at', null).order('sort_order').order('id').limit(STATUS_MAX_MUSCLES)
      .returns<StatusMuscleRow[]>(),
  ]);
  throwDatabaseError(profile.error);
  throwDatabaseError(settings.error);
  throwDatabaseError(muscles.error);
  const timeZone = resolveStatusTimeZone(profile.data?.time_zone);

  // A margin past 56 days: the builder keeps the sessions inside the profile's calendar window.
  const { data: recent, error: recentError } = await client.schema('app_public').from('sessions')
    .select('id,completed_at').eq('owner_user_id', userId).eq('status', 'completed').is('deleted_at', null)
    .gte('completed_at', now.getTime() - (STATUS_READ_DAYS + 2) * DAY_MS)
    .order('completed_at', { ascending: false }).order('id').limit(STATUS_MAX_SESSIONS + 1)
    .returns<Array<{ id: string; completed_at: number }>>();
  throwDatabaseError(recentError);
  const sessions = await attachSessionWeightContexts(
    client, userId, (recent ?? []).slice(0, STATUS_MAX_SESSIONS), bodyweightCalculationsEnabled,
  );
  const blocks = await loadStatusBlocks(client, userId, sessions.map((row) => row.id));
  const exerciseIds = [...new Set(blocks.rows.flatMap((block) => block.exercise_definition_id ? [block.exercise_definition_id] : []))];
  const [sets, definitions, mappings] = await Promise.all([
    loadStatusSets(client, userId, blocks.rows.map((row) => row.id)),
    loadStatusDefinitions(client, userId, exerciseIds),
    loadStatusMappings(client, userId, exerciseIds),
  ]);
  const training: StatusTraining = { sessions, blocks: blocks.rows, sets: sets.rows };
  const window = trainingStatusWindow(now, timeZone);
  const favourites = rankFavouriteExercises(training, definitions, bodyweightCalculationsEnabled, window, timeZone);
  const [history, cardio, notes] = await Promise.all([
    loadFavouriteHistory(client, userId, favourites.map((favourite) => favourite.exerciseId), bodyweightCalculationsEnabled),
    loadStatusCardio(client, userId, now, window, timeZone),
    loadStatusNotes(client, userId, window),
  ]);
  const status = buildTrainingStatus({
    now, timeZone,
    settings: settings.data,
    muscleRows: muscles.data ?? [],
    mappings: mappings.rows,
    training,
    definitions,
    favourites,
    history: history.training,
    historyTruncated: history.truncated,
    calculationsEnabled: bodyweightCalculationsEnabled,
    complete: statusReadComplete({
      sessionsRead: recent?.length ?? 0, maxSessions: STATUS_MAX_SESSIONS,
      musclesRead: muscles.data?.length ?? 0, maxMuscles: STATUS_MAX_MUSCLES,
      truncatedReads: [blocks, sets, mappings],
    }),
  });
  return { ...status, cardio, general_notes: notes };
};

const getWorkoutDetail = async (
  client: SupabaseClient,
  userId: string,
  sessionId: string,
  url: URL,
  bodyweightCalculationsEnabled: boolean,
): Promise<JsonObject> => {
  rejectUnexpectedQuery(url, new Set(['limit', 'cursor']));
  if (sessionId.length === 0 || sessionId.length > 200) {
    throw new ApiError(400, 'INVALID_ARGUMENT', 'session_id is invalid.');
  }
  const limit = parseBoundedInteger(
    url.searchParams.get('limit'),
    DEFAULT_SET_LIMIT,
    1,
    MAX_SET_LIMIT,
    'limit',
  );
  const cursor = decodeCursor(url.searchParams.get('cursor'), 'workout_detail');

  const { data: sessionData, error: sessionError } = await client
    .schema('app_public')
    .from('sessions')
    .select(SESSION_COLUMNS)
    .eq('owner_user_id', userId)
    .eq('id', sessionId)
    .eq('status', 'completed')
    .is('deleted_at', null)
    .not('completed_at', 'is', null)
    .maybeSingle<SessionRow>();
  throwDatabaseError(sessionError);
  if (!sessionData) {
    throw new ApiError(404, 'NOT_FOUND', 'Workout not found.');
  }

  const [sessionWithContext] = await attachSessionWeightContexts(
    client,
    userId,
    [sessionData],
    bodyweightCalculationsEnabled,
  );

  const { data: blocks, error: blockError } = await client
    .schema('app_public')
    .from('session_exercises')
    .select('id,session_id,exercise_definition_id,order_index,name,machine_name')
    .eq('owner_user_id', userId)
    .eq('session_id', sessionId)
    .is('deleted_at', null)
    .order('order_index')
    .order('id')
    .limit(500)
    .returns<SessionExerciseRow[]>();
  throwDatabaseError(blockError);
  const workoutBlocks = blocks ?? [];

  const [setResult, definitionsById] = await Promise.all([
    loadSetsByBlock(client, userId, workoutBlocks.map((b) => b.id)),
    loadDefinitionsById(
      client,
      userId,
      workoutBlocks.flatMap((b) => (b.exercise_definition_id ? [b.exercise_definition_id] : [])),
    ),
  ]);

  const gymName = sessionWithContext.gym_id
    ? (
      await client
        .schema('app_public')
        .from('gyms')
        .select('name')
        .eq('owner_user_id', userId)
        .eq('id', sessionWithContext.gym_id)
        .maybeSingle<{ name: string }>()
    ).data?.name ?? null
    : null;

  const setsByBlock = new Map<string, SetRow[]>();
  for (const set of setResult.rows) {
    const bucket = setsByBlock.get(set.session_exercise_id) ?? [];
    bucket.push(set);
    setsByBlock.set(set.session_exercise_id, bucket);
  }

  const projections = workoutBlocks.map((block) =>
    projectTrainingSets(
      setsByBlock.get(block.id) ?? [],
      definitionsById.get(block.exercise_definition_id ?? '') ?? null,
      sessionWithContext,
      bodyweightCalculationsEnabled,
    )
  );
  const coverage = summarizeTrainingVolume(projections);
  const usesBodyweightContext = projections.some((row) => row.usesBodyweightContext);

  type WorkoutDetailSortableSet = {
    setPayload: ReturnType<typeof projectTrainingSets>['sets'][number];
    block: SessionExerciseRow;
    setOrder: number;
  };

  const allDetailSets: WorkoutDetailSortableSet[] = [];
  workoutBlocks.forEach((block, index) => {
    const proj = projections[index];
    for (const setPayload of proj.sets) {
      allDetailSets.push({
        setPayload,
        block,
        setOrder: setPayload.order_index,
      });
    }
  });

  allDetailSets.sort((a, b) => {
    if (a.block.order_index !== b.block.order_index) {
      return a.block.order_index - b.block.order_index;
    }
    if (a.setOrder !== b.setOrder) {
      return a.setOrder - b.setOrder;
    }
    return a.setPayload.id.localeCompare(b.setPayload.id);
  });

  let filteredDetailSets = allDetailSets;
  if (cursor) {
    if (
      typeof cursor.exercise_order !== 'number' ||
      typeof cursor.set_order !== 'number' ||
      typeof cursor.set_id !== 'string'
    ) {
      throw new ApiError(400, 'INVALID_CURSOR', 'Cursor is invalid.');
    }
    filteredDetailSets = allDetailSets.filter((item) => {
      if (item.block.order_index > cursor.exercise_order) return true;
      if (item.block.order_index < cursor.exercise_order) return false;
      if (item.setOrder > cursor.set_order) return true;
      if (item.setOrder < cursor.set_order) return false;
      return item.setPayload.id.localeCompare(cursor.set_id) > 0;
    });
  }

  const hasMore = filteredDetailSets.length > limit;
  const pagedDetailSets = filteredDetailSets.slice(0, limit);
  const lastDetailSet = pagedDetailSets[pagedDetailSets.length - 1];
  const notes = await loadWorkoutNotes(client, userId, sessionId, pagedDetailSets.map(item => item.setPayload.id));

  return {
    metric_revision: METRIC_REVISION,
    workout: {
      ...notes,
      id: sessionWithContext.id,
      started_at: toIsoTimestamp(sessionWithContext.started_at),
      completed_at: toIsoTimestamp(sessionWithContext.completed_at),
      duration_seconds: sessionWithContext.duration_sec,
      gym: sessionWithContext.gym_id
        ? { id: sessionWithContext.gym_id, name: gymName }
        : null,
      exercise_count: projections.filter((row) => row.workingSetCount > 0).length,
      completed_set_count: projections.reduce((count, row) => count + row.workingSetCount, 0),
      ...(usesBodyweightContext ? { session_body_weight: sessionWeightPayload(sessionWithContext) } : {}),
      total_volume: volumePayload(coverage, setResult.truncated),
      exercises: workoutBlocks.map((block, index) => ({
        id: block.id,
        exercise_id: block.exercise_definition_id,
        name: block.name,
        equipment: block.machine_name,
        set_count: projections[index].workingSetCount,
        ...(definitionsById.has(block.exercise_definition_id ?? '')
          ? exerciseLoadPayload(
            definitionsById.get(block.exercise_definition_id ?? '')!,
            bodyweightCalculationsEnabled,
          )
          : {}),
        volume: volumePayload(projections[index].volumeCoverage, setResult.truncated),
      })),
      sets: pagedDetailSets.map((item) => ({
        ...item.setPayload,
        exercise_id: item.block.exercise_definition_id,
        exercise_name: item.block.name,
        exercise_order: item.block.order_index,
        equipment: item.block.machine_name,
      })),
      next_cursor: hasMore && lastDetailSet
        ? encodeCursor({
          kind: 'workout_detail',
          exercise_order: lastDetailSet.block.order_index,
          set_order: lastDetailSet.setOrder,
          set_id: lastDetailSet.setPayload.id,
        })
        : null,
      truncated: setResult.truncated,
    },
  };
};

const rejectIdentityBody = (value: unknown, depth = 0): void => {
  if (depth > 8 || typeof value !== 'object' || value === null) return;
  if (Array.isArray(value)) {
    for (const entry of value) rejectIdentityBody(entry, depth + 1);
    return;
  }
  for (const [key, entry] of Object.entries(value as JsonObject)) {
    const normalized = key.toLowerCase().replace(/[^a-z0-9]/g, '');
    if (normalized === 'userid' || normalized === 'owneruserid' || normalized === 'ownerid') {
      throw new ApiError(400, 'INVALID_ARGUMENT', 'User identity is derived from the token.');
    }
    rejectIdentityBody(entry, depth + 1);
  }
};

const readJsonBody = async (request: Request): Promise<JsonObject> => {
  const contentType = (request.headers.get('content-type') ?? '').trim().toLowerCase();
  if (!contentType.startsWith('application/json')) {
    throw new ApiError(400, 'INVALID_ARGUMENT', 'Content-Type must be application/json.');
  }
  const text = await request.text();
  if (text.length === 0) {
    throw new ApiError(400, 'INVALID_ARGUMENT', 'A JSON request body is required.');
  }
  if (new TextEncoder().encode(text).byteLength > MAX_REQUEST_BYTES) {
    throw new ApiError(413, 'REQUEST_TOO_LARGE', 'The request body is too large.');
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new ApiError(400, 'INVALID_ARGUMENT', 'The request body is not valid JSON.');
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new ApiError(400, 'INVALID_ARGUMENT', 'The request body must be a JSON object.');
  }
  const body = parsed as JsonObject;
  rejectIdentityBody(body);
  return body;
};

const loadPlanPermission = async (
  client: SupabaseClient,
  agent: AuthenticatedAgent,
  requireEdit = false,
): Promise<void> => {
  const { data, error } = await client
    .from('agent_plan_permissions')
    .select('plan_access_enabled,plan_edit_enabled,granted_at')
    .eq('owner_user_id', agent.userId)
    .eq('client_id', agent.clientId)
    .maybeSingle<{ granted_at: string | null; plan_access_enabled: boolean; plan_edit_enabled: boolean }>();
  throwDatabaseError(error);
  const liveGrant = Date.parse(agent.grantedAt);
  const storedGrant = typeof data?.granted_at === 'string' ? Date.parse(data.granted_at) : Number.NaN;
  const grantValid = Number.isFinite(liveGrant)
    && Number.isFinite(storedGrant)
    && liveGrant === storedGrant;
  if (!grantValid || data?.plan_access_enabled !== true) {
    throw new ApiError(
      403,
      'PLAN_PERMISSION_REQUIRED',
      'Write access is not enabled for this coach. The person can turn it on in BoGa under Connected Agents.',
    );
  }
  if (requireEdit && data?.plan_edit_enabled !== true) {
    throw new ApiError(
      403,
      'PLAN_EDIT_PERMISSION_REQUIRED',
      'Plan edit access is not enabled for this coach. The person can turn it on in BoGa under Connected Agents.',
    );
  }
};

const loadInjuryPermission = async (
  client: SupabaseClient,
  agent: AuthenticatedAgent,
): Promise<void> => {
  const { data, error } = await client
    .from('agent_plan_permissions')
    .select('plan_access_enabled,granted_at')
    .eq('owner_user_id', agent.userId)
    .eq('client_id', agent.clientId)
    .maybeSingle<{ granted_at: string | null; plan_access_enabled: boolean }>();
  throwDatabaseError(error);
  const liveGrant = Date.parse(agent.grantedAt);
  const storedGrant = typeof data?.granted_at === 'string' ? Date.parse(data.granted_at) : Number.NaN;
  const allowed = data?.plan_access_enabled === true
    && Number.isFinite(liveGrant)
    && Number.isFinite(storedGrant)
    && liveGrant === storedGrant;
  if (!allowed) {
    throw new ApiError(
      403,
      'INJURY_PERMISSION_REQUIRED',
      'Write access is not enabled for this coach. The person can turn it on in BoGa under Connected Agents.',
    );
  }
};

const sha256Hex = async (value: string): Promise<string> => {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
};

const workoutOperationFor = (path: string): WorkoutOperation | null => {
  const operations: Record<string, WorkoutOperation> = {
    '/v1/agent/workouts/create': 'create_workout',
    '/v1/agent/workouts/start': 'start_workout',
    '/v1/agent/workouts/log-sets': 'log_sets',
    '/v1/agent/workouts/update-set': 'update_set',
    '/v1/agent/workouts/delete-set': 'delete_set',
    '/v1/agent/workouts/finish': 'finish_workout',
  };
  return operations[path] ?? null;
};

const throwWorkoutError = (error: { message?: string } | null): void => {
  if (!error) return;
  const errors: Record<string, [number, string]> = {
    WORKOUT_PERMISSION_REQUIRED: [403, 'Workout logging is not enabled for this coach.'],
    WORKOUT_CONTROL_REQUIRED: [409, 'You no longer control this session. Read get_active_workout for its current controller. For an active workout the person may choose Let AI log this session in BoGa. Released or taken-over completed history must be edited in BoGa. Do not retry writes or reclaim control automatically.'],
    NOT_FOUND: [404, 'Workout, exercise block or set not found.'],
    FOREIGN_RESOURCE_REFERENCE: [400, 'Use an exercise or gym from the person\'s current library.'],
    ACTIVE_WORKOUT_CONFLICT: [409, 'A server-visible workout is already active. Read active workouts and choose one explicitly.'],
    WORKOUT_NOT_ACTIVE: [409, 'This workout is finished or deleted. Read its current state before continuing.'],
    WORKOUT_REQUIRES_APP: [409, 'This workout contains authored-plan work. Continue it in BoGa; chat logging supports ad-hoc workouts.'],
    AMBIGUOUS_EXERCISE_BLOCK: [409, 'This exercise appears more than once. Read the workout and choose a session_exercise_id.'],
    REVISION_CONFLICT: [409, 'The workout changed. Read its current state and confirm the intended change before retrying with a fresh key.'],
    IDEMPOTENCY_CONFLICT: [409, 'This key already names a different operation payload.'],
    INVALID_ARGUMENT: [400, 'The workout request is invalid.'],
  };
  for (const [code, [status, message]] of Object.entries(errors)) {
    if (error.message?.startsWith(code)) throw new ApiError(status, code, message);
  }
  throwDatabaseError(error);
};

const projectWorkoutTimes = (result: JsonObject): JsonObject => {
  const header = (row: JsonObject): JsonObject => {
    const projected = { ...row };
    for (const key of ['started_at', 'completed_at', 'deleted_at']) {
      if (key in projected) projected[key] = toIsoTimestamp(projected[key] as number | null);
    }
    return projected;
  };
  return {
    ...header(result),
    ...(result.workout ? { workout: header(result.workout as JsonObject) } : {}),
    ...(Array.isArray(result.workouts) ? { workouts: result.workouts.map(row => header(row as JsonObject)) } : {}),
  };
};

const workoutRequest = async (
  client: SupabaseClient, agent: AuthenticatedAgent, request: Request, operation: WorkoutOperation | null,
): Promise<JsonObject> => {
  const identity = { p_owner: agent.userId, p_client_id: agent.clientId, p_granted_at: agent.grantedAt };
  let rpc: string;
  let args: JsonObject;
  if (operation) {
    if (request.method !== 'POST') throw new ApiError(405, 'METHOD_NOT_ALLOWED', 'Use POST.');
    enforceRateLimit(workoutWriteRateWindows, agent, WRITE_RATE_LIMIT_REQUESTS);
    const idempotencyKey = readIdempotencyKey(request);
    let input: JsonObject;
    try {
      input = normalizeWorkoutInput(operation, await readJsonBody(request));
    } catch (error) {
      if (error instanceof WorkoutInputError) throw new ApiError(400, 'INVALID_ARGUMENT', error.message);
      throw error;
    }
    rpc = 'agent_workout_mutate';
    args = { p_operation: operation, p_input: input, p_idempotency_key: idempotencyKey,
      p_payload_sha256: await sha256Hex(JSON.stringify(input)) };
  } else {
    if (request.method !== 'GET') throw new ApiError(405, 'METHOD_NOT_ALLOWED', 'Use GET.');
    const url = new URL(request.url);
    rejectUnexpectedQuery(url, new Set(['session_id', 'cursor', 'limit', 'revision']));
    rpc = 'agent_workout_read';
    args = {
      p_session_id: parseOptionalText(url.searchParams.get('session_id'), 200, 'session_id'),
      p_after: parseOptionalText(url.searchParams.get('cursor'), 202, 'cursor'),
      p_limit: parseBoundedInteger(url.searchParams.get('limit'), 50, 1, 100, 'limit'),
      p_revision: parseOptionalText(url.searchParams.get('revision'), 32, 'revision'),
    };
  }
  const { data, error } = await client.schema('app_public').rpc(rpc, { ...identity, ...args });
  throwWorkoutError(error);
  return projectWorkoutTimes(data as JsonObject);
};

const readIdempotencyKey = (request: Request): string => {
  const key = (request.headers.get('idempotency-key') ?? '').trim();
  if (key.length < 1 || key.length > MAX_IDEMPOTENCY_KEY_LENGTH || !/^[\x21-\x7e]+$/.test(key)) {
    throw new ApiError(400, 'INVALID_ARGUMENT', 'A valid Idempotency-Key header is required.');
  }
  return key;
};

const asObject = (value: unknown, label: string): JsonObject => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new ApiError(400, 'INVALID_ARGUMENT', `${label} must be an object.`);
  }
  return value as JsonObject;
};

const readRequiredTitle = (value: unknown, label: string): string => {
  if (typeof value !== 'string') {
    throw new ApiError(400, 'INVALID_ARGUMENT', `${label} is required.`);
  }
  const trimmed = value.trim().replace(/\s+/g, ' ');
  if (trimmed.length < 1 || trimmed.length > MAX_TITLE_LENGTH) {
    throw new ApiError(400, 'INVALID_ARGUMENT', `${label} must be 1 to ${MAX_TITLE_LENGTH} characters.`);
  }
  return trimmed;
};

const readOptionalText = (value: unknown, maximum: number, label: string): string | null => {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') {
    throw new ApiError(400, 'INVALID_ARGUMENT', `${label} must be text.`);
  }
  const trimmed = value.trim();
  if (trimmed.length === 0) return null;
  if (trimmed.length > maximum) {
    throw new ApiError(400, 'INVALID_ARGUMENT', `${label} is too long.`);
  }
  return trimmed;
};

const readOptionalEpochMs = (value: unknown, label: string): number | null => {
  if (value === undefined || value === null) return null;
  if (
    typeof value !== 'number' ||
    !Number.isSafeInteger(value) ||
    value < ISO_DATE_MIN_MS ||
    value > ISO_DATE_MAX_MS
  ) {
    throw new ApiError(400, 'INVALID_ARGUMENT', `${label} must be an epoch-millisecond integer.`);
  }
  return value;
};

const normalizePlanInput = (value: unknown): JsonObject => {
  const input = asObject(value, 'plan');
  const title = readRequiredTitle(input.title, 'title');
  const gymId = readOptionalText(input.gym_id, 200, 'gym_id');
  const scheduledFor = readOptionalEpochMs(input.scheduled_for, 'scheduled_for');
  const exercisesRaw = input.exercises;
  if (!Array.isArray(exercisesRaw) || exercisesRaw.length < 1 || exercisesRaw.length > MAX_PLAN_BLOCKS) {
    throw new ApiError(400, 'INVALID_ARGUMENT', `exercises must contain 1 to ${MAX_PLAN_BLOCKS} blocks.`);
  }
  const exercises = exercisesRaw.map((entry, index) => {
    const block = asObject(entry, `exercises[${index}]`);
    const name = readRequiredTitle(block.name, `exercises[${index}].name`);
    const exerciseDefinitionId = readOptionalText(
      block.exercise_definition_id,
      200,
      `exercises[${index}].exercise_definition_id`,
    );
    const setsRaw = block.sets;
    if (!Array.isArray(setsRaw) || setsRaw.length < 1 || setsRaw.length > MAX_PLAN_SETS) {
      throw new ApiError(400, 'INVALID_ARGUMENT', `exercises[${index}].sets must contain 1 to ${MAX_PLAN_SETS} sets.`);
    }
    const sets = setsRaw.map((setEntry, setIndex) => {
      try {
        const set = normalizeSetInput(setEntry, `exercises[${index}].sets[${setIndex}]`);
        return {
          target_reps: set.target_reps,
          ...(set.recording_mode === 'hold' ? { recording_mode: 'hold', target_duration_sec: set.target_duration_sec } : {}),
          target_weight_value: set.target_weight_value ?? null,
          target_set_type: set.target_set_type ?? null,
        };
      } catch (error) {
        if (error instanceof PlanEditError) throw new ApiError(400, 'INVALID_ARGUMENT', error.message);
        throw error;
      }
    });
    return { exercise_definition_id: exerciseDefinitionId, name, sets };
  });
  return { title, gym_id: gymId, scheduled_for: scheduledFor, exercises };
};

const normalizeProgrammeInput = (value: JsonObject): JsonObject => {
  const name = readRequiredTitle(value.name, 'name');
  const description = readOptionalText(value.description, MAX_DESCRIPTION_LENGTH, 'description');
  const plansRaw = value.plans;
  if (!Array.isArray(plansRaw) || plansRaw.length < MIN_PROGRAMME_PLANS || plansRaw.length > MAX_PROGRAMME_PLANS) {
    throw new ApiError(
      400,
      'INVALID_ARGUMENT',
      `plans must contain ${MIN_PROGRAMME_PLANS} to ${MAX_PROGRAMME_PLANS} sessions.`,
    );
  }
  const plans = plansRaw.map((entry) => normalizePlanInput(entry));
  return { name, description, plans };
};

const throwPlanWriteError = (error: { message?: string } | null): void => {
  if (!error) return;
  const message = error.message ?? '';
  if (message.includes('IDEMPOTENCY_CONFLICT')) {
    throw new ApiError(409, 'IDEMPOTENCY_CONFLICT', 'This idempotency key was used with a different payload.');
  }
  if (message.includes('FOREIGN_RESOURCE_REFERENCE')) {
    throw new ApiError(400, 'FOREIGN_RESOURCE_REFERENCE', 'A referenced exercise or gym is not available.');
  }
  if (message.includes('INVALID_ARGUMENT')) {
    throw new ApiError(400, 'INVALID_ARGUMENT', 'The request could not be accepted.');
  }
  throwDatabaseError(error);
};

const throwPlanEditError = (error: { message?: string } | null): void => {
  if (!error) return;
  const message = error.message ?? '';
  if (message.includes('PLAN_CONCURRENT_MODIFICATION')) {
    throw new ApiError(
      409,
      'PLAN_CONCURRENT_MODIFICATION',
      'The plan or programme has been modified since it was read. Read the latest state and retry.',
    );
  }
  if (message.includes('IDEMPOTENCY_CONFLICT')) {
    throw new ApiError(409, 'IDEMPOTENCY_CONFLICT', 'This idempotency key was used with a different payload.');
  }
  if (message.includes('IMMUTABLE_BLOCK_MUTATION')) {
    throw new ApiError(
      400,
      'IMMUTABLE_BLOCK_MUTATION',
      'Cannot modify or delete an already attached or resolved block.',
    );
  }
  if (message.includes('FOREIGN_RESOURCE_REFERENCE')) {
    throw new ApiError(
      400,
      'FOREIGN_RESOURCE_REFERENCE',
      'A referenced exercise, gym, or plan is not available.',
    );
  }
  if (message.includes('INVALID_ARGUMENT')) {
    throw new ApiError(400, 'INVALID_ARGUMENT', 'The request could not be accepted.');
  }
  throwDatabaseError(error);
};

const formatGraphVersion = (value: unknown): string | null => {
  if (typeof value !== 'string' || value.length === 0) return null;
  return value.replace(/\+00:?00$/, 'Z');
};

const parseOptionalBoolean = (raw: string | null, fallback: boolean, label: string): boolean => {
  if (raw === null || raw === '') return fallback;
  if (raw === 'true' || raw === '1') return true;
  if (raw === 'false' || raw === '0') return false;
  throw new ApiError(400, 'INVALID_ARGUMENT', `${label} must be true or false.`);
};

type PlanRow = {
  graph_version?: string | null;
  gym_id: string | null;
  id: string;
  programme_id: string | null;
  programme_order_index: number | null;
  provenance: string;
  scheduled_for: number | null;
  title: string;
};

type PlanBlockRow = {
  exercise_definition_id: string | null;
  id: string;
  name: string;
  order_index: number;
  progress_status: string;
  resolved_at: number | null;
  session_plan_id: string;
};

type PlanSetRow = {
  id: string;
  order_index: number;
  session_plan_exercise_id: string;
  target_reps: number | null;
  recording_mode: 'reps' | 'hold';
  target_duration_sec: number | null;
  target_set_type: string | null;
  target_weight_value: string | null;
};

const createSessionPlan = async (
  client: SupabaseClient,
  agent: AuthenticatedAgent,
  request: Request,
  body: JsonObject,
): Promise<JsonObject> => {
  const idempotencyKey = readIdempotencyKey(request);
  const plan = normalizePlanInput(body);
  const payloadSha = await sha256Hex(JSON.stringify(plan));
  const { data, error } = await client.schema('app_public').rpc('agent_create_session_plan', {
    p_owner: agent.userId,
    p_client_id: agent.clientId,
    p_idempotency_key: idempotencyKey,
    p_payload_sha256: payloadSha,
    p_plan: plan,
  });
  throwPlanWriteError(error);
  return data as JsonObject;
};

const createTrainingProgramme = async (
  client: SupabaseClient,
  agent: AuthenticatedAgent,
  request: Request,
  body: JsonObject,
): Promise<JsonObject> => {
  const idempotencyKey = readIdempotencyKey(request);
  const programme = normalizeProgrammeInput(body);
  const payloadSha = await sha256Hex(JSON.stringify(programme));
  const { data, error } = await client.schema('app_public').rpc('agent_create_training_programme', {
    p_owner: agent.userId,
    p_client_id: agent.clientId,
    p_idempotency_key: idempotencyKey,
    p_payload_sha256: payloadSha,
    p_programme: programme,
  });
  throwPlanWriteError(error);
  return data as JsonObject;
};

const throwExerciseWriteError = (error: { message?: string } | null): void => {
  if (!error) return;
  const message = error.message ?? '';
  if (message.includes('IDEMPOTENCY_CONFLICT')) {
    throw new ApiError(409, 'IDEMPOTENCY_CONFLICT', 'This idempotency key was used with a different payload.');
  }
  if (message.includes('REVISION_CONFLICT')) {
    throw new ApiError(
      409,
      'REVISION_CONFLICT',
      'The exercise changed since it was read. Search it again and retry with its current revision.',
    );
  }
  if (message.includes('EXERCISE_DELETED')) {
    throw new ApiError(409, 'EXERCISE_DELETED', 'The exercise is deleted. Restore it before editing.');
  }
  if (message.includes('UNKNOWN_MUSCLE')) {
    throw new ApiError(400, 'FOREIGN_RESOURCE_REFERENCE', 'A muscle id is not available. Use list_muscles.');
  }
  if (message.includes('NOT_FOUND')) {
    throw new ApiError(404, 'NOT_FOUND', 'Exercise not found.');
  }
  if (message.includes('INVALID_ARGUMENT')) {
    throw new ApiError(400, 'INVALID_ARGUMENT', 'The request could not be accepted.');
  }
  throwDatabaseError(error);
};

const normalizeExerciseInput = <T>(normalize: () => T): T => {
  try {
    return normalize();
  } catch (error) {
    if (error instanceof ExerciseEditError) {
      throw new ApiError(400, 'INVALID_ARGUMENT', error.message);
    }
    throw error;
  }
};

const throwMuscleTargetsWriteError = (error: { message?: string } | null): void => {
  if (!error) return;
  const message = error.message ?? '';
  if (message.includes('IDEMPOTENCY_CONFLICT')) {
    throw new ApiError(409, 'IDEMPOTENCY_CONFLICT', 'This idempotency key was used with a different payload.');
  }
  if (message.includes('REVISION_CONFLICT')) {
    throw new ApiError(
      409,
      'REVISION_CONFLICT',
      'The targets changed since they were read. Call get_training_status again and retry with targets.revision.',
    );
  }
  if (message.includes('INVALID_ARGUMENT')) {
    throw new ApiError(400, 'INVALID_ARGUMENT', 'The request could not be accepted.');
  }
  throwDatabaseError(error);
};

/**
 * Sets the weekly targets on the settings row. Overrides name muscles the
 * user's setup reports now, read as the app reads it; the RPC merges them into
 * the single target map. A row with no map yet starts from the legacy targets
 * the status shows (`statusSettings`), so the coach builds on what it read.
 */
const setMuscleTargets = async (
  client: SupabaseClient,
  agent: AuthenticatedAgent,
  request: Request,
  body: JsonObject,
): Promise<JsonObject> => {
  const idempotencyKey = readIdempotencyKey(request);
  let write: ReturnType<typeof normalizeMuscleTargetsWrite>;
  try {
    write = normalizeMuscleTargetsWrite(body);
  } catch (error) {
    if (error instanceof MuscleTargetsError) throw new ApiError(400, 'VALIDATION_ERROR', error.message);
    throw error;
  }
  const [{ data: muscles, error: musclesError }, settings] = await Promise.all([
    client.schema('app_public').from('muscle_groups')
      .select('id,display_name,family_name,sort_order,report_group,tracked').eq('owner_user_id', agent.userId)
      .is('deleted_at', null).order('sort_order').order('id').limit(STATUS_MAX_MUSCLES)
      .returns<StatusMuscleRow[]>(),
    readMuscleSetupSettings(client, agent.userId),
  ]);
  throwDatabaseError(musclesError);
  const muscleRows = asMuscleReportRows(muscles ?? []);
  const current = statusSettings(settings, muscleRows);
  const reportedIds = reportedMuscleIds(muscleRows, current.combinedMuscles);
  try {
    checkOverrideIds(write.changes, reportedIds);
  } catch (error) {
    if (error instanceof MuscleTargetsError) throw new ApiError(400, 'VALIDATION_ERROR', error.message);
    throw error;
  }
  const { data, error } = await client.schema('app_public').rpc('agent_set_muscle_targets', {
    p_owner: agent.userId,
    p_client_id: agent.clientId,
    p_idempotency_key: idempotencyKey,
    p_payload_sha256: await sha256Hex(JSON.stringify(write)),
    p_expected_revision: write.expected_revision,
    p_base_targets: current.preferences.muscleTargetOverrides,
    p_changes: write.changes,
  });
  throwMuscleTargetsWriteError(error);
  return data as JsonObject;
};

/** Reads one exercise back in its catalog view, deleted or not, for a write's response. */
const loadCatalogExercise = async (
  client: SupabaseClient,
  userId: string,
  exerciseId: string,
  bodyweightCalculationsEnabled: boolean,
): Promise<JsonObject | null> => {
  const { data, error } = await client
    .schema('app_public')
    .from('exercise_definitions')
    .select(CATALOG_EXERCISE_COLUMNS)
    .eq('owner_user_id', userId)
    .eq('id', exerciseId)
    .maybeSingle<CatalogExerciseRow>();
  throwDatabaseError(error);
  if (!data) return null;
  const [exercise] = await projectCatalogExercises(client, userId, [data], bodyweightCalculationsEnabled);
  return exercise;
};

type ExerciseWrite =
  | { kind: 'create' }
  | { kind: 'update'; exerciseId: string }
  | { kind: 'delete' | 'restore'; exerciseId: string };

const writeExercise = async (
  client: SupabaseClient,
  agent: AuthenticatedAgent,
  request: Request,
  write: ExerciseWrite,
): Promise<JsonObject> => {
  const idempotencyKey = readIdempotencyKey(request);
  const body = await readJsonBody(request);
  let rpc: string;
  let args: JsonObject;
  if (write.kind === 'create') {
    const exercise = normalizeExerciseInput(() => normalizeExerciseCreate(body));
    rpc = 'agent_create_exercise';
    args = { p_exercise: exercise, p_payload_sha256: await sha256Hex(JSON.stringify(exercise)) };
  } else if (write.kind === 'update') {
    const update = normalizeExerciseInput(() => normalizeExerciseUpdate(body));
    rpc = 'agent_update_exercise';
    args = {
      p_exercise_id: write.exerciseId,
      p_expected_revision: update.expected_revision,
      p_changes: update.changes,
      p_payload_sha256: await sha256Hex(JSON.stringify({ id: write.exerciseId, ...update })),
    };
  } else {
    const expectedRevision = normalizeExerciseInput(() => normalizeExerciseRevision(body));
    rpc = 'agent_set_exercise_deleted';
    args = {
      p_exercise_id: write.exerciseId,
      p_expected_revision: expectedRevision,
      p_deleted: write.kind === 'delete',
      p_payload_sha256: await sha256Hex(JSON.stringify({ id: write.exerciseId, expected_revision: expectedRevision })),
    };
  }
  const bodyweightSetting = loadBodyweightCalculationsEnabled(client, agent.userId);
  const { data, error } = await client.schema('app_public').rpc(rpc, {
    p_owner: agent.userId,
    p_client_id: agent.clientId,
    p_idempotency_key: idempotencyKey,
    ...args,
  });
  throwExerciseWriteError(error);
  const result = data as JsonObject;
  const bodyweightCalculationsEnabled = await bodyweightSetting;
  return {
    ...result,
    exercise: await loadCatalogExercise(
      client,
      agent.userId,
      String(result.exercise_id),
      bodyweightCalculationsEnabled,
    ),
  };
};

const decodeExerciseId = (raw: string): string => {
  let exerciseId: string;
  try {
    exerciseId = decodeURIComponent(raw);
  } catch {
    throw new ApiError(400, 'INVALID_ARGUMENT', 'exercise_id is invalid.');
  }
  if (exerciseId.length < 1 || exerciseId.length > 200) {
    throw new ApiError(400, 'INVALID_ARGUMENT', 'exercise_id is invalid.');
  }
  return exerciseId;
};

/** The exercise write a POST path names, or null when it is not one. */
const exerciseWriteFor = (path: string): ExerciseWrite | null => {
  if (path === '/v1/agent/exercises') return { kind: 'create' };
  const match = /^\/v1\/agent\/exercises\/([^/]+)(?:\/(delete|restore))?$/.exec(path);
  if (!match) return null;
  const exerciseId = decodeExerciseId(match[1]);
  if (match[2] === 'delete') return { kind: 'delete', exerciseId };
  if (match[2] === 'restore') return { kind: 'restore', exerciseId };
  return { kind: 'update', exerciseId };
};

const getUpcomingSessionPlans = async (
  client: SupabaseClient,
  agent: AuthenticatedAgent,
  url: URL,
): Promise<JsonObject> => {
  rejectUnexpectedQuery(url, new Set(['limit', 'cursor', 'include_unscheduled']));
  const limit = parseBoundedInteger(url.searchParams.get('limit'), DEFAULT_PLAN_LIMIT, 1, MAX_PLAN_LIMIT, 'limit');
  const includeUnscheduled = parseOptionalBoolean(url.searchParams.get('include_unscheduled'), false, 'include_unscheduled');
  const cursor = decodeCursor(url.searchParams.get('cursor'), 'session_plan');

  let query = client
    .schema('app_public')
    .from('session_plans')
    .select('id,title,scheduled_for,gym_id,provenance,programme_id,programme_order_index,graph_version')
    .eq('owner_user_id', agent.userId)
    .eq('is_routine', false)
    .is('deleted_at', null)
    .order('scheduled_for', { ascending: true, nullsFirst: false })
    .order('id', { ascending: true })
    .limit(limit + 1);

  if (!includeUnscheduled) {
    query = query.gte('scheduled_for', Date.now());
  }
  if (cursor) {
    if (typeof cursor.id !== 'string') {
      throw new ApiError(400, 'INVALID_CURSOR', 'Cursor is invalid.');
    }
    if (cursor.scheduled_for !== null && typeof cursor.scheduled_for !== 'number') {
      throw new ApiError(400, 'INVALID_CURSOR', 'Cursor is invalid.');
    }
    if (cursor.scheduled_for === null) {
      query = query.is('scheduled_for', null).gt('id', cursor.id);
    } else {
      const value = cursor.scheduled_for;
      const base = `scheduled_for.gt.${value},and(scheduled_for.eq.${value},id.gt.${postgrestQuote(cursor.id)})`;
      query = query.or(includeUnscheduled ? `${base},scheduled_for.is.null` : base);
    }
  }

  const { data, error } = await query.returns<PlanRow[]>();
  throwDatabaseError(error);
  const rows = data ?? [];
  const hasMore = rows.length > limit;
  const page = rows.slice(0, limit);
  const planIds = page.map((row) => row.id);

  const blocks: PlanBlockRow[] = [];
  for (const ids of chunk(planIds, 25)) {
    let from = 0;
    const batchPage = 500;
    while (true) {
      const { data: batch, error: blockError } = await client
        .schema('app_public')
        .from('session_plan_exercises')
        .select('id,session_plan_id,exercise_definition_id,order_index,name,progress_status,resolved_at')
        .eq('owner_user_id', agent.userId)
        .is('deleted_at', null)
        .in('session_plan_id', ids)
        .order('order_index')
        .order('id')
        .range(from, from + batchPage - 1)
        .returns<PlanBlockRow[]>();
      throwDatabaseError(blockError);
      const batchRows = batch ?? [];
      blocks.push(...batchRows);
      if (batchRows.length < batchPage) break;
      from += batchPage;
    }
  }

  const blockIds = blocks.map((row) => row.id);
  const sets: PlanSetRow[] = [];
  for (const ids of chunk(blockIds, 50)) {
    let from = 0;
    const batchPage = 500;
    while (true) {
      const { data: batch, error: setError } = await client
        .schema('app_public')
        .from('session_plan_sets')
        .select('id,session_plan_exercise_id,order_index,target_weight_value,target_reps,target_set_type,recording_mode,target_duration_sec')
        .eq('owner_user_id', agent.userId)
        .is('deleted_at', null)
        .in('session_plan_exercise_id', ids)
        .order('order_index')
        .order('id')
        .range(from, from + batchPage - 1)
        .returns<PlanSetRow[]>();
      throwDatabaseError(setError);
      const batchRows = batch ?? [];
      sets.push(...batchRows);
      if (batchRows.length < batchPage) break;
      from += batchPage;
    }
  }

  const attachedBlockIds = new Set<string>();
  for (const ids of chunk(blockIds, 50)) {
    const { data: cards, error: cardError } = await client
      .schema('app_public')
      .from('session_exercises')
      .select('source_plan_exercise_id,session_id')
      .eq('owner_user_id', agent.userId)
      .is('deleted_at', null)
      .is('source_plan_use_id', null)
      .in('source_plan_exercise_id', ids)
      .limit(1000)
      .returns<Array<{ source_plan_exercise_id: string | null; session_id: string }>>();
    throwDatabaseError(cardError);
    const candidateCards = (cards ?? []).filter(
      (c): c is { source_plan_exercise_id: string; session_id: string } =>
        typeof c.source_plan_exercise_id === 'string' && typeof c.session_id === 'string',
    );
    if (candidateCards.length > 0) {
      const sessionIds = uniqueStrings(candidateCards.map((c) => c.session_id), 100);
      const { data: activeSessions, error: activeSessionsError } = await client
        .schema('app_public')
        .from('sessions')
        .select('id')
        .eq('owner_user_id', agent.userId)
        .is('deleted_at', null)
        .in('id', sessionIds)
        .limit(100)
        .returns<Array<{ id: string }>>();
      throwDatabaseError(activeSessionsError);
      const validSessionIds = new Set((activeSessions ?? []).map((s) => s.id));
      for (const card of candidateCards) {
        if (validSessionIds.has(card.session_id)) {
          attachedBlockIds.add(card.source_plan_exercise_id);
        }
      }
    }
  }

  const gymById = await loadGymNames(client, agent.userId, uniqueStrings(page.map((row) => row.gym_id), 50));

  const blocksByPlan = new Map<string, PlanBlockRow[]>();
  for (const block of blocks) {
    const bucket = blocksByPlan.get(block.session_plan_id) ?? [];
    bucket.push(block);
    blocksByPlan.set(block.session_plan_id, bucket);
  }
  const setsByBlock = new Map<string, PlanSetRow[]>();
  for (const set of sets) {
    const bucket = setsByBlock.get(set.session_plan_exercise_id) ?? [];
    bucket.push(set);
    setsByBlock.set(set.session_plan_exercise_id, bucket);
  }

  return {
    plans: page.map((plan) => {
      const planBlocks = blocksByPlan.get(plan.id) ?? [];
      let pendingCount = 0;
      let attachedCount = 0;
      let completedCount = 0;
      let skippedCount = 0;
      for (const block of planBlocks) {
        if (block.progress_status === 'completed') completedCount += 1;
        else if (block.progress_status === 'skipped') skippedCount += 1;
        else if (attachedBlockIds.has(block.id)) attachedCount += 1;
        else pendingCount += 1;
      }
      const unresolved = pendingCount + attachedCount;
      const progress = unresolved === 0 && completedCount + skippedCount > 0
        ? 'completed'
        : attachedCount + completedCount + skippedCount > 0 ? 'in_progress' : 'planned';
      const nextBlock = planBlocks.find(
        (block) => block.progress_status === 'pending' && !attachedBlockIds.has(block.id),
      ) ?? null;
      const blocksTruncated = planBlocks.length > MAX_PLAN_BLOCKS;
      const planVersion = formatGraphVersion(plan.graph_version);
      return {
        id: plan.id,
        title: plan.title,
        scheduled_for: toIsoTimestamp(plan.scheduled_for),
        gym: plan.gym_id
          ? { id: plan.gym_id, name: gymById.get(plan.gym_id) ?? null }
          : null,
        provenance: plan.provenance,
        programme_id: plan.programme_id,
        programme_order_index: plan.programme_order_index,
        progress,
        next_block_id: nextBlock?.id ?? null,
        version: planVersion,
        version_token: planVersion,
        exercises: planBlocks.slice(0, MAX_PLAN_BLOCKS).map((block) => {
          const blockSets = setsByBlock.get(block.id) ?? [];
          return {
            id: block.id,
            exercise_definition_id: block.exercise_definition_id,
            name: block.name,
            order_index: block.order_index,
            progress_status: block.progress_status,
            resolved_at: toIsoTimestamp(block.resolved_at),
            sets: blockSets.slice(0, MAX_PLAN_SETS).map((set) => ({
              id: set.id,
              order_index: set.order_index,
              target_weight_value: set.target_weight_value,
              target_reps: set.target_reps,
            recording_mode: set.recording_mode,
            target_duration_sec: set.target_duration_sec,

              target_set_type: set.target_set_type,
            })),
            truncated: blockSets.length > MAX_PLAN_SETS,
          };
        }),
        truncated: blocksTruncated,
      };
    }),
    next_cursor: hasMore && page.length > 0
      ? encodeCursor({
        kind: 'session_plan',
        scheduled_for: page[page.length - 1].scheduled_for,
        id: page[page.length - 1].id,
      })
      : null,
  };
};

const decodeProgrammeId = (raw: string): string => {
  let programmeId: string;
  try {
    programmeId = decodeURIComponent(raw);
  } catch {
    throw new ApiError(400, 'INVALID_ARGUMENT', 'programme_id is invalid.');
  }
  if (programmeId.length < 1 || programmeId.length > 200) {
    throw new ApiError(400, 'INVALID_ARGUMENT', 'programme_id is invalid.');
  }
  return programmeId;
};

const decodePlanId = (raw: string): string => {
  let planId: string;
  try {
    planId = decodeURIComponent(raw);
  } catch {
    throw new ApiError(400, 'INVALID_ARGUMENT', 'plan_id is invalid.');
  }
  if (planId.length < 1 || planId.length > 200) {
    throw new ApiError(400, 'INVALID_ARGUMENT', 'plan_id is invalid.');
  }
  return planId;
};

const getProgrammeDetail = async (
  client: SupabaseClient,
  agent: AuthenticatedAgent,
  programmeId: string,
): Promise<JsonObject> => {
  const { data: programme, error: progError } = await client
    .schema('app_public')
    .from('training_programmes')
    .select('id,name,description,graph_version')
    .eq('owner_user_id', agent.userId)
    .eq('id', programmeId)
    .is('deleted_at', null)
    .maybeSingle<{ id: string; name: string; description: string | null; graph_version: string | null }>();
  throwDatabaseError(progError);
  if (!programme) {
    throw new ApiError(404, 'NOT_FOUND', 'Programme not found.');
  }

  const { data: plansData, error: plansError } = await client
    .schema('app_public')
    .from('session_plans')
    .select('id,title,scheduled_for,gym_id,provenance,programme_id,programme_order_index,graph_version')
    .eq('owner_user_id', agent.userId)
    .eq('programme_id', programmeId)
    .is('deleted_at', null)
    .order('programme_order_index', { ascending: true })
    .order('id', { ascending: true })
    .returns<PlanRow[]>();
  throwDatabaseError(plansError);
  const planRows = plansData ?? [];
  const planIds = planRows.map((p) => p.id);

  const blocks: PlanBlockRow[] = [];
  for (const ids of chunk(planIds, 25)) {
    let from = 0;
    const batchPage = 500;
    while (true) {
      const { data: batch, error: blockError } = await client
        .schema('app_public')
        .from('session_plan_exercises')
        .select('id,session_plan_id,exercise_definition_id,order_index,name,progress_status,resolved_at')
        .eq('owner_user_id', agent.userId)
        .is('deleted_at', null)
        .in('session_plan_id', ids)
        .order('order_index')
        .order('id')
        .range(from, from + batchPage - 1)
        .returns<PlanBlockRow[]>();
      throwDatabaseError(blockError);
      const batchRows = batch ?? [];
      blocks.push(...batchRows);
      if (batchRows.length < batchPage) break;
      from += batchPage;
    }
  }

  const blockIds = blocks.map((row) => row.id);
  const sets: PlanSetRow[] = [];
  for (const ids of chunk(blockIds, 50)) {
    let from = 0;
    const batchPage = 500;
    while (true) {
      const { data: batch, error: setError } = await client
        .schema('app_public')
        .from('session_plan_sets')
        .select('id,session_plan_exercise_id,order_index,target_weight_value,target_reps,target_set_type,recording_mode,target_duration_sec')
        .eq('owner_user_id', agent.userId)
        .is('deleted_at', null)
        .in('session_plan_exercise_id', ids)
        .order('order_index')
        .order('id')
        .range(from, from + batchPage - 1)
        .returns<PlanSetRow[]>();
      throwDatabaseError(setError);
      const batchRows = batch ?? [];
      sets.push(...batchRows);
      if (batchRows.length < batchPage) break;
      from += batchPage;
    }
  }

  const attachedBlockIds = new Set<string>();
  for (const ids of chunk(blockIds, 50)) {
    const { data: cards, error: cardError } = await client
      .schema('app_public')
      .from('session_exercises')
      .select('source_plan_exercise_id,session_id')
      .eq('owner_user_id', agent.userId)
      .is('deleted_at', null)
      .is('source_plan_use_id', null)
      .in('source_plan_exercise_id', ids)
      .limit(1000)
      .returns<Array<{ source_plan_exercise_id: string | null; session_id: string }>>();
    throwDatabaseError(cardError);
    const candidateCards = (cards ?? []).filter(
      (c): c is { source_plan_exercise_id: string; session_id: string } =>
        typeof c.source_plan_exercise_id === 'string' && typeof c.session_id === 'string',
    );
    if (candidateCards.length > 0) {
      const sessionIds = uniqueStrings(candidateCards.map((c) => c.session_id), 100);
      const { data: activeSessions, error: activeSessionsError } = await client
        .schema('app_public')
        .from('sessions')
        .select('id')
        .eq('owner_user_id', agent.userId)
        .is('deleted_at', null)
        .in('id', sessionIds)
        .limit(100)
        .returns<Array<{ id: string }>>();
      throwDatabaseError(activeSessionsError);
      const validSessionIds = new Set((activeSessions ?? []).map((s) => s.id));
      for (const card of candidateCards) {
        if (validSessionIds.has(card.session_id)) {
          attachedBlockIds.add(card.source_plan_exercise_id);
        }
      }
    }
  }

  const gymById = await loadGymNames(client, agent.userId, uniqueStrings(planRows.map((row) => row.gym_id), 50));

  const blocksByPlan = new Map<string, PlanBlockRow[]>();
  for (const block of blocks) {
    const bucket = blocksByPlan.get(block.session_plan_id) ?? [];
    bucket.push(block);
    blocksByPlan.set(block.session_plan_id, bucket);
  }
  const setsByBlock = new Map<string, PlanSetRow[]>();
  for (const set of sets) {
    const bucket = setsByBlock.get(set.session_plan_exercise_id) ?? [];
    bucket.push(set);
    setsByBlock.set(set.session_plan_exercise_id, bucket);
  }

  const projectedPlans = planRows.map((plan) => {
    const planBlocks = blocksByPlan.get(plan.id) ?? [];
    let pendingCount = 0;
    let attachedCount = 0;
    let completedCount = 0;
    let skippedCount = 0;
    for (const block of planBlocks) {
      if (block.progress_status === 'completed') completedCount += 1;
      else if (block.progress_status === 'skipped') skippedCount += 1;
      else if (attachedBlockIds.has(block.id)) attachedCount += 1;
      else pendingCount += 1;
    }
    const unresolved = pendingCount + attachedCount;
    const progress = unresolved === 0 && completedCount + skippedCount > 0
      ? 'completed'
      : attachedCount + completedCount + skippedCount > 0 ? 'in_progress' : 'planned';
    const nextBlock = planBlocks.find(
      (block) => block.progress_status === 'pending' && !attachedBlockIds.has(block.id),
    ) ?? null;
    const planVersion = formatGraphVersion(plan.graph_version);
    return {
      id: plan.id,
      title: plan.title,
      scheduled_for: toIsoTimestamp(plan.scheduled_for),
      gym: plan.gym_id
        ? { id: plan.gym_id, name: gymById.get(plan.gym_id) ?? null }
        : null,
      provenance: plan.provenance,
      programme_id: plan.programme_id,
      programme_order_index: plan.programme_order_index,
      progress,
      next_block_id: nextBlock?.id ?? null,
      version: planVersion,
      version_token: planVersion,
      exercises: planBlocks.slice(0, MAX_PLAN_BLOCKS).map((block) => {
        const blockSets = setsByBlock.get(block.id) ?? [];
        return {
          id: block.id,
          exercise_definition_id: block.exercise_definition_id,
          name: block.name,
          order_index: block.order_index,
          progress_status: block.progress_status,
          resolved_at: toIsoTimestamp(block.resolved_at),
          sets: blockSets.slice(0, MAX_PLAN_SETS).map((set) => ({
            id: set.id,
            order_index: set.order_index,
            target_weight_value: set.target_weight_value,
            target_reps: set.target_reps,
            recording_mode: set.recording_mode,
            target_duration_sec: set.target_duration_sec,
            target_set_type: set.target_set_type,
          })),
          truncated: blockSets.length > MAX_PLAN_SETS,
        };
      }),
      truncated: planBlocks.length > MAX_PLAN_BLOCKS,
    };
  });

  const progVersion = formatGraphVersion(programme.graph_version);
  return {
    id: programme.id,
    name: programme.name,
    description: programme.description,
    version: progVersion,
    version_token: progVersion,
    plans: projectedPlans,
  };
};

const mutateSessionPlan = async (
  client: SupabaseClient,
  agent: AuthenticatedAgent,
  request: Request,
  planId: string,
  body: JsonObject,
): Promise<JsonObject> => {
  const idempotencyKey = readIdempotencyKey(request);
  let mutation: PlanMutation;
  try {
    mutation = normalizePlanMutation(body);
  } catch (error) {
    if (error instanceof PlanEditError) {
      throw new ApiError(400, 'INVALID_ARGUMENT', error.message);
    }
    throw error;
  }

  let rpcName: string;
  let rpcArgs: Record<string, unknown>;
  const payloadSha = await sha256Hex(JSON.stringify({ plan_id: planId, ...mutation }));

  switch (mutation.kind) {
    case 'update_plan_meta':
      rpcName = 'agent_update_plan_meta';
      rpcArgs = {
        p_plan_id: planId,
        p_base_version: mutation.base_version,
        p_patch: mutation.patch,
      };
      break;
    case 'insert_plan_block':
      rpcName = 'agent_insert_plan_block';
      rpcArgs = {
        p_plan_id: planId,
        p_base_version: mutation.base_version,
        p_block: mutation.block,
      };
      break;
    case 'update_plan_block':
      rpcName = 'agent_update_plan_block';
      rpcArgs = {
        p_plan_id: planId,
        p_exercise_id: mutation.exercise_id,
        p_base_version: mutation.base_version,
        p_block: mutation.block,
      };
      break;
    case 'reorder_plan_blocks':
      rpcName = 'agent_reorder_plan_blocks';
      rpcArgs = {
        p_plan_id: planId,
        p_base_version: mutation.base_version,
        p_exercise_ids: mutation.exercise_ids,
      };
      break;
    case 'reorder_block_sets':
      rpcName = 'agent_reorder_block_sets';
      rpcArgs = {
        p_plan_id: planId,
        p_exercise_id: mutation.exercise_id,
        p_base_version: mutation.base_version,
        p_set_ids: mutation.set_ids,
      };
      break;
    case 'tombstone_plan_block':
      rpcName = 'agent_tombstone_plan_block';
      rpcArgs = {
        p_plan_id: planId,
        p_exercise_id: mutation.exercise_id,
        p_base_version: mutation.base_version,
      };
      break;
    case 'tombstone_plan':
      rpcName = 'agent_tombstone_plan';
      rpcArgs = {
        p_plan_id: planId,
        p_base_version: mutation.base_version,
      };
      break;
  }

  const { data, error } = await client.schema('app_public').rpc(rpcName, {
    p_owner: agent.userId,
    p_client_id: agent.clientId,
    p_idempotency_key: idempotencyKey,
    p_payload_sha256: payloadSha,
    ...rpcArgs,
  });
  throwPlanEditError(error);
  const result = data as JsonObject;
  const version = typeof result?.version === 'string' ? result.version : null;
  return {
    ...result,
    ...(version ? { version_token: version } : {}),
  };
};

const mutateTrainingProgramme = async (
  client: SupabaseClient,
  agent: AuthenticatedAgent,
  request: Request,
  programmeId: string,
  body: JsonObject,
): Promise<JsonObject> => {
  const idempotencyKey = readIdempotencyKey(request);
  let mutation: ProgrammeMutation;
  try {
    mutation = normalizeProgrammeMutation(body);
  } catch (error) {
    if (error instanceof PlanEditError) {
      throw new ApiError(400, 'INVALID_ARGUMENT', error.message);
    }
    throw error;
  }

  let rpcName: string;
  let rpcArgs: Record<string, unknown>;
  const payloadSha = await sha256Hex(JSON.stringify({ programme_id: programmeId, ...mutation }));

  switch (mutation.kind) {
    case 'update_programme_meta':
      rpcName = 'agent_update_programme_meta';
      rpcArgs = {
        p_programme_id: programmeId,
        p_base_version: mutation.base_version,
        p_patch: mutation.patch,
      };
      break;
    case 'reorder_programme_plans':
      rpcName = 'agent_reorder_programme_plans';
      rpcArgs = {
        p_programme_id: programmeId,
        p_base_version: mutation.base_version,
        p_plan_ids: mutation.plan_ids,
      };
      break;
    case 'detach_programme_plan':
      rpcName = 'agent_detach_programme_plan';
      rpcArgs = {
        p_programme_id: programmeId,
        p_plan_id: mutation.plan_id,
        p_base_version: mutation.base_version,
      };
      break;
    case 'tombstone_programme':
      rpcName = 'agent_tombstone_programme';
      rpcArgs = {
        p_programme_id: programmeId,
        p_base_version: mutation.base_version,
      };
      break;
  }

  const { data, error } = await client.schema('app_public').rpc(rpcName, {
    p_owner: agent.userId,
    p_client_id: agent.clientId,
    p_idempotency_key: idempotencyKey,
    p_payload_sha256: payloadSha,
    ...rpcArgs,
  });
  throwPlanEditError(error);
  const result = data as JsonObject;
  const version = typeof result?.version === 'string' ? result.version : null;
  return {
    ...result,
    ...(version ? { version_token: version } : {}),
  };
};

const asGroupPrediction = <T>(fn: () => T): T => {
  try {
    return fn();
  } catch (error) {
    if (error instanceof GroupPredictionError) throw new ApiError(error.status, error.code, error.message);
    throw error;
  }
};

/** One prediction RPC; its refusals (`TOKEN: reason`) become the route's wire errors, notes never leave. */
const callGroupPredictionRpc = async (
  client: SupabaseClient, name: string, args: JsonObject,
): Promise<JsonObject> => {
  const { data, error } = await client.schema('app_public').rpc(name, args);
  if (error) {
    const refusal = groupPredictionError(error.message);
    if (refusal) throw new ApiError(refusal.status, refusal.code, refusal.message);
    throwDatabaseError(error);
  }
  return withoutNotes(data) as JsonObject;
};

/** The write's body, normalized, and the RPC arguments it becomes; the receipt hash covers both the path and the body. */
const groupWriteCall = (route: GroupRoute, body: JsonObject): { rpc: string; args: JsonObject; hashed: JsonObject } => {
  if (route.kind === 'withdraw') {
    const input = asGroupPrediction(() => normalizeWithdraw(body));
    return { rpc: 'agent_group_prediction_withdraw_receipted', args: { p_group_id: route.groupId, p_offer_id: route.offerId },
      hashed: { ...input, group_id: route.groupId, offer_id: route.offerId } };
  }
  if (route.kind === 'cow') {
    const input = asGroupPrediction(() => normalizeCowSchedule(body));
    return { rpc: 'agent_group_prediction_cow_schedule_receipted',
      args: { p_group_id: route.groupId, p_week_start: input.week_start, p_group_exercise_id: input.group_exercise_id,
        p_metrics: input.metrics },
      hashed: { ...input, group_id: route.groupId } };
  }
  const input = asGroupPrediction(() => normalizePostOffer(body));
  return { rpc: 'agent_group_prediction_post_receipted',
    args: { p_group_id: route.groupId, p_week_start: input.week_start, p_template: input.template,
      p_parameters: input.parameters, p_side: input.side, p_price: input.price, p_stake: input.stake,
      p_walk_away_price: input.walk_away_price, p_note: input.note, p_answers_offer_id: input.answers_offer_id },
    hashed: { ...input, group_id: route.groupId } };
};

/** `post_prediction_offer`, `withdraw_prediction_offer` and `schedule_group_cow`, each with an idempotency receipt. */
const writeGroupPrediction = async (
  client: SupabaseClient, agent: AuthenticatedAgent, request: Request, route: GroupRoute,
): Promise<JsonObject> => {
  const idempotencyKey = readIdempotencyKey(request);
  const call = groupWriteCall(route, await readJsonBody(request));
  return callGroupPredictionRpc(client, call.rpc, {
    p_owner: agent.userId, p_client_id: agent.clientId, p_idempotency_key: idempotencyKey,
    p_payload_sha256: await sha256Hex(canonicalJson(call.hashed)), ...call.args,
  });
};

/** `list_prediction_groups`, `get_group_form` and `get_prediction_board`. */
const readGroupPrediction = (client: SupabaseClient, agent: AuthenticatedAgent, route: GroupRoute): Promise<JsonObject> => {
  const identity = { p_owner: agent.userId, p_client_id: agent.clientId };
  if (route.kind === 'form' || route.kind === 'board') {
    const rpc = route.kind === 'form' ? 'agent_group_prediction_form' : 'agent_group_prediction_board';
    return callGroupPredictionRpc(client, rpc, { ...identity, p_group_id: route.groupId });
  }
  return callGroupPredictionRpc(client, 'agent_group_prediction_groups', identity);
};

const groupPredictionRequest = (
  client: SupabaseClient, agent: AuthenticatedAgent, request: Request, route: GroupRoute,
): Promise<JsonObject> => {
  if (!isWriteRoute(route)) {
    enforceRateLimit(groupReadRateWindows, agent, GROUP_READ_RATE_LIMIT_REQUESTS);
    return readGroupPrediction(client, agent, route);
  }
  enforceRateLimit(groupWriteRateWindows, agent, GROUP_WRITE_RATE_LIMIT_REQUESTS);
  return writeGroupPrediction(client, agent, request, route);
};

async function techniqueVideoRequest(client: SupabaseClient, agent: AuthenticatedAgent, request: Request): Promise<JsonObject> {
  const read = request.method === 'GET';
  if (!read && request.method !== 'POST') throw new ApiError(405, 'METHOD_NOT_ALLOWED', 'Use GET or POST.');
  rejectUnexpectedQuery(new URL(request.url), new Set());
  if (read) enforceRateLimit(groupReadRateWindows, agent, GROUP_READ_RATE_LIMIT_REQUESTS);
  else enforceRateLimit(groupWriteRateWindows, agent, GROUP_WRITE_RATE_LIMIT_REQUESTS);
  await loadPlanPermission(client, agent);
  const args = { p_owner: agent.userId, p_client_id: agent.clientId, p_granted_at: agent.grantedAt };
  if (read) return callTechniqueVideoRpc(client, 'agent_group_technique_targets', args);

  const key = readIdempotencyKey(request);
  const { input, error } = techniqueVideoInput(await readJsonBody(request));
  if (!input) throw new ApiError(400, 'INVALID_ARGUMENT', error);
  return callTechniqueVideoRpc(client, 'agent_group_technique_video_add', {
    ...args, ...input, p_idempotency_key: key, p_payload_sha256: await sha256Hex(canonicalJson(input)),
    p_title: await readTechniqueVideoTitle(input.p_youtube_id),
  });
}

async function callTechniqueVideoRpc(client: SupabaseClient, name: string, args: JsonObject): Promise<JsonObject> {
  const { data, error } = await client.schema('app_public').rpc(name, args);
  if (error) {
    if (error.message.startsWith('PLAN_PERMISSION_REQUIRED:')) {
      throw new ApiError(403, 'PLAN_PERMISSION_REQUIRED', 'Enable Make changes for this coach in BoGa.');
    }
    const refusal = groupPredictionError(error.message);
    if (refusal) throw new ApiError(refusal.status, refusal.code,
      refusal.code === 'NOT_FOUND' ? 'Group or exercise not found.' : refusal.message);
    throwDatabaseError(error);
  }
  return data as JsonObject;
}

const dispatchAgentRequest = async (
  request: Request,
  agent: AuthenticatedAgent,
  client: SupabaseClient,
): Promise<JsonObject> => {
  const url = new URL(request.url);
  const path = canonicalAgentPath(url);
  const method = request.method;
  rejectIdentityInputs(url);
  if (method === 'GET') {
    rejectRequestBody(request);
  } else {
    rejectUnexpectedQuery(url, new Set());
  }

  if (path === '/v1/agent/session') {
    if (method !== 'GET') {
      throw new ApiError(405, 'METHOD_NOT_ALLOWED', 'Use GET.');
    }
    rejectUnexpectedQuery(url, new Set());
    return {
      authorized: true,
      access: 'training_read_only',
      client_id: agent.clientId,
      expires_at: agent.expiresAt,
      scopes: agent.scopes,
    };
  }

  if (path === TECHNIQUE_VIDEO_PATH) return techniqueVideoRequest(client, agent, request);

  const groupRoute = asGroupPrediction(() => groupRouteFor(path, method));
  if (groupRoute) {
    if (method === 'GET') rejectUnexpectedQuery(url, new Set());
    return groupPredictionRequest(client, agent, request, groupRoute);
  }

  const workoutOperation = workoutOperationFor(path);
  if (path === '/v1/agent/workouts/active' || workoutOperation) {
    return workoutRequest(client, agent, request, workoutOperation);
  }

  if (path === '/v1/agent/session-plans') {
    if (method !== 'GET' && method !== 'POST') {
      throw new ApiError(405, 'METHOD_NOT_ALLOWED', 'Use GET or POST.');
    }
    await loadPlanPermission(client, agent);
    if (method === 'GET') {
      return getUpcomingSessionPlans(client, agent, url);
    }
    enforceWriteRateLimit(agent);
    return createSessionPlan(client, agent, request, await readJsonBody(request));
  }

  const planMatch = /^\/v1\/agent\/session-plans\/([^/]+)$/.exec(path);
  if (planMatch) {
    if (method !== 'PATCH') {
      throw new ApiError(405, 'METHOD_NOT_ALLOWED', 'Use PATCH.');
    }
    await loadPlanPermission(client, agent, true);
    enforceWriteRateLimit(agent);
    const planId = decodePlanId(planMatch[1]);
    return mutateSessionPlan(client, agent, request, planId, await readJsonBody(request));
  }

  if (path === '/v1/agent/programmes') {
    if (method !== 'POST') {
      throw new ApiError(405, 'METHOD_NOT_ALLOWED', 'Use POST.');
    }
    await loadPlanPermission(client, agent);
    enforceWriteRateLimit(agent);
    return createTrainingProgramme(client, agent, request, await readJsonBody(request));
  }

  const programmeMatch = /^\/v1\/agent\/programmes\/([^/]+)$/.exec(path);
  if (programmeMatch) {
    if (method !== 'GET' && method !== 'PATCH') {
      throw new ApiError(405, 'METHOD_NOT_ALLOWED', 'Use GET or PATCH.');
    }
    const programmeId = decodeProgrammeId(programmeMatch[1]);
    if (method === 'GET') {
      rejectUnexpectedQuery(url, new Set());
      await loadPlanPermission(client, agent, false);
      return getProgrammeDetail(client, agent, programmeId);
    }
    await loadPlanPermission(client, agent, true);
    enforceWriteRateLimit(agent);
    return mutateTrainingProgramme(client, agent, request, programmeId, await readJsonBody(request));
  }

  if (path === '/v1/agent/muscle-targets') {
    if (method !== 'PUT') {
      throw new ApiError(405, 'METHOD_NOT_ALLOWED', 'Use PUT.');
    }
    enforceMuscleTargetsWriteRateLimit(agent);
    await loadPlanPermission(client, agent);
    return setMuscleTargets(client, agent, request, await readJsonBody(request));
  }

  const removeNoteId = method === 'POST' ? noteRemoveId(path) : null;
  if ((path === '/v1/agent/notes' && method === 'POST') || removeNoteId !== null) {
    enforceRateLimit(noteWriteRateWindows, agent, WRITE_RATE_LIMIT_REQUESTS);
    await loadPlanPermission(client, agent);
    return writeNote(client, agent, request, removeNoteId);
  }

  if (path === '/v1/agent/injuries' && method === 'POST') {
    enforceInjuryWriteRateLimit(agent);
    await loadInjuryPermission(client, agent);
    return writeInjuryLog(client, agent, request);
  }

  const injuryPatchMatch = method === 'PATCH' ? /^\/v1\/agent\/injuries\/([^/]+)$/.exec(path) : null;
  if (injuryPatchMatch) {
    let injuryId: string;
    try {
      injuryId = decodeURIComponent(injuryPatchMatch[1]);
    } catch {
      throw new ApiError(400, 'INVALID_ARGUMENT', 'injury_id is invalid.');
    }
    enforceInjuryWriteRateLimit(agent);
    await loadInjuryPermission(client, agent);
    return writeInjuryUpdate(client, agent, request, injuryId);
  }

  if (method === 'POST') {
    const exerciseWrite = exerciseWriteFor(path);
    if (exerciseWrite) {
      enforceExerciseWriteRateLimit(agent);
      await loadPlanPermission(client, agent);
      return writeExercise(client, agent, request, exerciseWrite);
    }
  }

  if (method !== 'GET') {
    throw new ApiError(405, 'METHOD_NOT_ALLOWED', 'Use GET.');
  }

  if (path === '/v1/agent/muscles') {
    rejectUnexpectedQuery(url, new Set());
    return listMuscles(client, agent.userId);
  }
  if (path === '/v1/agent/activities') {
    return getRecentActivities(client, agent.userId, url);
  }
  if (path === '/v1/agent/notes') {
    return listNotes(client, agent.userId, url);
  }
  if (path === '/v1/agent/injuries') {
    rejectRequestBody(request);
    rejectIdentityInputs(url);
    return listInjuries(client, agent.userId, url);
  }

  const bodyweightCalculationsEnabled = await loadBodyweightCalculationsEnabled(client, agent.userId);
  if (path === '/v1/agent/profile') {
    rejectUnexpectedQuery(url, new Set());
    return getTrainingProfile(client, agent.userId, bodyweightCalculationsEnabled);
  }
  if (path === '/v1/agent/exercises') {
    return searchExercises(client, agent.userId, url, bodyweightCalculationsEnabled);
  }
  if (path === '/v1/agent/workouts/recent') {
    return getRecentWorkouts(client, agent.userId, url, bodyweightCalculationsEnabled);
  }
  if (path === '/v1/agent/training-status') {
    return getTrainingStatus(client, agent.userId, url, bodyweightCalculationsEnabled);
  }
  const contextMatch = /^\/v1\/agent\/exercises\/([^/]+)\/context$/.exec(path);
  if (contextMatch) {
    let exerciseId: string;
    try {
      exerciseId = decodeURIComponent(contextMatch[1]);
    } catch {
      throw new ApiError(400, 'INVALID_ARGUMENT', 'exercise_id is invalid.');
    }
    return getExerciseContext(client, agent.userId, exerciseId, url, bodyweightCalculationsEnabled);
  }
  const historyMatch = /^\/v1\/agent\/exercises\/([^/]+)\/history$/.exec(path);
  if (historyMatch) {
    let exerciseId: string;
    try {
      exerciseId = decodeURIComponent(historyMatch[1]);
    } catch {
      throw new ApiError(400, 'INVALID_ARGUMENT', 'exercise_id is invalid.');
    }
    return getExerciseHistory(client, agent.userId, exerciseId, url, bodyweightCalculationsEnabled);
  }
  const workoutMatch = /^\/v1\/agent\/workouts\/([^/]+)$/.exec(path);
  if (workoutMatch) {
    let sessionId: string;
    try {
      sessionId = decodeURIComponent(workoutMatch[1]);
    } catch {
      throw new ApiError(400, 'INVALID_ARGUMENT', 'session_id is invalid.');
    }
    return getWorkoutDetail(client, agent.userId, sessionId, url, bodyweightCalculationsEnabled);
  }
  throw new ApiError(404, 'NOT_FOUND', 'Agent route not found.');
};

const recordAudit = async (
  client: SupabaseClient,
  agent: AuthenticatedAgent,
  toolName: string,
  requestId: string,
  status: number,
  durationMs: number,
): Promise<void> => {
  const { error } = await client.from('agent_access_audit').insert({
    owner_user_id: agent.userId,
    oauth_client_id: agent.clientId,
    tool_name: toolName,
    http_status: status,
    request_id: requestId,
    duration_ms: Math.max(0, Math.round(durationMs)),
  });
  if (error) {
    authTrace(/^[0-9a-f-]{36}$/i.test(requestId) ? requestId : 'external_request')('audit.failure', { classification: 'audit_insert_failed' });
  }
};

const unavailable = () => new ApiError(503, 'UPSTREAM_UNAVAILABLE', 'Workout service unavailable.', 5);

// Audit labels may also identify a read endpoint for an invalid method.
// Only the mutation methods below can reserve a plan grant.
const planWriteMethods = new Map([
  ['add_technique_video', 'POST'], ['create_exercise', 'POST'], ['update_exercise', 'POST'],
  ['delete_exercise', 'POST'], ['restore_exercise', 'POST'], ['set_muscle_targets', 'PUT'],
  ['add_note', 'POST'], ['remove_note', 'POST'], ['log_injury', 'POST'], ['update_injury_status', 'PATCH'],
  ['create_session_plan', 'POST'], ['patch_session_plan', 'PATCH'],
  ['create_training_programme', 'POST'], ['patch_training_programme', 'PATCH'],
]);

// Avoid delaying revocation for requests that cannot use a write grant.
// The receiver still enforces each operation and its domain-specific rules.
function checkRoutedWrite(path: string, method: string, permissions: Permissions) {
  if (method === 'GET') return;
  const tool = routeToolName(path, method);
  if (tool === 'unknown_agent_route') throw new ApiError(404, 'NOT_FOUND', 'Route not found.');
  if (groupToolNameForPath(path, method)) return;
  const workout = workoutOperationFor(path);
  if (method !== (workout ? 'POST' : planWriteMethods.get(tool))) {
    throw new ApiError(405, 'METHOD_NOT_ALLOWED', 'Unsupported method for this route.');
  }
  if (workout) {
    if (!permissions.workout) throw new ApiError(403, 'WORKOUT_PERMISSION_REQUIRED', 'Workout logging is not enabled for this coach.');
    return;
  }
  if (!permissions.plan) {
    const injury = tool === 'log_injury' || tool === 'update_injury_status';
    throw new ApiError(403, injury ? 'INJURY_PERMISSION_REQUIRED' : 'PLAN_PERMISSION_REQUIRED', 'Write access is not enabled for this coach.');
  }
  if ((tool === 'patch_session_plan' || tool === 'patch_training_programme') && !permissions.edit) {
    throw new ApiError(403, 'PLAN_EDIT_PERMISSION_REQUIRED', 'Plan edit access is not enabled for this coach.');
  }
}

// Only Cloud validates caller tokens, current OAuth consent and the switches
// for that particular grant. No bearer, service key or raw headers cross over.
async function relay(config: Broker, req: Request, agent: Grant, db: SupabaseClient, requestId: string) {
  const url = new URL(req.url);
  if (req.method === 'GET') rejectRequestBody(req);
  if (Number(req.headers.get('content-length')) > MAX_REQUEST_BYTES) {
    throw new ApiError(413, 'REQUEST_TOO_LARGE', 'The request body is too large.');
  }
  try {
    const args = { p_owner: agent.userId, p_client: agent.clientId, p_granted: agent.grantedAt };
    const { data, error } = await db.schema('app_public').rpc('coach_permissions', args);
    if (error || !data || ['plan', 'edit', 'workout'].some(k => typeof data[k] !== 'boolean')) throw unavailable();
    checkRoutedWrite(canonicalAgentPath(url), req.method, data);
    const result = await forward(config, req, { ...agent, permissions: data as Permissions }, requestId,
      canonicalAgentPath(url) + url.search, async (op, nonce) => {
        const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(op)));
        const { data: reservation, error: failed } = await db.schema('app_public').rpc('coach_reserve', {
          ...args, p_writer: op.writer, p_epoch: op.epoch, p_nonce: nonce, p_expires: op.expiresAt, p_write: op.method !== 'GET',
          p_digest: Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join(''),
        });
        if (failed || !reservation) throw unavailable();
        return reservation;
      });
    const current = await db.schema('app_public').rpc('coach_permissions', args);
    if (current.error || !current.data || ['plan', 'edit', 'workout'].some(k => current.data[k] !== data[k])) {
      throw unavailable();
    }
    return result;
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw unavailable();
  }
}

async function routedRequest(config: Receiver, request: Request) {
  const db = createServerClient(getServiceRoleKey());
  return receive(config, request, {
    async locate() {
      const { data, error } = await db.schema('app_public').rpc('coach_writer');
      if (error || !data) throw unavailable();
      return data;
    },
    async challenge({ writer, epoch, userId }) {
      const { data, error } = await db.schema('app_public').rpc('coach_challenge', {
        p_writer: writer, p_epoch: epoch, p_owner: userId,
      });
      if (error || !data) throw unavailable();
      return data;
    },
    async gate({ frame, operation: op }, finish) {
      const { data, error } = await db.schema('app_public').rpc('coach_authorize', {
        p_writer: op.writer, p_epoch: op.epoch, p_owner: op.userId, p_client: op.clientId,
        p_granted: op.grantedAt, p_permissions: op.permissions, p_nonce: frame.nonce,
        p_issued_ms: frame.issued, p_expires: op.expiresAt, p_version: frame.version,
        p_tool: routeToolName(new URL('https://internal.invalid' + op.path).pathname, op.method),
        p_finish: finish, p_write: op.method !== 'GET',
      });
      return !error && data === true;
    },
    async dispatch(req, agent, nonce) {
      const id = requestIdFor(req);
      try {
        enforceReadRateLimit(agent);
        // Bind database requests to one authorized operation.
        const scoped = createServerClient(getServiceRoleKey(), (input, init) => {
          const headers = new Headers(init?.headers);
          headers.set('x-boga-operation', nonce);
          return fetch(input, { ...init, headers, redirect: 'error' });
        });
        return successResponse(id, await dispatchAgentRequest(req, agent, scoped));
      } catch (error) {
        return errorResponse(id, error);
      }
    },
  });
}

const handleRequest = async (request: Request): Promise<Response> => {
  const requestId = requestIdFor(request);
  // Preserve the public/audit ID contract; only server-shaped UUIDs enter logs.
  const diagnosticId = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(requestId)
    ? requestId : crypto.randomUUID();
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }
  if (request.method !== 'GET' && request.method !== 'POST' && request.method !== 'PUT' && request.method !== 'PATCH') {
    return errorResponse(requestId, new ApiError(405, 'METHOD_NOT_ALLOWED', 'Use GET, POST, PUT or PATCH.'));
  }

  const startedAt = performance.now();
  let agent: AuthenticatedAgent | null = null;
  let serviceClient: SupabaseClient | null = null;
  let response: Response;
  const path = canonicalAgentPath(new URL(request.url));
  const trace = authTrace(diagnosticId);
  trace('http.request', { method: request.method, operation: routeToolName(path, request.method) });
  try {
    let config;
    try {
      config = routing(Deno.env.get('BOGA_COACH_ROUTING'));
      if (config && config.role !== 'issuer') return await routedRequest(config, request);
    } catch {
      throw unavailable();
    }
    agent = await authenticateAgent(request, diagnosticId, config?.role === 'issuer');
    enforceReadRateLimit(agent);
    serviceClient = createServerClient(getServiceRoleKey());
    // OAuth session checks contain no training data. Audit stays with the
    // original grant, even while neither data server can accept traffic.
    response = config && path !== '/v1/agent/session'
      ? await relay(config, request, agent, serviceClient, requestId)
      : successResponse(requestId, await dispatchAgentRequest(request, agent, serviceClient));
  } catch (error) {
    if (!(error instanceof ApiError)) {
      trace('http.failure', { classification: 'internal_error' });
    }
    response = errorResponse(requestId, error);
  }

  trace('http.response', { status: response.status, authenticated: agent !== null,
    latency_ms: Math.round(performance.now() - startedAt) });
  if (agent && serviceClient) {
    await recordAudit(
      serviceClient,
      agent,
      routeToolName(path, request.method),
      requestId,
      response.status,
      performance.now() - startedAt,
    );
  }
  return response;
};

Deno.serve(handleRequest);
