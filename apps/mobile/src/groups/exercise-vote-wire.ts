export type GroupExerciseVote = 'keep' | 'review';

export type GroupExerciseVoteTally = {
  exercise_id: string;
  keep_count: number;
  review_count: number;
  my_vote: GroupExerciseVote | null;
};

export type GroupExerciseVotesWire = {
  contract_version: 4;
  group_id: string;
  votes: GroupExerciseVoteTally[];
};

export type GroupExerciseVoteWriteWire = {
  contract_version: 4;
  group_id: string;
  vote: GroupExerciseVoteTally;
};

const exact = (value: unknown, keys: readonly string[]): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value) &&
  Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
const id = (value: unknown) => typeof value === 'string' && value.trim().length > 0;
const count = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

function isTally(value: unknown): value is GroupExerciseVoteTally {
  return exact(value, ['exercise_id', 'keep_count', 'review_count', 'my_vote']) && id(value.exercise_id) &&
    count(value.keep_count) && count(value.review_count) &&
    (value.my_vote === null || value.my_vote === 'keep' && value.keep_count > 0 ||
      value.my_vote === 'review' && value.review_count > 0);
}

export function isGroupExerciseVotesWire(value: unknown): value is GroupExerciseVotesWire {
  return exact(value, ['contract_version', 'group_id', 'votes']) && value.contract_version === 4 &&
    id(value.group_id) && Array.isArray(value.votes) && value.votes.every(isTally) &&
    new Set(value.votes.map(vote => vote.exercise_id)).size === value.votes.length;
}

export function isGroupExerciseVoteWriteWire(value: unknown): value is GroupExerciseVoteWriteWire {
  return exact(value, ['contract_version', 'group_id', 'vote']) && value.contract_version === 4 &&
    id(value.group_id) && isTally(value.vote);
}
