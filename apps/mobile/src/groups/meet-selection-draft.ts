import type { ExerciseDateFormat } from '../preferences/model';
import type { MeetSelectionSettings } from './api';
import { meetVotingCutoff, meetVotingCutoffFields } from './meet-draft';
import type { MeetSelectionWire } from './meet-wire';

export type MeetCutoffFields = ReturnType<typeof meetVotingCutoffFields>;

export type MeetSelectionDraft = {
  mode: 'fixed' | 'voting';
  candidateIds: string[];
  winners: string;
  votesPerMember: string;
  date: string;
  time: string;
  exactCutoff?: number;
};

export function meetSelectionDraftFrom(selection: MeetSelectionWire | undefined, zone: string, format: ExerciseDateFormat): MeetSelectionDraft {
  const ballot = selection?.ballot;
  if (!ballot) return { mode: 'fixed', candidateIds: [], winners: '1', votesPerMember: '', date: '', time: '' };
  return { mode: 'voting', candidateIds: ballot.candidates.map(c => c.exercise_id), winners: String(ballot.winner_count),
    votesPerMember: String(ballot.votes_per_member ?? ''),
    ...(ballot.default_cutoff ? { date: '', time: '' }
      : { ...meetVotingCutoffFields(ballot.cutoff_at_ms, zone, format), exactCutoff: ballot.cutoff_at_ms }) };
}

export function meetSelectionSettings(draft: MeetSelectionDraft, zone: string, format: ExerciseDateFormat, defaultCutoff: MeetCutoffFields): MeetSelectionSettings | null {
  if (draft.mode === 'fixed') return { candidateIds: [], winnerCount: 0, cutoffAtMs: null };
  const winnerCount = Number(draft.winners);
  const date = draft.date.trim();
  const time = draft.time.trim();
  const cutoffAtMs = draft.exactCutoff ?? (date || time
    ? meetVotingCutoff(date || defaultCutoff.date, time || defaultCutoff.time, zone, format)
    : null);
  if (!Number.isInteger(winnerCount) || winnerCount < 1 || winnerCount > 20 || cutoffAtMs === undefined) return null;
  const limit = draft.votesPerMember.trim();
  const votesPerMember = limit ? Number(limit) : null;
  if (votesPerMember !== null && (!/^\d+$/.test(limit) || votesPerMember < 1 || votesPerMember > 2_147_483_647)) return null;
  return { candidateIds: draft.candidateIds, winnerCount, cutoffAtMs, votesPerMember };
}

export const meetVoteLimitError = 'Votes per member cannot exceed the number of candidates.';
export const exceedsMeetVoteLimit = (settings: MeetSelectionSettings) =>
  (settings.votesPerMember ?? 0) > settings.candidateIds.length;

export function meetSelectionMatches(selection: MeetSelectionWire | undefined, settings: MeetSelectionSettings): boolean {
  const ballot = selection?.ballot;
  if (!settings.winnerCount) return !ballot;
  return !!ballot && ballot.winner_count === settings.winnerCount &&
    (settings.votesPerMember === undefined || (ballot.votes_per_member ?? null) === settings.votesPerMember) && (settings.cutoffAtMs === null ? ballot.default_cutoff : ballot.cutoff_at_ms === settings.cutoffAtMs && !ballot.default_cutoff) &&
    ballot.candidates.length === settings.candidateIds.length && ballot.candidates.every(c => settings.candidateIds.includes(c.exercise_id));
}

export const toggleMeetCandidate = (ranking: string[], id: string) =>
  ranking.includes(id) ? ranking.filter(value => value !== id) : [...ranking, id];
