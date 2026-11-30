import { meetSelectionDraftFrom, meetSelectionMatches, meetSelectionSettings, toggleMeetCandidate } from '@/src/groups/meet-selection-draft';

it('uses the meet start for a blank cutoff and parses an explicit cutoff in the group zone', () => {
  const zone = 'Europe/London';
  const format = 'DD-MM-YYYY';
  const defaultCutoff = { date: '31-05-2027', time: '20:30' };
  const fixed = meetSelectionDraftFrom(undefined, zone, format);
  expect(meetSelectionSettings(fixed, zone, format, defaultCutoff)).toEqual({ candidateIds: [], winnerCount: 0, cutoffAtMs: null });
  const draft = { ...fixed, mode: 'voting' as const, candidateIds: ['bench', 'squat'] };
  const open = meetSelectionSettings(draft, zone, format, defaultCutoff);
  expect(open).toEqual({ candidateIds: ['bench', 'squat'], winnerCount: 1, cutoffAtMs: null, votesPerMember: null });
  expect(meetSelectionSettings({ ...draft, date: '31-05-2027', time: '19:30' }, zone, format, defaultCutoff))
    .toEqual({ ...open, cutoffAtMs: Date.parse('2027-05-31T18:30:00Z') });
  expect(meetSelectionSettings({ ...draft, time: '19:30' }, zone, format, defaultCutoff))
    .toEqual({ ...open, cutoffAtMs: Date.parse('2027-05-31T18:30:00Z') });
  expect(meetSelectionSettings({ ...draft, date: '30-05-2027' }, zone, format, defaultCutoff))
    .toEqual({ ...open, cutoffAtMs: Date.parse('2027-05-30T19:30:00Z') });
  expect(meetSelectionSettings({ ...draft, votesPerMember: '2' }, zone, format, defaultCutoff))
    .toEqual({ ...open, votesPerMember: 2 });
  expect(meetSelectionSettings({ ...draft, votesPerMember: '1.5' }, zone, format, defaultCutoff)).toBeNull();
  expect(meetSelectionSettings({ ...draft, date: '28-03-2027', time: '01:30' }, zone, format, defaultCutoff)).toBeNull();
  expect(meetSelectionSettings({ ...draft, winners: '21' }, zone, format, defaultCutoff)).toBeNull();
  expect(meetSelectionMatches(undefined, open!)).toBe(false);
});

it('appends choices in preference order and removes a choice without disturbing the rest', () => {
  const first = toggleMeetCandidate([], 'squat');
  const ranking = toggleMeetCandidate(first, 'bench');
  expect(ranking).toEqual(['squat', 'bench']);
  expect(toggleMeetCandidate(ranking, 'squat')).toEqual(['bench']);
});
