import { meetSelectionDraftFrom, meetSelectionMatches, meetSelectionSettings, moveMeetPreference, toggleMeetCandidate } from '@/src/groups/meet-selection-draft';

it('uses the meet start for a blank cutoff and parses an explicit cutoff in the group zone', () => {
  const zone = 'Europe/London';
  const fixed = meetSelectionDraftFrom(undefined, zone, 'DD-MM-YYYY');
  expect(meetSelectionSettings(fixed, zone, 'DD-MM-YYYY')).toEqual({ candidateIds: [], winnerCount: 0, cutoffAtMs: null });
  const draft = { ...fixed, mode: 'voting' as const, candidateIds: ['bench', 'squat'] };
  const open = meetSelectionSettings(draft, zone, 'DD-MM-YYYY');
  expect(open).toEqual({ candidateIds: ['bench', 'squat'], winnerCount: 1, cutoffAtMs: null });
  expect(meetSelectionSettings({ ...draft, date: '31-05-2027', time: '19:30' }, zone, 'DD-MM-YYYY'))
    .toEqual({ ...open, cutoffAtMs: Date.parse('2027-05-31T18:30:00Z') });
  expect(meetSelectionSettings({ ...draft, date: '28-03-2027', time: '01:30' }, zone, 'DD-MM-YYYY')).toBeNull();
  expect(meetSelectionSettings({ ...draft, winners: '21' }, zone, 'DD-MM-YYYY')).toBeNull();
  expect(meetSelectionMatches(undefined, open!)).toBe(false);
});

it('appends choices in preference order, allows removal and reorders within the ranking', () => {
  const first = toggleMeetCandidate([], 'squat');
  const ranking = toggleMeetCandidate(first, 'bench');
  expect(ranking).toEqual(['squat', 'bench']);
  expect(moveMeetPreference(ranking, 0, -1)).toBe(ranking);
  expect(moveMeetPreference(ranking, 0, 1)).toEqual(['bench', 'squat']);
  expect(toggleMeetCandidate(ranking, 'squat')).toEqual(['bench']);
});
