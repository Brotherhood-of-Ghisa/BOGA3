import { isCompetitionMetric, type CompetitionMetric } from './competition-contract';
import { isCompetitionEventWire, isCompetitionSessionWire } from './competition-reader-guards';
import type { CompetitionEventWire, CompetitionSessionWire } from './competition-wire';

export const WORKOUT_CHEERS = [
  { emoji: '🙌', label: 'Raise hands', id: 'raise' },
  { emoji: '💪', label: 'Flex', id: 'flex' },
  { emoji: '🔥', label: 'Fire', id: 'fire' },
  { emoji: '🤡', label: 'Clown', id: 'clown' },
] as const;
export type WorkoutCheer = typeof WORKOUT_CHEERS[number]['emoji'];
export type WorkoutWatchCheer = {
  id: string;
  name: string;
  mine: boolean;
  emoji: WorkoutCheer;
  sent_at_ms: number;
};
export type WorkoutWatchScope = { groupId: string; memberId: string; sessionId: string };
export type WorkoutWatchRecord = {
  event: CompetitionEventWire;
  group_record_metrics: CompetitionMetric[];
};
export type WorkoutWatch = {
  watch_id: string;
  session: CompetitionSessionWire;
  records: WorkoutWatchRecord[];
  cheers: WorkoutWatchCheer[];
};
type Watcher = { id: string; name: string };
export type WorkoutAudienceCheer = Watcher & { emoji: WorkoutCheer; group_name: string | null };
export type WorkoutAudience = { viewers: Watcher[]; cheers: WorkoutAudienceCheer[] };
export type WorkoutShareState = {
  session_id: string;
  shared: boolean;
  membership_periods: { joined_at_ms: number; ended_at_ms: number | null }[];
};

const exact = (value: unknown, keys: string[]): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value) &&
  Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
const text = (value: unknown): value is string => typeof value === 'string' && value.trim() !== '';

function isWatchRecord(value: unknown): value is WorkoutWatchRecord {
  return exact(value, ['event', 'group_record_metrics']) && isCompetitionEventWire(value.event) &&
    value.event.kind === 'record' && value.event.provisional && !value.event.voided &&
    Array.isArray(value.group_record_metrics) && value.group_record_metrics.every(isCompetitionMetric);
}

const isCheerEmoji = (value: unknown): value is WorkoutCheer =>
  WORKOUT_CHEERS.some(({ emoji }) => emoji === value);

const isWatchCheer = (value: unknown): value is WorkoutWatchCheer =>
  exact(value, ['id', 'name', 'mine', 'emoji', 'sent_at_ms']) && text(value.id) && text(value.name) &&
  typeof value.mine === 'boolean' && isCheerEmoji(value.emoji) &&
  typeof value.sent_at_ms === 'number' && Number.isInteger(value.sent_at_ms) && Number.isFinite(new Date(value.sent_at_ms).getTime());

export function isWorkoutWatch(value: unknown): value is WorkoutWatch | null {
  return value === null || (exact(value, ['watch_id', 'session', 'records', 'cheers']) && text(value.watch_id) &&
    isCompetitionSessionWire(value.session) && value.session.status === 'active' &&
    Array.isArray(value.records) && value.records.every(isWatchRecord) &&
    Array.isArray(value.cheers) && value.cheers.length <= 5 && value.cheers.every(isWatchCheer));
}

export function matchesWorkoutWatch(watch: WorkoutWatch | null, scope: WorkoutWatchScope, watchId: string | null): boolean {
  return !watch || ((watchId === null || watch.watch_id === watchId) &&
    watch.session.member.user_id === scope.memberId && watch.session.session_id === scope.sessionId &&
    watch.records.every(({ event }) => event.group.group_id === scope.groupId &&
      event.member?.user_id === scope.memberId && event.session_id === scope.sessionId));
}

const isWatcher = (value: unknown): value is Watcher =>
  exact(value, ['id', 'name']) && text(value.id) && text(value.name);

const isCheer = (value: unknown): value is WorkoutAudienceCheer =>
  exact(value, ['id', 'name', 'emoji', 'group_name']) && text(value.id) && text(value.name) &&
  isCheerEmoji(value.emoji) && (value.group_name === null || typeof value.group_name === 'string');

export function isWorkoutAudience(value: unknown): value is WorkoutAudience {
  return exact(value, ['viewers', 'cheers']) && Array.isArray(value.viewers) && value.viewers.every(isWatcher) &&
    Array.isArray(value.cheers) && value.cheers.every(isCheer);
}

function isMembershipPeriod(value: unknown): boolean {
  return exact(value, ['joined_at_ms', 'ended_at_ms']) && Number.isSafeInteger(value.joined_at_ms) &&
    (value.ended_at_ms === null || Number.isSafeInteger(value.ended_at_ms));
}

export function isWorkoutShareState(value: unknown): value is WorkoutShareState {
  return exact(value, ['session_id', 'shared', 'membership_periods']) && text(value.session_id) &&
    typeof value.shared === 'boolean' && Array.isArray(value.membership_periods) &&
    value.membership_periods.every(isMembershipPeriod);
}
