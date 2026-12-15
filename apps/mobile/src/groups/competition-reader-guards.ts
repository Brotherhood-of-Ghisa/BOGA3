import { isMeetStreamItemWire } from './meet-wire.ts';
import { isCoWStreamItemWire } from './cow-stream-wire.ts';
import { isAddedOneRepMaxDisplay, isNormalizedSetMetrics } from './competition-set-display.ts';

// Exact schemas are a privacy boundary, including every nested history/session.
import { isCompetitionMetric } from './competition-contract.ts';
import { isCompetitionBoardWire, isCompetitionCertificationWire, isCompetitionPerformanceWire, isCompetitionExerciseWire } from './competition-wire-guards.ts';
import type { CompetitionCertifyResultWire, CompetitionCertificationResultWire, CompetitionEventWire,
  CompetitionExerciseListWire, CompetitionExerciseWriteWire, CompetitionHistoryWire,
  CompetitionPodiumsWire, CompetitionRecordsHistoryWire, CompetitionRevisionWire, CompetitionRevisionsWire, CompetitionSessionDetailWire,
  CompetitionPeriodTotalsWire, CompetitionSessionRecordsWire, CompetitionSessionWire, CompetitionStreamWire, CompetitionWeekSummaryWire,
  GroupSharedExerciseDeleteWire, GroupSharedExerciseItemWire, GroupSharedExercisesListWire, GroupSharedExerciseWriteWire, GroupSharedLibraryWire } from './competition-wire.ts';

export { isCompetitionExerciseWire } from './competition-wire-guards.ts';

const exact = (v: unknown, fields: readonly string[]): v is Record<string, unknown> => v !== null && typeof v === 'object' &&
  !Array.isArray(v) && Object.keys(v).length === fields.length && fields.every(f => Object.prototype.hasOwnProperty.call(v,f));
const integer = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v);
const positive = (v: unknown): v is number => integer(v) && v > 0;
const count = (v: unknown) => integer(v) && v >= 0;
const id = (v: unknown): v is string => typeof v === 'string' && v.trim().length > 0;
const text = (v: unknown) => typeof v === 'string';
const nullableText = (v: unknown) => v === null || text(v);
const nullableInteger = (v: unknown) => v === null || integer(v);
const member = (v: unknown) => exact(v,['user_id','username']) && id(v.user_id) && nullableText(v.username);
const group = (v: unknown) => exact(v,['group_id','name']) && id(v.group_id) && id(v.name);
const mode = (v: unknown) => v === 'total_load' || v === 'per_side_load';
const arrayOf = (v: unknown, guard: (entry: unknown) => boolean) => Array.isArray(v) && v.every(guard);
const historicalMetric = (v: unknown) => ['weight','volume','e1rm','seconds','bodyweight_reps','relative_strength','absolute_strength'].includes(String(v));
const nullableCertification = (v: unknown) => v === null || isCompetitionCertificationWire(v);


export function isCompetitionExerciseListWire(v: unknown): v is CompetitionExerciseListWire {
  return exact(v,['contract_version','exercises']) && v.contract_version === 4 && arrayOf(v.exercises,isCompetitionExerciseWire);
}
export function isCompetitionExerciseWriteWire(v: unknown): v is CompetitionExerciseWriteWire {
  return exact(v,['contract_version','exercise']) && v.contract_version === 4 && isCompetitionExerciseWire(v.exercise);
}
export function isCompetitionCertificationResultWire(v: unknown): v is CompetitionCertificationResultWire {
  return exact(v,['contract_version','certification']) && v.contract_version === 4 && isCompetitionCertificationWire(v.certification);
}
export function isCompetitionCertifyResultWire(v: unknown): v is CompetitionCertifyResultWire {
  return exact(v,['contract_version','certification','created']) && v.contract_version === 4 &&
    isCompetitionCertificationWire(v.certification) && typeof v.created === 'boolean';
}
export function isCompetitionPodiumsWire(v: unknown): v is CompetitionPodiumsWire {
  return exact(v,['contract_version','certified','podiums']) && v.contract_version === 4 && typeof v.certified === 'boolean' &&
    arrayOf(v.podiums,p => {
      if (!exact(p,['exercise','board']) || !isCompetitionExerciseWire(p.exercise) || !isCompetitionBoardWire(p.board)) return false;
      const board = p.board, exercise = p.exercise;
      return board.group_exercise_id === exercise.group_exercise_id && board.metric === exercise.rules.default_metric && board.certified === v.certified &&
        Object.keys(exercise.rules).every(key => board.rules[key as keyof typeof board.rules] === exercise.rules[key as keyof typeof exercise.rules]);
    });
}
export function isCompetitionRevisionWire(v: unknown): v is CompetitionRevisionWire {
  if (!exact(v,['rules_revision','representation_version','rules','reason','legacy','published_at_ms','retired_at_ms']) ||
    !positive(v.rules_revision) || !(v.representation_version === 3 || v.representation_version === 4) || typeof v.legacy !== 'boolean' ||
    !['initial','activation','rules_change'].includes(String(v.reason)) || !nullableInteger(v.published_at_ms) || !nullableInteger(v.retired_at_ms)) return false;
  return exact(v.rules,['load_input_mode','bodyweight_calculations_enabled','bodyweight_contribution','default_metric']) &&
    mode(v.rules.load_input_mode) && typeof v.rules.bodyweight_calculations_enabled === 'boolean' &&
    typeof v.rules.bodyweight_contribution === 'number' && v.rules.bodyweight_contribution >= 0 && v.rules.bodyweight_contribution <= 1 &&
    historicalMetric(v.rules.default_metric) && (v.representation_version !== 4 || isCompetitionMetric(v.rules.default_metric));
}
function historyValue(v: unknown, normalized: boolean): boolean {
  const display = v !== null && typeof v === 'object' && Object.hasOwn(v, 'added_e1rm_percent_bw');
  if (!exact(v,['role','metric','unit','value','unavailable','member', ...(display ? ['added_e1rm_percent_bw'] : [])]) ||
    !isAddedOneRepMaxDisplay(v, v.metric === 'e1rm' && v.unit === 'percent_bw') ||
    !['record','leader','previous','before','after'].includes(String(v.role)) || !historicalMetric(v.metric) || !id(v.unit) ||
    typeof v.unavailable !== 'boolean' || !(v.member === null || member(v.member))) return false;
  return v.unavailable ? v.value === null : typeof v.value === 'number' && Number.isFinite(v.value) && v.value > 0 &&
    (v.metric === 'seconds' ? v.unit === 'seconds' && Number.isSafeInteger(v.value)
      : (normalized ? ['percent_bw','percent_bw_reps'] : ['kg','kg_reps','percent_bw','percent_bw_reps']).includes(v.unit));
}
function recordContext(v: unknown): boolean {
  return v === null || exact(v,['exercise','former','metrics']) && isCompetitionExerciseWire(v.exercise) && typeof v.former === 'boolean' &&
    arrayOf(v.metrics,m => exact(m,['metric','write_token','eligible','certification']) && isCompetitionMetric(m.metric) &&
      id(m.write_token) && typeof m.eligible === 'boolean' && nullableCertification(m.certification) &&
      (m.certification === null || m.certification.metric === m.metric));
}
const EVENT_FIELDS = ['event_id','sequence','kind','group','group_exercise','rules_revision','representation_version','sort_at_ms',
  'visibility','member','metric','certified','reason','related_event_id','session_id','set_id','reps','provisional','voided','values','record_context'];
function eventIdentity(v: Record<string, unknown>): boolean {
  return id(v.event_id) && positive(v.sequence) && ['record','record_voided','lead_change','link','unlink','rules_change'].includes(String(v.kind)) &&
    group(v.group) && exact(v.group_exercise,['group_exercise_id','name']) && id(v.group_exercise.group_exercise_id) && id(v.group_exercise.name) &&
    positive(v.rules_revision) && (v.representation_version === 1 || v.representation_version === 3 || v.representation_version === 4) && integer(v.sort_at_ms);
}
export function isCompetitionEventWire(v: unknown): v is CompetitionEventWire {
  return exact(v,EVENT_FIELDS) && eventIdentity(v) && (v.member === null || member(v.member)) &&
    (v.metric === null || historicalMetric(v.metric)) && (v.certified === null || typeof v.certified === 'boolean') &&
    ['reason','related_event_id','session_id','set_id'].every(f => nullableText(v[f])) && (v.reps === null || positive(v.reps)) &&
    typeof v.provisional === 'boolean' && typeof v.voided === 'boolean' && ['normalized','ordinary'].includes(String(v.visibility)) &&
    arrayOf(v.values,x => historyValue(x,v.visibility === 'normalized')) && recordContext(v.record_context);
}
export function isCompetitionRevisionsWire(v: unknown): v is CompetitionRevisionsWire {
  return exact(v,['contract_version','exercise','revisions']) && v.contract_version === 4 && isCompetitionExerciseWire(v.exercise) &&
    arrayOf(v.revisions,isCompetitionRevisionWire);
}
export function isCompetitionHistoryWire(v: unknown): v is CompetitionHistoryWire {
  if (!exact(v,['contract_version','exercise','revision','metric','certified','events','next_cursor']) || v.contract_version !== 4 ||
    !isCompetitionExerciseWire(v.exercise) || !isCompetitionRevisionWire(v.revision)) return false;
  const exercise = v.exercise, revision = v.revision;
  return historicalMetric(v.metric) && typeof v.certified === 'boolean' && arrayOf(v.events,e => isCompetitionEventWire(e) &&
    e.group_exercise.group_exercise_id === exercise.group_exercise_id && e.rules_revision === revision.rules_revision) && nullableText(v.next_cursor);
}
function sessionSet(v: unknown, normalized: boolean): boolean {
  const fields = ['set_id','order_index','reps_value','set_type','performance_status'];
  const timed = v !== null && typeof v === 'object' && Object.hasOwn(v, 'recording_mode');
  if (timed) fields.push('recording_mode', 'duration_sec', 'performed');
  const extended = normalized && v !== null && typeof v === 'object' && Object.hasOwn(v, 'normalized_metrics');
  return exact(v,normalized ? [...fields, ...(extended ? ['normalized_metrics'] : [])] : [...fields,'weight_value']) &&
    (!extended || isNormalizedSetMetrics(v.normalized_metrics)) && id(v.set_id) && count(v.order_index) && text(v.reps_value) &&
    nullableText(v.set_type) && nullableText(v.performance_status) && (normalized || text(v.weight_value)) &&
    (!timed || (['reps','hold'].includes(String(v.recording_mode)) && nullableInteger(v.duration_sec) && typeof v.performed === 'boolean'));
}
function sessionExercise(v: unknown): boolean {
  if (exact(v, ['visibility', 'size', 'variant']) ||
      (exact(v, ['visibility', 'size', 'variant', 'name']) && id(v.name))) {
    return v.visibility === 'incognito' && (v.size === 'short' || v.size === 'medium' || v.size === 'tall') &&
      integer(v.variant) && v.variant >= 0 && v.variant <= 255;
  }
  return exact(v,['session_exercise_id','exercise_definition_id','load_input_mode','name','machine_name','order_index','visibility','sets']) &&
    id(v.session_exercise_id) && (v.exercise_definition_id === null || id(v.exercise_definition_id)) &&
    (v.load_input_mode === null || mode(v.load_input_mode)) && id(v.name) && nullableText(v.machine_name) &&
    count(v.order_index) && ['ordinary','normalized'].includes(String(v.visibility)) && arrayOf(v.sets,s => sessionSet(s,v.visibility === 'normalized'));
}
export function isCompetitionSessionWire(v: unknown): v is CompetitionSessionWire {
  return exact(v,['member','session_id','gym_name','status','started_at_ms','completed_at_ms','duration_sec','exercises']) &&
    member(v.member) && id(v.session_id) && nullableText(v.gym_name) && ['draft','active','completed'].includes(String(v.status)) &&
    integer(v.started_at_ms) && nullableInteger(v.completed_at_ms) && (v.duration_sec === null || count(v.duration_sec)) && arrayOf(v.exercises,sessionExercise);
}
export function isCompetitionSessionDetailWire(v: unknown): v is CompetitionSessionDetailWire {
  return exact(v,['contract_version','group_id','session']) && v.contract_version === 4 && id(v.group_id) && isCompetitionSessionWire(v.session);
}
// A board's leader comes only from a current Volume/1RM board; `leads` means that leader's set is this record's.
function sessionRecordBoard(v: unknown, memberId: string): boolean {
  if (!exact(v,['metric','leader','leads']) || !historicalMetric(v.metric) || typeof v.leads !== 'boolean') return false;
  if (v.leader === null) return !v.leads;
  return member(v.leader) && isCompetitionMetric(v.metric) && (!v.leads || (v.leader as { user_id: string }).user_id === memberId);
}
function sessionRecord(v: unknown, memberId: string, sessionId: string): boolean {
  if (!exact(v,['event','boards']) || !isCompetitionEventWire(v.event) || !Array.isArray(v.boards) || v.boards.length === 0 ||
    !v.boards.every(board => sessionRecordBoard(board,memberId))) return false;
  const event = v.event, metrics = v.boards.map(board => (board as { metric: string }).metric);
  const recordMetrics = event.values.filter(value => value.role === 'record').map(value => value.metric);
  return event.kind === 'record' && !event.voided && event.member?.user_id === memberId && event.session_id === sessionId && event.set_id !== null &&
    new Set(metrics).size === metrics.length && recordMetrics.every(metric => metrics.includes(metric));
}
export function isCompetitionSessionRecordsWire(v: unknown): v is CompetitionSessionRecordsWire {
  return exact(v,['contract_version','group_id','member_user_id','session_id','records']) && v.contract_version === 4 &&
    id(v.group_id) && id(v.member_user_id) && id(v.session_id) &&
    arrayOf(v.records,r => sessionRecord(r,v.member_user_id as string,v.session_id as string) &&
      (r as { event: CompetitionEventWire }).event.group.group_id === v.group_id);
}
const performedSet = (v: unknown) => v === null ||
  (typeof v === 'object' && isCompetitionPerformanceWire(v,(v as { visibility?: unknown }).visibility === 'normalized'));
// A record's set follows the record's own visibility. A previous holder's may
// be stricter, never looser: a normalized record discloses no holder's kg.
function streamRecord(v: unknown, event: CompetitionEventWire): boolean {
  const normalized = event.visibility === 'normalized';
  const visibility = (set: unknown) => (set as { visibility: string }).visibility;
  const recordMetrics = event.values.filter(value => value.role === 'record').map(value => value.metric);
  return exact(v,['performance','previous','group_record_metrics']) && event.kind === 'record' && performedSet(v.performance) &&
    Array.isArray(v.group_record_metrics) && new Set(v.group_record_metrics).size === v.group_record_metrics.length &&
    v.group_record_metrics.every(metric => historicalMetric(metric) && recordMetrics.includes(metric)) &&
    (v.performance === null || visibility(v.performance) === event.visibility) &&
    arrayOf(v.previous,p => exact(p,['value','performance']) && performedSet(p.performance) &&
      (p.value as { role?: unknown }).role === 'previous' &&
      historyValue(p.value,normalized || (p.performance !== null && visibility(p.performance) === 'normalized')) &&
      (!normalized || p.performance === null || visibility(p.performance) === 'normalized'));
}
// Records log: a record lists the board's metric and is never voided; a lead
// change has a leader and matches the log's scope (on All, only the #1 changes
// a link, unlink or void made); a rules change carries nothing else.
function recordsHistoryItem(v: unknown, log: { exercise: string; metric: string; certified: boolean }): boolean {
  if (!exact(v,['event','record','previous_best']) || !isCompetitionEventWire(v.event) ||
    v.event.group_exercise.group_exercise_id !== log.exercise) return false;
  const event = v.event;
  if (event.kind === 'rules_change') return v.record === null && v.previous_best === null;
  if (event.kind === 'lead_change') return event.certified === log.certified && event.metric === log.metric &&
    (log.certified || event.reason === 'link' || event.reason === 'void') &&
    event.values.some(value => value.role === 'leader') &&
    v.record === null && v.previous_best === null;
  return event.kind === 'record' && !log.certified && !event.voided && streamRecord(v.record,event) &&
    event.values.some(value => value.role === 'record' && value.metric === log.metric) &&
    (v.previous_best === null || historyValue(v.previous_best,event.visibility === 'normalized') &&
      (v.previous_best as { role: string; metric: string }).role === 'previous' &&
      (v.previous_best as { metric: string }).metric === log.metric);
}
export function isCompetitionRecordsHistoryWire(v: unknown): v is CompetitionRecordsHistoryWire {
  if (!exact(v,['contract_version','exercise','metric','certified','items','next_cursor']) || v.contract_version !== 4 ||
    !isCompetitionExerciseWire(v.exercise) || !isCompetitionMetric(v.metric) || typeof v.certified !== 'boolean') return false;
  const log = { exercise: v.exercise.group_exercise_id, metric: v.metric, certified: v.certified };
  return arrayOf(v.items,item => recordsHistoryItem(item,log)) && nullableText(v.next_cursor);
}
// The record a withdrawal names: that member's record on that exercise, voided, with its own stream record.
function streamWithdrawn(v: unknown, event: CompetitionEventWire): boolean {
  if (event.kind !== 'record_voided') return false;
  if (v === null) return true;
  if (!exact(v,['event','record']) || !isCompetitionEventWire(v.event)) return false;
  const record = v.event;
  return record.kind === 'record' && record.voided && record.event_id === event.related_event_id &&
    record.group.group_id === event.group.group_id && record.group_exercise.group_exercise_id === event.group_exercise.group_exercise_id &&
    record.member?.user_id === event.member?.user_id && streamRecord(v.record,record);
}
function sharedExerciseMapping(v: unknown): boolean {
  return exact(v,['muscle_group_id','weight','role']) && id(v.muscle_group_id) &&
    typeof v.weight === 'number' && Number.isFinite(v.weight) && v.weight > 0 &&
    (v.role === null || ['primary','secondary','stabilizer'].includes(String(v.role)));
}
function sharedExerciseDetails(v: unknown): boolean {
  const keys = ['group_exercise_id','group_exercise_name','name','load_input_mode','bodyweight_contribution','mappings','created_at_ms'];
  if (v && typeof v === 'object' && 'recording_mode' in v) keys.push('recording_mode');
  return exact(v, keys) && (v.recording_mode === undefined || v.recording_mode === null ||
    v.recording_mode === 'reps' || v.recording_mode === 'hold') &&
    (v.group_exercise_id === null || id(v.group_exercise_id)) &&
    (v.group_exercise_name === null || id(v.group_exercise_name)) &&
    id(v.name) && mode(v.load_input_mode) &&
    typeof v.bodyweight_contribution === 'number' && Number.isFinite(v.bodyweight_contribution) &&
    v.bodyweight_contribution >= 0 && v.bodyweight_contribution <= 1 &&
    arrayOf(v.mappings,sharedExerciseMapping) &&
    integer(v.created_at_ms);
}
export function isGroupSharedExerciseItemWire(v: unknown): v is GroupSharedExerciseItemWire {
  return exact(v,['id','group_id','shared_by','exercise']) &&
    id(v.id) && id(v.group_id) && member(v.shared_by) && sharedExerciseDetails(v.exercise);
}
export function isGroupSharedExercisesListWire(v: unknown): v is GroupSharedExercisesListWire {
  return exact(v,['contract_version','group_id','shared_exercises']) &&
    v.contract_version === 4 && id(v.group_id) && arrayOf(v.shared_exercises,isGroupSharedExerciseItemWire);
}
export function isGroupSharedLibraryWire(v: unknown): v is GroupSharedLibraryWire {
  return exact(v,['contract_version','group_id','shared_exercises']) && v.contract_version === 4 && id(v.group_id) &&
    arrayOf(v.shared_exercises, item => exact(item, ['id','group_id','shared_by','exercise','recording_mode','deleted_at_ms']) &&
      item.group_id === v.group_id && id(item.id) && member(item.shared_by) && sharedExerciseDetails(item.exercise) &&
      (item.deleted_at_ms === null || integer(item.deleted_at_ms)) &&
      (item.recording_mode === null || item.recording_mode === 'reps' || item.recording_mode === 'hold'));
}
export function isGroupSharedExerciseWriteWire(v: unknown): v is GroupSharedExerciseWriteWire {
  return exact(v,['contract_version','group_id','shared_exercise']) &&
    v.contract_version === 4 && id(v.group_id) && isGroupSharedExerciseItemWire(v.shared_exercise);
}
export function isGroupSharedExerciseDeleteWire(v: unknown): v is GroupSharedExerciseDeleteWire {
  return exact(v,['contract_version','group_id','shared_exercise_id','deleted']) &&
    v.contract_version === 4 && id(v.group_id) && id(v.shared_exercise_id) && typeof v.deleted === 'boolean';
}
function streamItem(v: unknown): boolean {
  if (v && typeof v === 'object' && 'kind' in v && v.kind === 'meet') return isMeetStreamItemWire(v);
  if (v && typeof v === 'object' && 'kind' in v && v.kind === 'cow') return isCoWStreamItemWire(v);
  // A withdrawal always carries its record (v5): a page without it fails rather than hiding the card.
  if (exact(v,['kind','key','sort_at_ms','event']) && v.kind === 'competition') return id(v.key) && integer(v.sort_at_ms) &&
    isCompetitionEventWire(v.event) && v.event.event_id === v.key && v.event.kind !== 'record_voided';
  if (exact(v,['kind','key','sort_at_ms','event','record']) && v.kind === 'competition') return id(v.key) && integer(v.sort_at_ms) &&
    isCompetitionEventWire(v.event) && v.event.event_id === v.key && streamRecord(v.record,v.event);
  if (exact(v,['kind','key','sort_at_ms','event','withdrawn']) && v.kind === 'competition') return id(v.key) && integer(v.sort_at_ms) &&
    isCompetitionEventWire(v.event) && v.event.event_id === v.key && streamWithdrawn(v.withdrawn,v.event);
  if (exact(v,['kind','key','sort_at_ms','groups','session']) && v.kind === 'session') return id(v.key) && integer(v.sort_at_ms) &&
    Array.isArray(v.groups) && v.groups.length > 0 && v.groups.every(group) && isCompetitionSessionWire(v.session);
  if (exact(v,['kind','key','sort_at_ms','id','group_id','shared_by','exercise']) && v.kind === 'shared_exercise') {
    return id(v.key) && integer(v.sort_at_ms) && id(v.id) && id(v.group_id) && member(v.shared_by) && sharedExerciseDetails(v.exercise);
  }
  return exact(v,['kind','key','sort_at_ms','event','group','member']) && v.kind === 'membership' && id(v.key) && integer(v.sort_at_ms) &&
    ['joined','left','removed'].includes(String(v.event)) && group(v.group) && member(v.member);
}
export function isCompetitionStreamWire(v: unknown): v is CompetitionStreamWire {
  return exact(v,['contract_version','items','has_more','next_cursor']) && v.contract_version === 4 && arrayOf(v.items,streamItem) &&
    typeof v.has_more === 'boolean' && (v.has_more ? id(v.next_cursor) : v.next_cursor === null);
}
function weekMember(v: unknown): boolean {
  return exact(v,['rank','member','working_sets','group_records']) && positive(v.rank) && member(v.member) && count(v.working_sets) && count(v.group_records);
}
function training(v: unknown): boolean {
  return exact(v,['member','session_id','started_at_ms','gym_name','working_sets','exercise_count']) && member(v.member) && id(v.session_id) &&
    integer(v.started_at_ms) && nullableText(v.gym_name) && count(v.working_sets) && count(v.exercise_count);
}
function latest(v: unknown): boolean {
  return v === null || exact(v,['member','session_id','started_at_ms','completed_at_ms','duration_sec','gym_name','working_sets','exercise_count','group_records']) &&
    member(v.member) && id(v.session_id) && integer(v.started_at_ms) && nullableInteger(v.completed_at_ms) &&
    (v.duration_sec === null || count(v.duration_sec)) && nullableText(v.gym_name) && count(v.working_sets) && count(v.exercise_count) && arrayOf(v.group_records,isCompetitionEventWire);
}
export function isCompetitionWeekSummaryWire(v: unknown): v is CompetitionWeekSummaryWire {
  return exact(v,['contract_version','group_id','members','training_now','latest_completed']) && v.contract_version === 4 && id(v.group_id) &&
    arrayOf(v.members,weekMember) && arrayOf(v.training_now,training) && latest(v.latest_completed);
}
const periodMember = (v: unknown) => exact(v,['member','working_sets','group_records']) && member(v.member) &&
  count(v.working_sets) && count(v.group_records);
const period = (v: unknown) => exact(v,['start_ms','end_ms','members']) && integer(v.start_ms) && v.start_ms >= 0 &&
  integer(v.end_ms) && v.end_ms > v.start_ms && arrayOf(v.members,periodMember);
export function isCompetitionPeriodTotalsWire(v: unknown): v is CompetitionPeriodTotalsWire {
  return exact(v,['contract_version','group_id','periods']) && v.contract_version === 4 && id(v.group_id) &&
    Array.isArray(v.periods) && v.periods.length > 0 && v.periods.every(period);
}
