// Read/write access to the local-only `group_cache` table
// (`docs/specs/tech/groups-contract.md`). Every function takes the drizzle
// handle explicitly so it runs unchanged against the production expo-sqlite
// database and the in-memory test fixture.

import { and, desc, eq, inArray, like, notLike, or } from 'drizzle-orm';
import type { BaseSQLiteDatabase } from 'drizzle-orm/sqlite-core';

import * as schema from '@/src/data/schema';
import { isCompetitionCachePayload } from './competition-cache-guards';
import { isGroupSharedLibraryWire } from './competition-reader-guards';
import { coWSummaryCacheKey, coWSummaryCachePrefix, coWSummaryExpiresAt, isCoWSummaryWire } from './cow-wire';
import { isTechniqueVideoSettings, type GroupTechniqueLibrary, type TechniqueVideoTarget } from './technique-video-wire';
import { applyCompetitionPolicy, bootstrapCompetitionPolicy, competitionPolicyObservations, emptyCompetitionPolicy, isObservedCompetitionPolicy,
  type ObservedCompetitionPolicy } from './competition-cache-policy';

const { groupCache } = schema;

/** Any synchronous drizzle SQLite handle over the app schema (expo-sqlite or better-sqlite3). */
export type GroupCacheDatabase = BaseSQLiteDatabase<'sync', unknown, typeof schema>;

export const groupCacheKeys = {
  mine: 'groups:v10:mine',
  workoutShare: 'workout-share:v10:mine',
  meets: (groupId: string) => `meets:v10:${groupId}:v1`,
  meet: (groupId: string, meetId: string) => `meet:v10:${groupId}:${meetId}:v1`,
  meetLeaderboard: (groupId: string) => `meet-leaderboard:v10:${groupId}:v1`,
  /** Group predictions (members read only): the setting, the board, the ranking and one market's thread. History is never cached. The board and thread keys are `v2`: the `_v2` readers' payloads. */
  predictionSetting: (groupId: string) => `prediction-setting:v10:${groupId}:v1`,
  predictionBoard: (groupId: string) => `prediction-board:v10:${groupId}:v2`,
  predictionRanking: (groupId: string) => `prediction-ranking:v10:${groupId}:v1`,
  predictionThread: (groupId: string, marketId: string) => `prediction-thread:v10:${groupId}:${marketId}:v2`,
  group: (groupId: string) => `group:v10:${groupId}`,
  stream: (groupId: string) => `stream:v10:${groupId}:incognito-v2`,
  session: (groupId: string, memberUserId: string, sessionId: string) => `session:v10:${groupId}:incognito-v2:${memberUserId}:${sessionId}`,
  /** Versioned comparison catalogue; v1 cache entries are not reused. */
  groupExercises: (groupId: string) => `group-exercises:v10:${groupId}`,
  exerciseVotes: (groupId: string, shared = false) => `exercise-votes:v10:${groupId}${shared ? ":shared" : ""}`,
  techniqueSettings: (groupId: string) => `technique-settings:v10:${groupId}:v1`,
  techniqueVideos: (groupId: string, exerciseId: string, shared = false) => `technique-videos:v10:${groupId}:${exerciseId}:${shared ? "shared-v1" : "v1"}`,
  /** Group shared exercises list (Option C persistent library). */
  sharedLibrary: (groupId: string) => `shared-library:v10:${groupId}`,
  sharedExercises: (groupId: string) => `shared-exercises:v10:${groupId}`,
  /** Versioned podium payload, All scope. Full boards and history are never cached. */
  boards: (groupId: string) => `boards:v10:${groupId}:all:places-v1`,
  /** Today's group card: the latest week read, stamped with its window (one entry per group). */
  weekSummary: (groupId: string) => `week:v10:${groupId}`,
  /** At a glance: one period-totals read per period and stepper offset (0 the current period, -1 the one before). */
  glance: (groupId: string, period: 'week', offset: number) => `glance:v10:${groupId}:${period}:${offset}`,
  /** Read alias; stored summaries also pin server week, CoW/revision and publication. */
  cowSummary: (groupId: string, previous = false) => coWSummaryCachePrefix(groupId, previous),
} as const;

const SESSION_KEY_PATTERN = 'session:%';
const isCoWSummaryKey = (key: string) => key.startsWith('cow-summary:') || key.startsWith('cow-previous-summary:');
const glanceKeyPattern = (groupId: string) => `glance:v10:${groupId}:%`;

export type GroupCacheEntry<T> = {
  payload: T;
  fetchedAtMs: number;
};

// In-memory mirror of the entries read or written in this app run, so a
// remounted screen draws its cached payload on its first render instead of a
// loading state while SQLite is read. CoW summaries are left out: their stored
// key differs from the read alias and they expire. Every eviction below drops
// the mirrored entries with the rows.
const memory = new Map<string, GroupCacheEntry<unknown>>();
const memoryKey = (userId: string, cacheKey: string) => `${userId}\u0000${cacheKey}`;
const remember = (cacheKey: string, userId: string, entry: GroupCacheEntry<unknown> | null) => {
  if (isCoWSummaryKey(cacheKey)) return;
  if (entry) memory.set(memoryKey(userId, cacheKey), entry);
  else memory.delete(memoryKey(userId, cacheKey));
};
const forgetAccountMemory = (userId: string) => {
  const prefix = memoryKey(userId, '');
  for (const key of [...memory.keys()]) if (key.startsWith(prefix)) memory.delete(key);
};

/**
 * The entry `readGroupCache` or `writeGroupCache` last saw for (`cacheKey`,
 * `userId`) in this app run, without touching SQLite; null when there is none.
 */
export const peekGroupCache = <T>(cacheKey: string, userId: string): GroupCacheEntry<T> | null =>
  isGroupCacheReadBlocked(cacheKey, userId) ? null :
    (memory.get(memoryKey(userId, cacheKey)) as GroupCacheEntry<T> | undefined) ?? null;

/** Drops the whole mirror: the local store was wiped under it. */
export const forgetGroupCacheMemory = (): void => {
  memory.clear();
};

/**
 * Returns the cached payload for `cacheKey` only when it was fetched by
 * `userId`; another account's row reads as absent. Malformed JSON, incompatible generations and unsafe payloads are evicted
 * before reaching a screen.
 */
export const readGroupCache = <T>(
  database: GroupCacheDatabase,
  cacheKey: string,
  userId: string,
): GroupCacheEntry<T> | null => {
  if (isGroupCacheReadBlocked(cacheKey, userId)) return null;
  evictObsoleteGroupCache(database,userId);
  const row = database
    .select()
    .from(groupCache)
    .where(and(isCoWSummaryKey(cacheKey) ? like(groupCache.cacheKey, `${cacheKey}:%`) : eq(groupCache.cacheKey, cacheKey), eq(groupCache.userId, userId)))
    .orderBy(desc(groupCache.fetchedAtMs))
    .get();
  if (!row) {
    remember(cacheKey, userId, null);
    return null;
  }
  let payload: unknown;
  try { payload=JSON.parse(row.payloadJson); } catch {
    deleteGroupCacheEntry(database,row.cacheKey);
    return null;
  }
  if (!isCompetitionCachePayload(row.cacheKey,payload) || isCoWSummaryWire(payload) &&
    (Date.now() < row.fetchedAtMs || Date.now() >= coWSummaryExpiresAt(payload,row.fetchedAtMs))) {
    deleteGroupCacheEntry(database,row.cacheKey);
    return null;
  }
  const entry = { payload: payload as T, fetchedAtMs: row.fetchedAtMs };
  remember(cacheKey, userId, entry);
  return entry;
};

/** Upserts the last successful payload for `cacheKey`, replacing any previous owner. */
export const writeGroupCache = <T>(
  database: GroupCacheDatabase,
  entry: { cacheKey: string; userId: string; payload: T; fetchedAtMs: number },
): void => {
  if (quarantinedAccounts.has(entry.userId)) deleteAccountCompetitionCache(database,entry.userId);
  evictObsoleteGroupCache(database,entry.userId);
  if (isCoWSummaryKey(entry.cacheKey)) {
    const previous = entry.cacheKey.startsWith('cow-previous-summary:');
    if (!isCoWSummaryWire(entry.payload) || entry.cacheKey !== groupCacheKeys.cowSummary(entry.payload.group_id, previous)) throw new Error('Unsafe CoW cache scope.');
    const alias = entry.cacheKey;
    const storedKey = coWSummaryCacheKey(entry.payload, previous);
    if (!isCompetitionCachePayload(storedKey, entry.payload)) throw new Error('Unsafe CoW cache view.');
    entry = { ...entry, cacheKey: storedKey };
    database.delete(groupCache).where(and(eq(groupCache.userId,entry.userId),
      like(groupCache.cacheKey, `${alias}:%`))).run();
  }
  if (!isCompetitionCachePayload(entry.cacheKey,entry.payload)) throw new Error('Unsafe group cache payload.');
  if (entry.cacheKey.startsWith('technique-settings:') && isTechniqueVideoSettings(entry.payload)) {
    observeTechniqueLibrarySetting(database, entry.userId, entry.payload.group_id, entry.payload.enabled);
  }
  observeCompetitionPolicy(database,entry.cacheKey,entry.userId,entry.payload,entry.fetchedAtMs);
  clearObservedGroupLoss(entry.userId,entry.cacheKey,entry.payload);
  const payload = entry.cacheKey.startsWith('shared-library:') && isGroupSharedLibraryWire(entry.payload)
    ? { ...entry.payload, shared_exercises: entry.payload.shared_exercises.filter(item => {
      if (item.deleted_at_ms === null) return true;
      const key = groupCacheKeys.techniqueVideos(item.group_id, item.id, true);
      retireForbiddenGroupResource(entry.userId, key);
      deleteRetiredGroupResource(database, entry.userId, key);
      return item.shared_by.user_id === entry.userId;
    }) }
    : entry.payload;
  const values = {
    cacheKey: entry.cacheKey,
    userId: entry.userId,
    payloadJson: JSON.stringify(payload),
    fetchedAtMs: entry.fetchedAtMs,
  };
  database
    .insert(groupCache)
    .values(values)
    .onConflictDoUpdate({
      target: groupCache.cacheKey,
      set: { userId: values.userId, payloadJson: values.payloadJson, fetchedAtMs: values.fetchedAtMs },
    })
    .run();
  // Another owner's row was just replaced.
  for (const key of [...memory.keys()]) if (key.endsWith(`\u0000${entry.cacheKey}`)) memory.delete(key);
  remember(entry.cacheKey, entry.userId, { payload, fetchedAtMs: entry.fetchedAtMs });
  forbiddenResourceKeys.delete(memoryKey(entry.userId, entry.cacheKey));
  if (entry.cacheKey.startsWith('technique-videos:')) cacheListeners.forEach(listener => listener());
};

/** Deletes one cache entry (any owner). */
export const deleteGroupCacheEntry = (database: GroupCacheDatabase, cacheKey: string): void => {
  database.delete(groupCache).where(eq(groupCache.cacheKey, cacheKey)).run();
  for (const key of [...memory.keys()]) if (key.endsWith(`\u0000${cacheKey}`)) memory.delete(key);
};

const forbiddenResourceKeys = new Set<string>();
const resourceGenerations = new Map<string, number>();

export function getGroupResourceGeneration(userId: string | null, cacheKey: string | null): number {
  const account = getCompetitionCacheGeneration(userId);
  if (!userId || !cacheKey) return account;
  const [kind, , groupId] = cacheKey.split(':');
  if (kind !== 'technique-settings' && kind !== 'technique-videos') return account;
  const group = resourceGenerations.get(memoryKey(userId, `technique-group:${groupId}`)) ?? 0;
  const entry = resourceGenerations.get(memoryKey(userId, cacheKey)) ?? 0;
  return account + group + entry;
}

function invalidateTechniqueResource(userId: string, cacheKey: string): void {
  const key = memoryKey(userId, cacheKey);
  memory.delete(key);
  resourceGenerations.set(key,(resourceGenerations.get(key) ?? 0) + 1);
  cacheListeners.forEach(listener => listener());
}

/** Fence earlier reads of a resource once the server denies access. */
export function retireForbiddenGroupResource(userId: string, cacheKey: string): void {
  const ownerKey = memoryKey(userId, cacheKey);
  if (forbiddenResourceKeys.has(ownerKey)) return;
  forbiddenResourceKeys.add(ownerKey);
  invalidateTechniqueResource(userId, cacheKey);
}

export function deleteRetiredGroupResource(database: GroupCacheDatabase, userId: string, cacheKey: string): void {
  if (!forbiddenResourceKeys.has(memoryKey(userId, cacheKey))) return;
  database.delete(groupCache).where(and(eq(groupCache.userId,userId),eq(groupCache.cacheKey,cacheKey))).run();
}

const disabledTechniqueLibraries = new Set<string>();

function isGroupCacheReadBlocked(cacheKey: string, userId: string): boolean {
  if (quarantinedAccounts.has(userId) || forbiddenResourceKeys.has(memoryKey(userId, cacheKey))) return true;
  if (!cacheKey.startsWith('technique-videos:')) return false;
  const [, , groupId] = cacheKey.split(':');
  return disabledTechniqueLibraries.has(memoryKey(userId, groupId));
}

export function isTechniquePlaybackRevoked(userId: string, target: TechniqueVideoTarget, clipId: string): boolean {
  if (isCompetitionGroupAccessLost(userId, target.groupId) ||
      disabledTechniqueLibraries.has(memoryKey(userId, target.groupId))) return true;
  const key = groupCacheKeys.techniqueVideos(target.groupId, target.exerciseId, target.shared);
  if (forbiddenResourceKeys.has(memoryKey(userId, key))) return true;
  const cached = peekGroupCache<GroupTechniqueLibrary>(key, userId);
  return Boolean(cached && !cached.payload.clips.some(clip => clip.id === clipId));
}

function observeTechniqueLibrarySetting(database: GroupCacheDatabase, userId: string, groupId: string, enabled: boolean) {
  const ownerKey = memoryKey(userId, groupId);
  const prefix = memoryKey(userId, `technique-videos:v10:${groupId}:`);
  const wasDisabled = disabledTechniqueLibraries.has(ownerKey);
  if (!wasDisabled && enabled) return;
  if (!wasDisabled) {
    disabledTechniqueLibraries.add(ownerKey);
    memory.delete(memoryKey(userId, groupCacheKeys.techniqueSettings(groupId)));
    for (const key of memory.keys()) if (key.startsWith(prefix)) memory.delete(key);
    invalidateTechniqueResource(userId, `technique-group:${groupId}`);
  }
  database.delete(groupCache).where(and(eq(groupCache.userId,userId),
    like(groupCache.cacheKey,`technique-videos:v10:${groupId}:%`))).run();
  if (enabled) {
    disabledTechniqueLibraries.delete(ownerKey);
    for (const key of forbiddenResourceKeys) if (key.startsWith(prefix)) forbiddenResourceKeys.delete(key);
  }
}

export function refreshRemovedTechniqueClip(database: GroupCacheDatabase, userId: string, cacheKey: string) {
  database.delete(groupCache).where(and(eq(groupCache.userId,userId), eq(groupCache.cacheKey,cacheKey))).run();
  invalidateTechniqueResource(userId, cacheKey);
}

/**
 * Access loss removes the current versioned group, stream, exercise, board
 * (and the podiums cached before they read All), week summary, At a glance, and every session entry. A session can be shared into several
 * groups, so all cached group-specific session projections and the workout
 * sharing decision go. The member's `exercise_group_links` rows are synced data and are never
 * touched here.
 */
export const evictGroup = (database: GroupCacheDatabase, groupId: string): void => {
  const scope = or(inArray(groupCache.cacheKey,[groupCacheKeys.group(groupId), groupCacheKeys.workoutShare,
    groupCacheKeys.techniqueSettings(groupId), groupCacheKeys.sharedLibrary(groupId),
    groupCacheKeys.sharedExercises(groupId), groupCacheKeys.exerciseVotes(groupId, true), groupCacheKeys.groupExercises(groupId),groupCacheKeys.exerciseVotes(groupId),`boards:v10:${groupId}`,groupCacheKeys.weekSummary(groupId),`group-policy:v10:${groupId}`]),
    eq(groupCache.cacheKey, groupCacheKeys.meets(groupId)),eq(groupCache.cacheKey, groupCacheKeys.meetLeaderboard(groupId)),like(groupCache.cacheKey, `meet:v10:${groupId}:%`),like(groupCache.cacheKey, `prediction-%:v10:${groupId}:%`),like(groupCache.cacheKey, `technique-videos:v10:${groupId}:%`),like(groupCache.cacheKey,glanceKeyPattern(groupId)),like(groupCache.cacheKey,`boards:v10:${groupId}:%`),like(groupCache.cacheKey,`stream:v10:${groupId}:%`),like(groupCache.cacheKey,`cow-%summary:v10:${groupId}:%`),like(groupCache.cacheKey,SESSION_KEY_PATTERN));
  const accounts = new Set(database.select({ userId: groupCache.userId }).from(groupCache).where(scope).all().map(row => row.userId));
  database.delete(groupCache).where(scope).run();
  accounts.forEach(invalidateCompetitionMemory);
};

/** Clears the whole cache. `wipeLocalTables` deletes the table inside its own transaction. */
export const wipeGroupCache = (database: GroupCacheDatabase): void => {
  database.delete(groupCache).run();
  memory.clear();
  cacheGenerations.forEach((_generation,userId) => invalidateCompetitionMemory(userId));
};

/** Competition activation/mode changes evict ALL of this account's disposable
 * group projections, including unscoped session joins and previous generations.
 * Mounted readers observe the generation and hide previous projections immediately. */
export const evictCompetitionCache = (database: GroupCacheDatabase, userId: string): void => {
  quarantineCompetitionCache(userId);
  deleteAccountCompetitionCache(database,userId);
};

export const competitionCacheKeys = groupCacheKeys;

const quarantinedAccounts = new Set<string>();
const lostGroups = new Map<string,Set<string>>();
export const isCompetitionGroupAccessLost = (userId: string, groupId: string): boolean =>
  lostGroups.get(userId)?.has(groupId) ?? false;
const cacheGenerations = new Map<string,number>();
const cacheListeners = new Set<() => void>();
export const getCompetitionCacheGeneration = (userId: string | null): number => userId ? cacheGenerations.get(userId) ?? 0 : 0;
export const subscribeCompetitionCache = (listener: () => void): (() => void) => {
  cacheListeners.add(listener);
  return () => { cacheListeners.delete(listener); };
};
/** Upgrade removes all prior generations for this account before hydration. */
export const evictObsoleteGroupCache = (database: GroupCacheDatabase,userId: string): void => {
  database.delete(groupCache).where(and(eq(groupCache.userId,userId),notLike(groupCache.cacheKey,'%:v10:%'))).run();
  database.delete(groupCache).where(and(eq(groupCache.userId,userId),like(groupCache.cacheKey,'stream:v10:%'),
    notLike(groupCache.cacheKey,'%:incognito-v2'))).run();
  database.delete(groupCache).where(and(eq(groupCache.userId,userId),like(groupCache.cacheKey,'boards:v10:%'),
    notLike(groupCache.cacheKey,'%:places-v1'))).run();
  database.delete(groupCache).where(and(eq(groupCache.userId,userId),like(groupCache.cacheKey,'cow-%summary:v10:%'),
    notLike(groupCache.cacheKey,'cow-%summary:v10:%:places-v1:%'))).run();
  database.delete(groupCache).where(and(eq(groupCache.userId,userId),like(groupCache.cacheKey,'session:v10:%'),
    notLike(groupCache.cacheKey,'session:v10:%:incognito-v2:%'))).run();
};

export function invalidateCompetitionMemory(userId: string): void {
  forgetAccountMemory(userId);
  cacheGenerations.set(userId,getCompetitionCacheGeneration(userId) + 1);
  cacheListeners.forEach(listener => listener());
}

/** A public policy stamp persists across projection retirement, so readers of
 * different endpoints share observations even when their own cache key was absent. */
function observeCompetitionPolicy(database: GroupCacheDatabase,key: string,userId: string,payload: unknown,fetchedAtMs: number): void {
  try { observeCompetitionPolicyUnchecked(database,key,userId,payload,fetchedAtMs); }
  catch(error) {
    if(!quarantinedAccounts.has(userId)) quarantineCompetitionCache(userId);
    throw error;
  }
}
function observeCompetitionPolicyUnchecked(database: GroupCacheDatabase,key: string,userId: string,payload: unknown,fetchedAtMs: number): void {
  const rows = readClosedAccountCache(database,userId);
  const policies = new Map<string,ObservedCompetitionPolicy>();
  const projections = new Set<string>();
  for (const row of rows) {
    if (row.key.startsWith('group-policy:') && isObservedCompetitionPolicy(row.value)) policies.set(row.key.split(':')[2],row.value);
  }
  for (const row of rows) {
    if (row.key.startsWith('group-policy:')) continue;
    const observations=competitionPolicyObservations(row.key,row.value);
    const groupId=row.key.split(':')[2];
    if (!row.key.startsWith('groups:') && groupId) projections.add(groupId);
    for (const observation of observations) {
      projections.add(observation.groupId);
      const before=policies.get(observation.groupId) ?? emptyCompetitionPolicy();
      policies.set(observation.groupId,bootstrapCompetitionPolicy(before,observation));
    }
  }
  let changed=false;
  const incomingAbsoluteGroups=new Set<string>();
  for (const observation of competitionPolicyObservations(key,payload)) {
    if(observation.absolute_projection_seen) incomingAbsoluteGroups.add(observation.groupId);
    const before=policies.get(observation.groupId) ?? emptyCompetitionPolicy();
    const next=applyCompetitionPolicy(before,observation,projections.has(observation.groupId));
    changed ||= next.changed;
    policies.set(observation.groupId,next.policy);
  }
  if (changed) {
    quarantineCompetitionCache(userId);
    database.delete(groupCache).where(and(eq(groupCache.userId,userId),notLike(groupCache.cacheKey,'group-policy:v10:%'))).run();
    for (const [groupId,policy] of policies) policies.set(groupId,{ ...policy,absolute_projection_seen: incomingAbsoluteGroups.has(groupId) });
  }
  for (const [groupId,policy] of policies) {
    const cacheKey=`group-policy:v10:${groupId}`;
    const values={ cacheKey,userId,payloadJson: JSON.stringify({ ...policy,sessions: policy.sessions.slice(-256) }),fetchedAtMs };
    database.insert(groupCache).values(values).onConflictDoUpdate({ target: groupCache.cacheKey,set: values }).run();
  }
  if(changed) quarantinedAccounts.delete(userId);
}

function readClosedAccountCache(database: GroupCacheDatabase,userId: string) {
  return database.select().from(groupCache).where(eq(groupCache.userId,userId)).all()
    .sort((a,b) => b.fetchedAtMs-a.fetchedAtMs).flatMap(row => {
      try {
        const value: unknown=JSON.parse(row.payloadJson);
        return isCompetitionCachePayload(row.cacheKey,value) ? [{ key: row.cacheKey,value }] : [];
      } catch { return []; }
    });
}

/** Online-only readers publish their current public policy before displaying a page. */
export function observeGroupCompetitionPolicy(database: GroupCacheDatabase,groupId: string,userId: string,payload: unknown): number {
  if (quarantinedAccounts.has(userId)) deleteAccountCompetitionCache(database,userId);
  observeCompetitionPolicy(database,`group-read:v10:${groupId}`,userId,payload,Date.now());
  clearObservedGroupLoss(userId,`group-read:v10:${groupId}`,payload);
  return getCompetitionCacheGeneration(userId);
}

/** Account-wide fail-closed retirement also applies while SQLite is unavailable. */
export function quarantineCompetitionCache(userId: string): number {
  quarantinedAccounts.add(userId);
  invalidateCompetitionMemory(userId);
  return getCompetitionCacheGeneration(userId);
}
export function deleteAccountCompetitionCache(database: GroupCacheDatabase,userId: string): void {
  database.delete(groupCache).where(eq(groupCache.userId,userId)).run();
  forgetAccountMemory(userId);
  quarantinedAccounts.delete(userId);
}

/** Multiple mounted readers can discover the same loss. Fence once until a
 * fresh authorized response for this group; repeated denial must not refetch forever. */
export function quarantineCompetitionGroup(userId: string,groupId: string): number {
  const groups=lostGroups.get(userId) ?? new Set<string>();
  if (!groups.has(groupId)) {
    groups.add(groupId);lostGroups.set(userId,groups);
    quarantineCompetitionCache(userId);
  }
  return getCompetitionCacheGeneration(userId);
}
function clearObservedGroupLoss(userId: string,key: string,payload: unknown): void {
  const groups=lostGroups.get(userId);
  if (!groups) return;
  if (!key.startsWith('groups:')) groups.delete(key.split(':')[2]);
  for (const observation of competitionPolicyObservations(key,payload)) groups.delete(observation.groupId);
  if (groups.size===0) lostGroups.delete(userId);
}
