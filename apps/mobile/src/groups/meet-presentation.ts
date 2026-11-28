import type { Href } from 'expo-router';
import type { GroupRole } from './types';
import type { MeetChallengeWire, MeetMetric, MeetState, MeetStreamItemWire, MeetWire } from './meet-wire';
import type { ExerciseDateFormat } from '../preferences/model';
import { formatClockTime, formatCompactDate, formatDayMonth, formatShortDate } from '../utils/local-time';

export const meetHref = (groupId: string, meetId?: string): Href =>
  `/group/${encodeURIComponent(groupId)}/meets${meetId ? `/${encodeURIComponent(meetId)}` : ''}` as Href;
export const meetScheduleHref = (groupId: string, meetId?: string): Href =>
  `/group/${encodeURIComponent(groupId)}/meets/schedule${meetId ? `?meetId=${encodeURIComponent(meetId)}` : ''}` as Href;
export const meetTitle = (meet: Pick<MeetWire, 'title'>) => meet.title || 'Meet';
export const MEET_METRICS: Record<MeetMetric, string> = { e1rm: 'Best 1RM', weight: 'Best weight', reps: 'Max reps', volume: 'Volume', seconds: 'Hold seconds' };
export const meetMetrics = (hold: boolean): MeetMetric[] => hold ? ['seconds'] : ['e1rm', 'weight', 'reps', 'volume'];
export function meetState(meet: Pick<MeetWire, 'cancelled_at_ms' | 'starts_at_ms' | 'ends_at_ms' | 'cutoff_at_ms'>, now = Date.now()): MeetState {
  if (meet.cancelled_at_ms !== null) return 'cancelled';
  if (now < meet.starts_at_ms) return 'scheduled';
  if (now < meet.ends_at_ms) return 'live';
  return now < meet.cutoff_at_ms ? 'finalizing' : 'final';
}
export function meetPermissions(meet: MeetWire, role: GroupRole, now = Date.now()) {
  const state = meetState(meet, now);
  const manager = role === 'owner' || role === 'admin';
  return { manager, fields: manager && ['scheduled', 'live'].includes(state),
    cancel: manager && state === 'scheduled', refreshResults: manager && state === 'final', challenges: state !== 'cancelled',
    join: state !== 'cancelled' && now < meet.cutoff_at_ms };
}
export const canEditMeetChallenge = (challenge: MeetChallengeWire, role: GroupRole, userId: string) =>
  role === 'owner' || role === 'admin' || challenge.author?.user_id === userId;

/** A meet instant in the device's own zone ([[meets.local-time]]), in the user's calendar-date format. */
export function meetDate(at: number, format: ExerciseDateFormat, numeric = false): string {
  const date = new Date(at);
  return `${numeric ? formatShortDate(date, format) : formatCompactDate(date, format)} · ${formatClockTime(at)}`;
}
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const SPOKEN_WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const dayKey = (date: Date) => `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
const DAY_MS = 86_400_000;

/**
 * A meet's window on one line, in the device's zone ([[meets.local-time]]):
 * `Sat 14 Dec · 18:00 – 23:59`. An end on the next day names its weekday
 * (`– Sun 02:00`); a later end names its date. The year shows only when it is
 * not the current one. `spoken` writes the weekdays out for VoiceOver.
 */
export function meetWhen(meet: Pick<MeetWire, 'starts_at_ms' | 'ends_at_ms'>, format: ExerciseDateFormat, now = Date.now(), spoken = false): string {
  const start = new Date(meet.starts_at_ms); const end = new Date(meet.ends_at_ms);
  const weekday = (date: Date) => (spoken ? SPOKEN_WEEKDAYS : WEEKDAYS)[date.getDay()];
  const day = (date: Date) => date.getFullYear() === new Date(now).getFullYear() ? formatDayMonth(date, format) : formatCompactDate(date, format);
  const startLabel = `${weekday(start)} ${day(start)} · ${formatClockTime(meet.starts_at_ms)}`;
  const nextDay = new Date(start.getFullYear(), start.getMonth(), start.getDate() + 1, 12);
  const endClock = formatClockTime(meet.ends_at_ms);
  if (dayKey(end) === dayKey(start)) return `${startLabel} – ${endClock}`;
  if (dayKey(end) === dayKey(nextDay) && meet.ends_at_ms - meet.starts_at_ms <= DAY_MS) return `${startLabel} – ${weekday(end)} ${endClock}`;
  return `${startLabel} – ${weekday(end)} ${day(end)} · ${endClock}`;
}
export function meetCaption(meet: MeetWire, format: ExerciseDateFormat, now = Date.now(), numeric = false) {
  const state = meetState(meet, now);
  if (state === 'finalizing') return `Standings so far · final at ${meetDate(meet.cutoff_at_ms, format, numeric)}`;
  return { scheduled: 'Scheduled', live: 'Live', final: 'Final', cancelled: 'Cancelled' }[state];
}
/**
 * The status a meet card names: `live` (marked as in progress), or a `tag` for
 * a cancelled meet or one whose results are still settling; a scheduled or
 * final meet names none — its section says which it is.
 */
export function meetCardStatus(meet: MeetWire, format: ExerciseDateFormat, now = Date.now()): { kind: 'live' | 'tag'; label: string } | null {
  const state = meetState(meet, now);
  if (state === 'live') return { kind: 'live', label: `Live · ends ${formatClockTime(meet.ends_at_ms)}` };
  if (state === 'finalizing' || state === 'cancelled') return { kind: 'tag', label: meetCaption(meet, format, now) };
  return null;
}
export const MEET_STREAM_LABELS: Record<MeetStreamItemWire['event'], string> = {
  scheduled: 'Meet scheduled', on: 'Meet is on', results: 'Meet results', cancelled: 'Meet cancelled',
  results_refreshed: 'Results refreshed', challenge_changed: 'Challenge changed',
};
export function meetWriteMessage(code: string, offline = false) {
  if (offline) return "You're offline. Connect to the internet and try again.";
  if (code === 'CONFLICT') return 'This meet changed. Refresh and review before saving again. Your input is kept.';
  if (code === 'DUPLICATE') return 'This exercise and metric already has a challenge.';
  if (code === 'FORBIDDEN') return "You can't make this change. Refresh the meet.";
  if (code === 'VALIDATION') return 'Check the fields and try again.';
  if (code === 'NETWORK' || code === 'INTERNAL') return "Couldn't confirm the change. Check status before trying again.";
  return "Couldn't save. Refresh and try again.";
}
