import type { ExerciseDateFormat } from '../preferences/model';
import { formatCompactDate, formatDayMonth, formatShortDate } from '../utils/local-time';
import type { MeetFields } from './api';
import type { MeetMetric, MeetWire } from './meet-wire';

/**
 * A meet's form: one date with a start and an end in the group's zone. An end
 * at or before the start ends the next day ([[meets.single-day]]). `longEnd`
 * holds the stored end of an older meet the form cannot draw (over 24 hours);
 * it is kept, read-only, until the end time is edited.
 */
export type MeetDraft = { title: string; date: string; start: string; end: string; longEnd: number | null;
  venue: string; address: string; note: string; latitude: number | null; longitude: number | null };
export const defaultMeetEnd = (start: number) => start + 3 * 3600_000;
const zoneParts = (at: number, zone: string) => {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(at);
  const part = (key: string) => parts.find(p => p.type === key)!.value;
  return { date: `${part('year')}-${part('month')}-${part('day')}`, time: `${part('hour')}:${part('minute')}` };
};
/** Convert group wall time to an instant; reject nonexistent DST times rather than shifting them. */
export function meetInstant(date: string, time: string, zone: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(time)) return null;
  const wall = Date.parse(`${date}T${time}:00Z`);
  if (!Number.isFinite(wall)) return null;
  let candidate = wall;
  for (let i = 0; i < 3; i++) {
    const actual = zoneParts(candidate, zone);
    candidate += wall - Date.parse(`${actual.date}T${actual.time}:00Z`);
  }
  const check = zoneParts(candidate, zone);
  return check.date === date && check.time === time ? candidate : null;
}
const dateLabel = (key: string, format: ExerciseDateFormat) => formatShortDate(new Date(`${key}T12:00:00`), format);
const dateKey = (label: string, format: ExerciseDateFormat) => {
  const parts = label.split('-');
  if (parts.length !== 3) return '';
  if (format === 'YYYY-MM-DD') return label;
  return `${parts[2]}-${parts[format === 'MM-DD-YYYY' ? 0 : 1]}-${parts[format === 'MM-DD-YYYY' ? 1 : 0]}`;
};
export const meetVotingCutoff = (date: string, time: string, zone: string, format: ExerciseDateFormat) =>
  date.trim() || time.trim() ? meetInstant(dateKey(date.trim(), format), time.trim(), zone) ?? undefined : null;
export function meetVotingCutoffFields(at: number, zone: string, format: ExerciseDateFormat) {
  const parts = zoneParts(at, zone);
  return { date: dateLabel(parts.date, format), time: parts.time };
}
/** The calendar day after `key` (YYYY-MM-DD): wall-calendar arithmetic, so a clock change never moves it. */
const nextDayKey = (key: string) => {
  const [year, month, day] = key.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day + 1)).toISOString().slice(0, 10);
};
/** The end's day: the start's when the end is later on the clock, else the next ([[meets.single-day]]). */
export function meetDraftEndDay(draft: Pick<MeetDraft, 'date' | 'start' | 'end'>, format: ExerciseDateFormat = 'YYYY-MM-DD'): { key: string; nextDay: boolean } | null {
  const key = dateKey(draft.date, format);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(key) || !/^\d{2}:\d{2}$/.test(draft.start) || !/^\d{2}:\d{2}$/.test(draft.end)) return null;
  return draft.end > draft.start ? { key, nextDay: false } : { key: nextDayKey(key), nextDay: true };
}
export function meetDraftFrom(meet: MeetFields, zone: string, format: ExerciseDateFormat = 'YYYY-MM-DD'): MeetDraft {
  const start = zoneParts(meet.starts_at_ms, zone); const end = zoneParts(meet.ends_at_ms, zone);
  const draft: MeetDraft = { title: meet.title ?? '', date: dateLabel(start.date, format), start: start.time, end: end.time, longEnd: null,
    venue: meet.venue_name, address: meet.address ?? '', note: meet.entry_note ?? '', latitude: meet.latitude, longitude: meet.longitude };
  return draftEnds(draft, zone, format) === meet.ends_at_ms ? draft : { ...draft, longEnd: meet.ends_at_ms };
}
const draftEnds = (draft: MeetDraft, zone: string, format: ExerciseDateFormat) => {
  if (draft.longEnd !== null) return draft.longEnd;
  const day = meetDraftEndDay(draft, format);
  return day ? meetInstant(day.key, draft.end, zone) : null;
};
/** A new meet: tomorrow at this minute for 3 hours. Whole minutes, so the form draws its end as the one-day rule reads it. */
export const emptyMeetDraft = (zone: string, format: ExerciseDateFormat = 'YYYY-MM-DD'): MeetDraft => {
  const start = Math.floor((Date.now() + 86400_000) / 60_000) * 60_000;
  return { ...meetDraftFrom({ title: null, starts_at_ms: start, ends_at_ms: defaultMeetEnd(start), venue_name: '', address: null, entry_note: null, latitude: null, longitude: null }, zone, format), longEnd: null };
};
export function meetDraftFields(draft: MeetDraft, zone: string, format: ExerciseDateFormat = 'YYYY-MM-DD'): MeetFields | null {
  const starts = meetInstant(dateKey(draft.date, format), draft.start, zone); const ends = draftEnds(draft, zone, format);
  if (starts === null || ends === null || ends <= starts || ends - starts > 7 * 86400_000 || !draft.venue.trim()) return null;
  return { title: draft.title.trim() || null, starts_at_ms: starts, ends_at_ms: ends, venue_name: draft.venue.trim(),
    address: draft.address.trim() || null, entry_note: draft.note.trim() || null, latitude: draft.latitude, longitude: draft.longitude };
}
export type MeetDraftKey = Exclude<keyof MeetDraft, 'longEnd' | 'latitude' | 'longitude'>;
/**
 * One field's edit. A long end stays as stored (the save checks it still
 * follows the start); editing the end time drops it for the one-day rule.
 * `defaultEnd` (a new meet whose end is untouched) keeps the end 3 hours on.
 */
export function updateMeetDraft(draft: MeetDraft, key: MeetDraftKey, value: string, zone: string, options: { defaultEnd: boolean; format?: ExerciseDateFormat }): MeetDraft {
  const { defaultEnd, format = 'YYYY-MM-DD' } = options;
  const next: MeetDraft = { ...draft, [key]: value };
  if (key === 'address') { next.latitude = null; next.longitude = null; }
  if (key === 'end') next.longEnd = null;
  if (defaultEnd && (key === 'date' || key === 'start')) {
    const instant = meetInstant(dateKey(next.date, format), next.start, zone);
    if (instant !== null) { next.end = zoneParts(defaultMeetEnd(instant), zone).time; next.longEnd = null; }
  }
  return next;
}
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const dayLabel = (key: string, format: ExerciseDateFormat, now: number) => {
  const date = new Date(`${key}T12:00:00`);
  const day = date.getFullYear() === new Date(now).getFullYear() ? formatDayMonth(date, format) : formatCompactDate(date, format);
  return `${WEEKDAYS[date.getDay()]} ${day}`;
};
/**
 * The form's line under the times, in the group's zone: the stored end of a
 * long meet (kept until the end time changes), or the next day's end when it
 * rolls over (`Ends Sun 7 Dec · 02:00 (next day)`); none for a same-day end.
 */
export function meetDraftEndLine(draft: MeetDraft, zone: string, format: ExerciseDateFormat = 'YYYY-MM-DD', now = Date.now()): string | null {
  if (draft.longEnd !== null) {
    const end = zoneParts(draft.longEnd, zone);
    return `Ends ${dayLabel(end.date, format, now)} · ${end.time}`;
  }
  const day = meetDraftEndDay(draft, format);
  // An end that does not exist on the clock (a spring-forward hour) draws no line; the save refuses it.
  return day?.nextDay && meetInstant(day.key, draft.end, zone) !== null ? `Ends ${dayLabel(day.key, format, now)} · ${draft.end} (next day)` : null;
}
export const sameMeetFields = (meet: MeetWire, fields: MeetFields) => Object.entries(fields).every(([key, value]) => meet[key as keyof MeetFields] === value);

export type StagedMeetChallenge = { challengeId: string; exerciseId: string; exerciseName: string; metric: MeetMetric };
