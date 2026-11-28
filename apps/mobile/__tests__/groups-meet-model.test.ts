import { checkMeetAddress, meetMapsUrl } from '@/src/groups/meet-location';
import { defaultMeetEnd, emptyMeetDraft, meetDraftFields, meetDraftFrom, meetInstant, updateMeetDraft } from '@/src/groups/meet-draft';
import { canEditMeetChallenge, meetCaption, meetCardStatus, meetDate, meetWhen, meetMetrics, meetPermissions, meetState, meetWriteMessage } from '@/src/groups/meet-presentation';
import { formatClockTime } from '@/src/utils/local-time';
import { groupCacheKeys, evictGroup, readGroupCache, writeGroupCache } from '@/src/groups/cache';
import { meetDetailFixture, meetFixture } from './helpers/meet-fixtures';
import { createInMemoryDatabase } from './helpers/in-memory-db';
jest.mock('expo-location', () => ({ geocodeAsync: jest.fn(), reverseGeocodeAsync: jest.fn(), getForegroundPermissionsAsync: jest.fn() }));
const meet = meetFixture();
it('derives lifecycle and permitted fields at exact boundaries independent of cached state', () => {
  const points = [meet.starts_at_ms - 1, meet.starts_at_ms, meet.ends_at_ms, meet.cutoff_at_ms];
  expect(points.map(now => meetState(meet, now))).toEqual(['scheduled', 'live', 'finalizing', 'final']);
  expect(meetState({ ...meet, cancelled_at_ms: 1 })).toBe('cancelled');
  expect(points.map(now => meetPermissions(meet, 'admin', now).fields)).toEqual([true, true, false, false]);
  expect(points.map(now => meetPermissions(meet, 'owner', now).cancel)).toEqual([true, false, false, false]);
  expect(points.map(now => meetPermissions(meet, 'member', now).join)).toEqual([true, true, true, false]);
  expect(meetPermissions(meet, 'member', 1).fields).toBe(false);
  expect(meetPermissions(meet, 'member', meet.cutoff_at_ms).challenges).toBe(true);
  expect(meetPermissions({ ...meet, cancelled_at_ms: 1 }, 'owner').challenges).toBe(false);
  const challenge = meetDetailFixture().challenges[0];
  expect(['owner', 'admin', 'member'].map(role => canEditMeetChallenge(challenge, role as 'owner' | 'admin' | 'member', 'other'))).toEqual([true, true, false]);
  expect(canEditMeetChallenge(challenge, 'member', 'u1')).toBe(true);
});
it('shows device time, date preference, three-hour end and DST-valid wall times', () => {
  // Jest runs in Europe/London (BST on 1 Oct): the device's zone, never the group's.
  expect(meetDate(Date.parse('2026-10-01T00:00:00Z'), 'DD-MM-YYYY')).toBe('1 Oct 26 · 01:00');
  expect(meetCaption(meet, 'DD-MM-YYYY', meet.ends_at_ms)).toContain('Standings so far · final at');
  expect(meetMetrics(true)).toEqual(['seconds']); expect(meetMetrics(false)).toEqual(['e1rm', 'weight', 'reps', 'volume']);
  expect(defaultMeetEnd(0)).toBe(10800000);
  expect(meetInstant('2026-03-29', '01:30', 'Europe/London')).toBeNull();
  expect(meetInstant('2026-02-31', '12:00', 'UTC')).toBeNull();
  expect(meetInstant('2026-10-01', '12:00', 'Europe/London')).toBe(Date.parse('2026-10-01T11:00:00Z'));
  let draft = meetDraftFrom(meet, 'UTC');
  expect(meetDraftFields(draft, 'UTC')).toMatchObject({ starts_at_ms: meet.starts_at_ms, ends_at_ms: meet.ends_at_ms });
  draft = updateMeetDraft(draft, 'start', '23:00', 'UTC', { defaultEnd: true });
  expect(draft.end).toBe('02:00'); expect(draft.endDate).not.toBe(draft.date);
  expect(meetDraftFields({ ...draft, venue: '' }, 'UTC')).toBeNull();
  expect(updateMeetDraft({ ...draft, latitude: 1, longitude: 2 }, 'address', 'New place', 'UTC', { defaultEnd: false })).toMatchObject({ latitude: null, longitude: null });
  expect(emptyMeetDraft('UTC').venue).toBe('');
});
it('names only the exceptional states on a meet card: live with its end, settling and cancelled as a tag', () => {
  expect(meetCardStatus(meet, 'DD-MM-YYYY', meet.starts_at_ms - 1)).toBeNull();
  expect(meetCardStatus(meet, 'DD-MM-YYYY', meet.starts_at_ms)).toEqual({ kind: 'live', label: `Live · ends ${formatClockTime(meet.ends_at_ms)}` });
  expect(meetCardStatus(meet, 'DD-MM-YYYY', meet.ends_at_ms)).toEqual({ kind: 'tag', label: meetCaption(meet, 'DD-MM-YYYY', meet.ends_at_ms) });
  expect(meetCardStatus(meet, 'DD-MM-YYYY', meet.cutoff_at_ms)).toBeNull();
  expect(meetCardStatus({ ...meet, cancelled_at_ms: 1 }, 'DD-MM-YYYY')).toEqual({ kind: 'tag', label: 'Cancelled' });
});
it('explains duplicate/conflict/offline without replacing input', () => {
  expect(meetWriteMessage('DUPLICATE')).toContain('exercise and metric'); expect(meetWriteMessage('CONFLICT')).toContain('input is kept');
  expect(meetWriteMessage('NETWORK', true)).toContain('offline');
});
it('checks addresses without ever requesting permission, preserving text on no match/error/offline', async () => {
  const geocoder = { geocodeAsync: jest.fn().mockResolvedValue([{ latitude: 51, longitude: -1 }]), reverseGeocodeAsync: jest.fn().mockResolvedValue([{ name: 'Gym', city: 'Oxford' }]), getForegroundPermissionsAsync: jest.fn().mockResolvedValue({ granted: false }) };
  expect(await checkMeetAddress('typed', true, 'ios', geocoder)).toEqual({ address: 'Gym, Oxford', latitude: 51, longitude: -1 });
  expect(geocoder.getForegroundPermissionsAsync).not.toHaveBeenCalled();
  geocoder.geocodeAsync.mockClear(); expect(await checkMeetAddress('typed', true, 'android', geocoder)).toEqual({ address: 'typed', latitude: null, longitude: null });
  expect(geocoder.geocodeAsync).not.toHaveBeenCalled();
  geocoder.getForegroundPermissionsAsync.mockResolvedValue({ granted: true });
  expect((await checkMeetAddress('typed', true, 'android', geocoder)).latitude).toBe(51);
  geocoder.geocodeAsync.mockResolvedValue([]); expect((await checkMeetAddress('typed', true, 'ios', geocoder)).address).toBe('typed');
  geocoder.geocodeAsync.mockRejectedValue(new Error('offline')); expect((await checkMeetAddress('typed', true, 'ios', geocoder)).latitude).toBeNull();
  geocoder.geocodeAsync.mockClear(); await checkMeetAddress('typed', false, 'ios', geocoder); expect(geocoder.geocodeAsync).not.toHaveBeenCalled();
});
it.each(['ios', 'android'] as const)('builds %s Maps destination using coordinates or escaped search', platform => {
  expect(meetMapsUrl({ address: 'Gym & street', latitude: 1, longitude: -2 }, platform)).toContain('1,-2');
  expect(meetMapsUrl({ address: 'Gym & street', latitude: null, longitude: null }, platform)).toContain('Gym%20%26%20street');
});
it('stores versioned meet/list cache with nested scope checks and evicts it on group loss', () => {
  const db = createInMemoryDatabase(); const detail = meetDetailFixture();
  try {
    for (const [cacheKey, payload] of [[groupCacheKeys.meet('g1', 'm1'), detail], [groupCacheKeys.meets('g1'), { upcoming: [detail.meet], past: [], next_cursor: null }]] as const) {
      writeGroupCache(db.database, { cacheKey, userId: 'u1', payload, fetchedAtMs: 1 }); expect(readGroupCache(db.database, cacheKey, 'u1')).not.toBeNull();
      expect(readGroupCache(db.database, cacheKey, 'u2')).toBeNull();
    }
    expect(() => writeGroupCache(db.database, { cacheKey: groupCacheKeys.meet('other', 'm1'), userId: 'u1', payload: detail, fetchedAtMs: 1 })).toThrow();
    evictGroup(db.database, 'g1'); expect(readGroupCache(db.database, groupCacheKeys.meet('g1', 'm1'), 'u1')).toBeNull(); expect(readGroupCache(db.database, groupCacheKeys.meets('g1'), 'u1')).toBeNull();
  } finally { db.close(); }
});

it.each(['DD-MM-YYYY', 'MM-DD-YYYY', 'YYYY-MM-DD'] as const)('round-trips edited dates in %s and speaks full numeric dates', format => {
  const draft = meetDraftFrom(meet, 'Europe/London', format);
  expect(meetDraftFields(draft, 'Europe/London', format)).toMatchObject({ starts_at_ms: meet.starts_at_ms, ends_at_ms: meet.ends_at_ms });
  const moved = updateMeetDraft(draft, 'start', '23:00', 'Europe/London', { defaultEnd: true, format });
  expect(meetDraftFields(moved, 'Europe/London', format)).not.toBeNull();
  expect(meetDate(meet.starts_at_ms, format, true)).toMatch(/\d{2}-\d{2}-\d{4}|\d{4}-\d{2}-\d{2}/);
});

describe('meetWhen: one line in device time (Jest runs in Europe/London)', () => {
  const at = (iso: string) => Date.parse(iso);
  const now = at('2026-11-28T12:00:00Z');
  const window = (start: string, end: string) => ({ starts_at_ms: at(start), ends_at_ms: at(end) });
  it('names the start weekday and gives a same-day end as a bare clock', () => {
    expect(meetWhen(window('2026-12-14T18:00:00Z', '2026-12-14T23:59:00Z'), 'DD-MM-YYYY', now)).toBe('Mon 14 Dec · 18:00 – 23:59');
    expect(meetWhen(window('2026-12-14T18:00:00Z', '2026-12-14T23:59:00Z'), 'MM-DD-YYYY', now)).toBe('Mon Dec 14 · 18:00 – 23:59');
  });
  it('names the weekday of an end past midnight, and speaks the weekdays in full', () => {
    const late = window('2026-12-12T22:00:00Z', '2026-12-13T02:00:00Z');
    expect(meetWhen(late, 'DD-MM-YYYY', now)).toBe('Sat 12 Dec · 22:00 – Sun 02:00');
    expect(meetWhen(late, 'DD-MM-YYYY', now, true)).toBe('Saturday 12 Dec · 22:00 – Sunday 02:00');
  });
  it('crosses a clock change by wall time: 22:00 BST to 02:00 GMT the next day', () => {
    expect(meetWhen(window('2026-10-24T21:00:00Z', '2026-10-25T02:00:00Z'), 'DD-MM-YYYY', now)).toBe('Sat 24 Oct · 22:00 – Sun 02:00');
  });
  it('dates an end more than a day out, and adds the year only off the current one', () => {
    expect(meetWhen(window('2026-12-14T18:00:00Z', '2026-12-16T02:00:00Z'), 'DD-MM-YYYY', now)).toBe('Mon 14 Dec · 18:00 – Wed 16 Dec · 02:00');
    expect(meetWhen(window('2027-01-04T18:00:00Z', '2027-01-04T20:00:00Z'), 'DD-MM-YYYY', now)).toBe('Mon 4 Jan 27 · 18:00 – 20:00');
  });
  it('dates a next-day end that is more than 24 hours after the start', () => {
    expect(meetWhen(window('2026-12-14T00:30:00Z', '2026-12-15T23:00:00Z'), 'DD-MM-YYYY', now)).toBe('Mon 14 Dec · 00:30 – Tue 15 Dec · 23:00');
  });
});
