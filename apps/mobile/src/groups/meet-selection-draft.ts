import type { ExerciseDateFormat } from '../preferences/model';
import type { MeetSelectionSettings } from './api';
import { meetVotingCutoff, meetVotingCutoffFields } from './meet-draft';
import type { MeetSelectionWire } from './meet-wire';

export type MeetSelectionDraft = {
  mode: 'fixed' | 'voting';
  candidateIds: string[];
  winners: string;
  date: string;
  time: string;
  exactCutoff?: number;
};

export function meetSelectionDraftFrom(selection: MeetSelectionWire | undefined, zone: string, format: ExerciseDateFormat): MeetSelectionDraft {
  const ballot = selection?.ballot;
  if (!ballot) return { mode: 'fixed', candidateIds: [], winners: '1', date: '', time: '' };
  return { mode: 'voting', candidateIds: ballot.candidates.map(c => c.exercise_id), winners: String(ballot.winner_count),
    ...(ballot.default_cutoff ? { date: '', time: '' }
      : { ...meetVotingCutoffFields(ballot.cutoff_at_ms, zone, format), exactCutoff: ballot.cutoff_at_ms }) };
}

export function meetSelectionSettings(draft: MeetSelectionDraft, zone: string, format: ExerciseDateFormat): MeetSelectionSettings | null {
  if (draft.mode === 'fixed') return { candidateIds: [], winnerCount: 0, cutoffAtMs: null };
  const winnerCount = Number(draft.winners);
  const cutoffAtMs = draft.exactCutoff ?? meetVotingCutoff(draft.date, draft.time, zone, format);
  if (!Number.isInteger(winnerCount) || winnerCount < 1 || winnerCount > 20 || cutoffAtMs === undefined) return null;
  return { candidateIds: draft.candidateIds, winnerCount, cutoffAtMs };
}

export function meetSelectionMatches(selection: MeetSelectionWire | undefined, settings: MeetSelectionSettings): boolean {
  const ballot = selection?.ballot;
  if (!settings.winnerCount) return !ballot;
  return !!ballot && ballot.winner_count === settings.winnerCount && (settings.cutoffAtMs === null ? ballot.default_cutoff : ballot.cutoff_at_ms === settings.cutoffAtMs && !ballot.default_cutoff) &&
    ballot.candidates.length === settings.candidateIds.length && ballot.candidates.every(c => settings.candidateIds.includes(c.exercise_id));
}

export const toggleMeetCandidate = (ranking: string[], id: string) =>
  ranking.includes(id) ? ranking.filter(value => value !== id) : [...ranking, id];

export function moveMeetPreference(ranking: string[], index: number, step: -1 | 1) {
  const nextIndex = index + step;
  if (index < 0 || index >= ranking.length || nextIndex < 0 || nextIndex >= ranking.length) return ranking;
  const sorted = [...ranking];
  [sorted[index], sorted[nextIndex]] = [sorted[nextIndex], sorted[index]];
  return sorted;
}
