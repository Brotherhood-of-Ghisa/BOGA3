import { groupCache } from '@/src/data/schema';
import { competitionCacheKeys, evictCompetitionCache, evictGroup, groupCacheKeys, getCompetitionCacheGeneration,
  readGroupCache, writeGroupCache, observeGroupCompetitionPolicy, deleteGroupCacheEntry, wipeGroupCache,
  forgetGroupCacheMemory, invalidateCompetitionMemory, peekGroupCache, quarantineCompetitionCache,
  deleteRetiredGroupResource, getGroupResourceGeneration, isTechniquePlaybackRevoked, retireForbiddenGroupResource } from '@/src/groups/cache';
import { createInMemoryDatabase, type InMemoryDatabaseFixture } from './helpers/in-memory-db';
import { competitionGroup, competitionGroupDetail, competitionExercise, competitionSession, competitionStream,
  competitionWeek, competitionBoard,competitionEvent } from './helpers/competition-fixtures';

let fixture: InMemoryDatabaseFixture;
const put = (key: string,payload: unknown,userId = 'u1',fetchedAtMs = 1000) =>
  writeGroupCache(fixture.database,{ cacheKey: key,payload,userId,fetchedAtMs });
const raw = (key: string,payload: unknown,userId = 'u1') => fixture.database.insert(groupCache)
  .values({ cacheKey: key,payloadJson: JSON.stringify(payload),userId,fetchedAtMs: 1 }).run();
const keys = () => fixture.database.select().from(groupCache).all().filter(row => !row.cacheKey.startsWith('group-policy:')).map(row => row.cacheKey).sort();
const periodTotals = (groupId: string) => ({ contract_version: 4,group_id: groupId,
  periods: [{ start_ms: 0,end_ms: 1000,members: [{ member: { user_id: 'u1',username: 'me' },working_sets: 3,group_records: 1 }] }] });
beforeEach(() => { fixture=createInMemoryDatabase(); });
afterEach(() => fixture.close());

it('evicts every technique exercise for a disabled group and fences old reads', () => {
  const groupId = 'technique-group';
  const firstKey = groupCacheKeys.techniqueVideos(groupId,'bench');
  const otherKey = groupCacheKeys.techniqueVideos('other','bench');
  const settingsKey = groupCacheKeys.techniqueSettings(groupId);
  const list = { contract_version: 4, group_id: groupId, exercise_id: 'bench', archived: false, clips: [] };
  put(firstKey,list);
  put(otherKey,{ ...list,group_id: 'other' });
  const account = getCompetitionCacheGeneration('u1');
  const beforeDisable = getGroupResourceGeneration('u1',firstKey);
  put(settingsKey,{ contract_version: 4, group_id: groupId, group_name: 'Technique', enabled: false, contribution_cap: 3 });
  expect(getGroupResourceGeneration('u1',firstKey)).toBeGreaterThan(beforeDisable);
  expect(getGroupResourceGeneration('u1',otherKey)).toBe(account);
  expect(isTechniquePlaybackRevoked('u1',{ groupId, exerciseId: 'bench' },'clip')).toBe(true);
  expect(readGroupCache(fixture.database,firstKey,'u1')).toBeNull();
  expect(readGroupCache(fixture.database,otherKey,'u1')?.payload).toEqual({ ...list,group_id: 'other' });
  expect(readGroupCache(fixture.database,settingsKey,'u1')?.payload).toMatchObject({ enabled: false });
});

it('fences a resource denial once until a new authorized response', () => {
  const key = groupCacheKeys.techniqueVideos('technique-denied','bench');
  const generation = getGroupResourceGeneration('u1',key);
  retireForbiddenGroupResource('u1',key);
  const afterDenial = getGroupResourceGeneration('u1',key);
  expect(afterDenial).toBeGreaterThan(generation);
  retireForbiddenGroupResource('u1',key);
  expect(getGroupResourceGeneration('u1',key)).toBe(afterDenial);
  put(key,{ contract_version: 4, group_id: 'technique-denied', exercise_id: 'bench', archived: false, clips: [] });
  retireForbiddenGroupResource('u1',key);
  expect(getGroupResourceGeneration('u1',key)).toBeGreaterThan(afterDenial);
  expect(readGroupCache(fixture.database,key,'u1')).toBeNull();
  deleteRetiredGroupResource(fixture.database,'u1',key);
  expect(keys()).not.toContain(key);
});

it('withholds a disabled technique library when SQLite eviction fails', () => {
  const groupId = 'technique-eviction-failure';
  const key = groupCacheKeys.techniqueVideos(groupId,'bench');
  const settingsKey = groupCacheKeys.techniqueSettings(groupId);
  const settings = { contract_version: 4, group_id: groupId, group_name: 'Technique', enabled: false, contribution_cap: 5 };
  put(key,{ contract_version: 4, group_id: groupId, exercise_id: 'bench', archived: false, clips: [] });
  fixture.client.exec(`
    CREATE TRIGGER block_video_eviction BEFORE DELETE ON group_cache
    WHEN OLD.cache_key = '${key}'
    BEGIN SELECT RAISE(ABORT, 'Could not evict video rows'); END;
  `);
  expect(() => put(settingsKey,settings)).toThrow();
  expect(keys()).toContain(key);
  expect(peekGroupCache(key,'u1')).toBeNull();
  expect(readGroupCache(fixture.database,key,'u1')).toBeNull();
  expect(() => put(settingsKey,{ ...settings, enabled: true })).toThrow();
  expect(readGroupCache(fixture.database,key,'u1')).toBeNull();

  fixture.client.exec('DROP TRIGGER block_video_eviction');
  put(settingsKey,{ ...settings, enabled: true });
  expect(keys()).not.toContain(key);
  expect(readGroupCache(fixture.database,key,'u1')).toBeNull();
});

it.each([{}, { name: 'Deadlift' }])('reopens the exact Incognito card offline and rejects injected details %j', fields => {
  const key = groupCacheKeys.session('g1','other','s1');
  const block = { visibility: 'incognito', size: 'tall', variant: 193, ...fields };
  const session = { ...competitionSession.session, exercises: [block] };
  const payload = { ...competitionSession, session };
  put(key, payload);
  expect(readGroupCache(fixture.database,key,'u1')?.payload).toEqual(payload);
  deleteGroupCacheEntry(fixture.database, key);
  raw(key, { ...payload, session: { ...session, exercises: [{ ...block, sets: [] }] } });
  expect(readGroupCache(fixture.database,key,'u1')).toBeNull();
});

it('uses generation eight and binds sessions to the authorized group', () => {
  expect(groupCacheKeys).toBe(competitionCacheKeys);
  expect(groupCacheKeys.mine).toBe('groups:v10:mine');
  expect(groupCacheKeys.session('g1','other','s1')).toBe('session:v10:g1:incognito-v2:other:s1');
  expect(groupCacheKeys.session('g2','other','s1')).not.toBe(groupCacheKeys.session('g1','other','s1'));
  expect(groupCacheKeys).not.toHaveProperty('streamAll');
});
it.each([
  [groupCacheKeys.mine,{ groups: [competitionGroup] }],
  [groupCacheKeys.group('g1'),competitionGroupDetail],
  [groupCacheKeys.groupExercises('g1'),{ contract_version: 4,exercises: [competitionExercise] }],
  [groupCacheKeys.boards('g1'),{ contract_version: 4,certified: false,podiums: [{ exercise: competitionExercise,board: competitionBoard }] }],
  [groupCacheKeys.stream('g1'),competitionStream],
  [groupCacheKeys.session('g1','other','s1'),competitionSession],
  [groupCacheKeys.weekSummary('g1'),{ windowStartMs: 100,summary: competitionWeek }],
  [groupCacheKeys.glance('g1','week',0),periodTotals('g1')],
  [groupCacheKeys.glance('g1','week',-3),periodTotals('g1')],
])('round-trips a closed public payload: %s', (key,payload) => {
  put(key as string,payload);
  expect(readGroupCache(fixture.database,key as string,'u1')).toEqual({ payload,fetchedAtMs: 1000 });
  expect(readGroupCache(fixture.database,key as string,'u2')).toBeNull();
});
it.each([
  ['another group',groupCacheKeys.glance('g1','week',0),periodTotals('g2')],
  ['retired monthly cache',groupCacheKeys.glance('g1','week',0).replace(':week:',':month:'),periodTotals('g1')],
  ['an unknown period',groupCacheKeys.glance('g1','week',0).replace(':week:',':year:'),periodTotals('g1')],
  ['a later offset',groupCacheKeys.glance('g1','week',1),periodTotals('g1')],
  ['a padded offset',groupCacheKeys.glance('g1','week',0).replace(/:0$/,':-0'),periodTotals('g1')],
  ['a volume figure',groupCacheKeys.glance('g1','week',0),{ ...periodTotals('g1'),volume_kg_reps: 5 }],
])('refuses an At a glance entry for %s', (_label,key,payload) => {
  expect(() => put(key,payload)).toThrow('Unsafe group cache payload.');
  raw(key,payload);
  expect(readGroupCache(fixture.database,key,'u1')).toBeNull();
});
it('keeps podiums under the All scope only', () => {
  expect(groupCacheKeys.boards('g1')).toBe('boards:v10:g1:all:places-v1');
  const certified={ contract_version: 4,certified: true,podiums: [] };
  expect(() => put(groupCacheKeys.boards('g1'),certified)).toThrow('Unsafe group cache payload.');
  // The key podiums used before they read All is never read again.
  raw('boards:v10:g1',{ ...certified,certified: false });
  expect(readGroupCache(fixture.database,'boards:v10:g1','u1')).toBeNull();
});
it('upserts owner and fetch time without exposing the earlier account', () => {
  put(groupCacheKeys.mine,{ groups: [competitionGroup] });
  const payload={ groups: [] };
  put(groupCacheKeys.mine,payload,'u2',2000);
  expect(readGroupCache(fixture.database,groupCacheKeys.mine,'u1')).toBeNull();
  expect(readGroupCache(fixture.database,groupCacheKeys.mine,'u2')).toEqual({ payload,fetchedAtMs: 2000 });
});
it.each(['v1','v2','v3','v4','v5','v6','v7'])('deletes prior generation %s before hydration', version => {
  raw(`stream:${version}:g1`,{ normalized_load_kg: 91 });
  raw(`stream:${version}:g2`,{ private_audit: true },'u2');
  expect(readGroupCache(fixture.database,groupCacheKeys.stream('g1'),'u1')).toBeNull();
  expect(keys()).toEqual([`stream:${version}:g2`]);
});
it('deletes malformed JSON without returning its contents as an error', () => {
  fixture.database.insert(groupCache).values({ cacheKey: groupCacheKeys.mine,payloadJson: '{ private: 80',userId: 'u1',fetchedAtMs: 1 }).run();
  expect(readGroupCache(fixture.database,groupCacheKeys.mine,'u1')).toBeNull();
  expect(keys()).toEqual([]);
});
it.each([
  ['unknown envelope field',{ ...competitionSession,private_audit: {} }],
  ['normalized raw load',{ ...competitionSession,session: { ...competitionSession.session,exercises: [{ ...competitionSession.session.exercises[0],sets: [{ ...competitionSession.session.exercises[0].sets[0],weight_value: '80' }] }] } }],
  ['wrong group',{ ...competitionSession,group_id: 'g2' }],
  ['wrong session',{ ...competitionSession,session: { ...competitionSession.session,session_id: 'other-session' } }],
  ['unknown version',{ ...competitionSession,contract_version: 9 }],
])('rejects and evicts unsafe disk data: %s', (_label,payload) => {
  const key=groupCacheKeys.session('g1','other','s1');
  raw(key,payload);
  expect(readGroupCache(fixture.database,key,'u1')).toBeNull();
  expect(keys()).toEqual([]);
  expect(() => put(key,payload)).toThrow('Unsafe group cache payload.');
});
it('an observed revision change retires all account projections and notifies mounted readers', () => {
  const catalogue={ contract_version: 4,exercises: [competitionExercise] };
  put(groupCacheKeys.groupExercises('g1'),catalogue);
  put(groupCacheKeys.stream('g1'),competitionStream);
  put(groupCacheKeys.session('g1','other','s1'),competitionSession);
  const generation=getCompetitionCacheGeneration('u1');
  put(groupCacheKeys.groupExercises('g1'),{ ...catalogue,exercises: [{ ...competitionExercise,published_revision: 3,rules: { ...competitionExercise.rules,rules_revision: 3 } }] });
  expect(keys()).toEqual([groupCacheKeys.groupExercises('g1')]);
  expect(getCompetitionCacheGeneration('u1')).toBe(generation+1);
});
it('switch changes from My groups invalidate projections even before opening the group', () => {
  put(groupCacheKeys.mine,{ groups: [competitionGroup] });
  put(groupCacheKeys.stream('g1'),competitionStream);
  put(groupCacheKeys.mine,{ groups: [{ ...competitionGroup,bodyweight_calculations_enabled: false }] });
  expect(keys()).toEqual([groupCacheKeys.mine]);
});
it('access loss drops group projections and every session join; local links remain untouched', () => {
  put(groupCacheKeys.group('g1'),competitionGroupDetail);
  put(groupCacheKeys.stream('g1'),competitionStream);
  put(groupCacheKeys.session('g1','other','s1'),competitionSession);
  put(groupCacheKeys.glance('g1','week',0),periodTotals('g1'));
  put(groupCacheKeys.glance('g1','week',-2),periodTotals('g1'));
  put(groupCacheKeys.glance('g10','week',0),periodTotals('g10'));
  put(groupCacheKeys.boards('g1'),{ contract_version: 4,certified: false,podiums: [] });
  // Certified podiums cached before the page read All.
  raw('boards:v10:g1',{ contract_version: 4,certified: true,podiums: [] });
  put(groupCacheKeys.mine,{ groups: [competitionGroup] });
  put(groupCacheKeys.workoutShare,{ session_id: 's1', shared: true, membership_periods: [] });
  evictGroup(fixture.database,'g1');
  // Every At a glance entry of g1 goes; g10's (a longer id with the same prefix) stays.
  expect(keys()).toEqual([groupCacheKeys.glance('g10','week',0),groupCacheKeys.mine].sort());
});
it('account eviction, entry deletion and a wipe have distinct scopes', () => {
  put(groupCacheKeys.mine,{ groups: [] });
  put(groupCacheKeys.stream('g1'),competitionStream,'u2');
  evictCompetitionCache(fixture.database,'u1');
  expect(keys()).toEqual([groupCacheKeys.stream('g1')]);
  deleteGroupCacheEntry(fixture.database,groupCacheKeys.stream('g1'));
  expect(keys()).toEqual([]);
  put(groupCacheKeys.mine,{ groups: [] });
  wipeGroupCache(fixture.database);
  expect(keys()).toEqual([]);
});

it('a normalized stream observation retires a cached ordinary full session for the same exercise', () => {
  const ordinary={ ...competitionSession,session: { ...competitionSession.session,exercises: [{
    ...competitionSession.session.exercises[0],visibility: 'ordinary',sets: [{ ...competitionSession.session.exercises[0].sets[0],weight_value: '20' }]
  }] } };
  put(groupCacheKeys.session('g1','other','s1'),ordinary);
  put(groupCacheKeys.stream('g1'),competitionStream);
  expect(readGroupCache(fixture.database,groupCacheKeys.session('g1','other','s1'),'u1')).toBeNull();
  expect(keys()).toEqual([groupCacheKeys.stream('g1')]);
});
it('first observed normalized catalogue retires unproven session disclosure even with no earlier catalogue key', () => {
  put(groupCacheKeys.session('g1','other','s1'),competitionSession);
  put(groupCacheKeys.groupExercises('g1'),{ contract_version: 4,exercises: [competitionExercise] });
  expect(keys()).toEqual([groupCacheKeys.groupExercises('g1')]);
});
it('matching standards from a second reader do not repeatedly evict compatible projections', () => {
  put(groupCacheKeys.groupExercises('g1'),{ contract_version: 4,exercises: [competitionExercise] });
  put(groupCacheKeys.stream('g1'),competitionStream);
  put(groupCacheKeys.groupExercises('g1'),{ contract_version: 4,exercises: [competitionExercise] });
  put(groupCacheKeys.boards('g1'),{ contract_version: 4,certified: false,podiums: [{ exercise: competitionExercise,board: competitionBoard }] });
  expect(keys()).toEqual([groupCacheKeys.boards('g1'),groupCacheKeys.groupExercises('g1'),groupCacheKeys.stream('g1')].sort());
});

it.each(['catalogue','board','record'])('zero-contribution %s does not infer global Off in an On group',reader=>{
  const zero={ ...competitionExercise,rules: { ...competitionExercise.rules,bodyweight_contribution: 0,bodyweight_calculations_enabled: false } };
  const ordinaryBoard={ ...competitionBoard,rules: zero.rules,entries: [{ ...competitionBoard.entries[0],unit: 'kg',
    performance: { ...competitionBoard.entries[0].performance,visibility: 'ordinary',weight_value: '20' } }] };
  delete ordinaryBoard.entries[0].added_e1rm_percent_bw;
  const key=reader==='catalogue'?groupCacheKeys.groupExercises('g1'):reader==='board'?groupCacheKeys.boards('g1'):groupCacheKeys.stream('g1');
  const projection=reader==='catalogue'?{ contract_version: 4,exercises: [zero] }
    :reader==='board'?{ contract_version: 4,certified: false,podiums: [{ exercise: zero,board: ordinaryBoard }] }
    :{ ...competitionStream,items: [{ kind: 'competition',key: competitionEvent.event_id,sort_at_ms: 2000,event: {
      ...competitionEvent,record_context: { ...competitionEvent.record_context!,exercise: zero } } }] };
  put(groupCacheKeys.mine,{ groups: [competitionGroup] });
  const generation=getCompetitionCacheGeneration('u1');
  for(let cycle=0;cycle<3;cycle++){
    put(key,projection);put(groupCacheKeys.mine,{ groups: [competitionGroup] });
  }
  expect(getCompetitionCacheGeneration('u1')).toBe(generation);
  expect(readGroupCache(fixture.database,key,'u1')?.payload).toEqual(projection);
});
it('mixed positive and zero standards infer the preference only from positive comparisons',()=>{
  put(groupCacheKeys.mine,{ groups: [competitionGroup] });
  const generation=getCompetitionCacheGeneration('u1');
  const zero={ ...competitionExercise,group_exercise_id: 'zero',rules: { ...competitionExercise.rules,bodyweight_contribution: 0,bodyweight_calculations_enabled: false } };
  const catalogue={ contract_version: 4,exercises: [zero,competitionExercise] };
  put(groupCacheKeys.groupExercises('g1'),catalogue);put(groupCacheKeys.mine,{ groups: [competitionGroup] });
  // One new positive standard may conservatively retire unknown projections; repeated evidence is compatible.
  const known=getCompetitionCacheGeneration('u1');expect(known).toBeGreaterThanOrEqual(generation);
  put(groupCacheKeys.groupExercises('g1'),catalogue);put(groupCacheKeys.mine,{ groups: [competitionGroup] });
  expect(getCompetitionCacheGeneration('u1')).toBe(known);
});

it('new normalized source evidence retires another ordinary session despite unchanged On rules and known normalized content',()=>{
  put(groupCacheKeys.mine,{ groups: [competitionGroup] });
  put(groupCacheKeys.groupExercises('g1'),{ contract_version: 4,exercises: [competitionExercise] });
  put(groupCacheKeys.stream('g1'),competitionStream);
  const ordinary={ ...competitionSession,session: { ...competitionSession.session,session_id: 'absolute-session',exercises: [{
    ...competitionSession.session.exercises[0],session_exercise_id: 'absolute-exercise',visibility: 'ordinary',
    sets: [{ ...competitionSession.session.exercises[0].sets[0],weight_value: '20' }]
  }] } };
  const key=groupCacheKeys.session('g1','other','absolute-session');put(key,ordinary);
  const epoch=getCompetitionCacheGeneration('u1');
  const normalized={ ...competitionSession,session: { ...competitionSession.session,session_id: 'new-normalized-session',exercises: [{
    ...competitionSession.session.exercises[0],session_exercise_id: 'new-normalized-exercise'
  }] } };
  observeGroupCompetitionPolicy(fixture.database,'g1','u1',normalized);
  expect(getCompetitionCacheGeneration('u1')).toBe(epoch+1);expect(readGroupCache(fixture.database,key,'u1')).toBeNull();
  const compatible={ ...normalized,session: { ...normalized.session,session_id: 'next-normalized-session' } };
  observeGroupCompetitionPolicy(fixture.database,'g1','u1',compatible);
  expect(getCompetitionCacheGeneration('u1')).toBe(epoch+1);
});
it('online-only absolute boards keep the disclosure flag until projection retirement',()=>{
  const absolute={ ...competitionBoard,rules: { ...competitionBoard.rules,bodyweight_calculations_enabled: false },entries: [{
    ...competitionBoard.entries[0],unit: 'kg',performance: { ...competitionBoard.entries[0].performance,visibility: 'ordinary',weight_value: '20' }
  }] };
  delete absolute.entries[0].added_e1rm_percent_bw;
  observeGroupCompetitionPolicy(fixture.database,'g1','u1',absolute);
  const epoch=getCompetitionCacheGeneration('u1');
  observeGroupCompetitionPolicy(fixture.database,'g1','u1',competitionStream);
  expect(getCompetitionCacheGeneration('u1')).toBe(epoch+1);
  observeGroupCompetitionPolicy(fixture.database,'g1','u1',{ ...competitionSession,session: { ...competitionSession.session,session_id: 'next' } });
  expect(getCompetitionCacheGeneration('u1')).toBe(epoch+1);
});


it('round-trips safe normalized projections and rejects a private nested counterpart', () => {
  const exercise = competitionSession.session.exercises[0];
  const metrics = { added_load_percent_bw: 25, e1rm_percent_bw: 145.7, volume_percent_bw_reps: 625 };
  const payload = { ...competitionSession, session: { ...competitionSession.session, exercises: [{ ...exercise,
    visibility: 'normalized' as const, sets: exercise.sets.map(set => ({ ...set, normalized_metrics: metrics })) }] } };
  const key = groupCacheKeys.session('g1', 'other', 's1');
  put(key, payload);
  expect(readGroupCache(fixture.database, key, 'u1')?.payload).toEqual(payload);
  const poisoned = { ...payload, session: { ...payload.session, exercises: [{ ...payload.session.exercises[0],
    sets: exercise.sets.map(set => ({ ...set, normalized_metrics: { ...metrics, body_weight_kg: 80 } })) }] } };
  expect(() => put(key, poisoned)).toThrow('Unsafe group cache payload.');
  raw('session:v10:g1:other:s1', { ...payload, session: { ...payload.session, status: 'active' } });
  expect(readGroupCache(fixture.database, 'session:v10:g1:other:s1', 'u1')).toBeNull();
  raw('session:v6:g1:other:old', payload);
  expect(readGroupCache(fixture.database, 'session:v6:g1:other:old', 'u1')).toBeNull();
});

describe('the in-memory mirror', () => {
  const mine = { groups: [competitionGroup] };
  it('holds what this run read or wrote, per account, and drops it with the rows', () => {
    expect(peekGroupCache(groupCacheKeys.mine,'u1')).toBeNull();
    put(groupCacheKeys.mine,mine);
    expect(peekGroupCache(groupCacheKeys.mine,'u1')).toEqual({ payload: mine,fetchedAtMs: 1000 });
    expect(peekGroupCache(groupCacheKeys.mine,'u2')).toBeNull();

    deleteGroupCacheEntry(fixture.database,groupCacheKeys.mine);
    expect(peekGroupCache(groupCacheKeys.mine,'u1')).toBeNull();

    raw(groupCacheKeys.mine,mine);
    readGroupCache(fixture.database,groupCacheKeys.mine,'u1');
    expect(peekGroupCache(groupCacheKeys.mine,'u1')).toEqual({ payload: mine,fetchedAtMs: 1 });
    fixture.database.delete(groupCache).run();
    // A read that finds the row gone drops it too.
    readGroupCache(fixture.database,groupCacheKeys.mine,'u1');
    expect(peekGroupCache(groupCacheKeys.mine,'u1')).toBeNull();
  });
  it('a write by another account replaces the first owner', () => {
    put(groupCacheKeys.mine,mine,'u1');
    put(groupCacheKeys.mine,mine,'u2');
    expect(peekGroupCache(groupCacheKeys.mine,'u1')).toBeNull();
    expect(peekGroupCache(groupCacheKeys.mine,'u2')).not.toBeNull();
  });
  it.each([
    ['a generation bump',() => invalidateCompetitionMemory('u1')],
    ['a quarantine',() => quarantineCompetitionCache('u1')],
    ['a competition eviction',() => evictCompetitionCache(fixture.database,'u1')],
    ['a group eviction',() => evictGroup(fixture.database,'g1')],
    ['a cache wipe',() => wipeGroupCache(fixture.database)],
    ['a local-store wipe',() => forgetGroupCacheMemory()],
  ])('forgets the account after %s', (_label,evict) => {
    put(groupCacheKeys.group('g1'),competitionGroupDetail);
    evict();
    expect(peekGroupCache(groupCacheKeys.group('g1'),'u1')).toBeNull();
  });
});
