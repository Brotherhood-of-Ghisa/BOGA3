import { useCallback, useRef, useState } from 'react';

import { listGroupExerciseVotes, setGroupExerciseVote } from './api';
import { getCompetitionCacheGeneration, groupCacheKeys } from './cache';
import type { GroupExerciseVote, GroupExerciseVoteTally } from './exercise-vote-wire';
import { useGroupAction } from './use-group-action';
import { useGroupResource } from './use-group-resource';
import { useMountedRef } from './use-mounted-ref';

export function useGroupExerciseVotes(groupId: string, userId: string, shared = false, active = true) {
  const fetcher = useCallback(() => listGroupExerciseVotes(groupId, shared), [groupId, shared]);
  return useGroupResource({ userId, cacheKey: groupCacheKeys.exerciseVotes(groupId, shared), fetcher, evictGroupIdOnNotFound: groupId, active });
}

type VoteReceipt = { epoch: number; tally: GroupExerciseVoteTally };

export function useGroupExerciseVoting(groupId: string, userId: string, refreshAccess: () => Promise<unknown>, shared = false, active = true) {
  const resource = useGroupExerciseVotes(groupId, userId, shared, active);
  const mounted = useMountedRef();
  const inFlight = useRef(false);
  const [pendingExerciseId, setPendingExerciseId] = useState<string | null>(null);
  const [confirmed, setConfirmed] = useState<{ generation: number; receipts: VoteReceipt[] } | null>(null);
  const generation = getCompetitionCacheGeneration(userId);
  const receipts = confirmed?.generation === generation ? confirmed.receipts : [];
  const tallies = resource.data ? new Map(resource.data.votes.map(tally => [tally.exercise_id, tally])) : undefined;
  for (const { epoch, tally } of receipts) {
    if (resource.dataReadEpoch < epoch && tallies?.has(tally.exercise_id)) tallies.set(tally.exercise_id, tally);
  }

  const action = useGroupAction(async (tally: GroupExerciseVoteTally, direction: GroupExerciseVote) => {
    const isCurrent = () => mounted.current && getCompetitionCacheGeneration(userId) === generation;
    let result;
    try {
      result = await setGroupExerciseVote(groupId, tally.exercise_id, tally.my_vote === direction ? null : direction, shared);
    } catch (error) {
      if (isCurrent()) await Promise.all([resource.refreshAfterWrite().completed, refreshAccess()]);
      throw error;
    }
    if (!isCurrent()) return;
    const read = resource.refreshAfterWrite();
    // Keep the confirmed tally until a read started after the write takes over.
    const recent = receipts.filter(receipt => resource.dataReadEpoch < receipt.epoch && receipt.tally.exercise_id !== tally.exercise_id);
    setConfirmed({ generation, receipts: [...recent, { epoch: read.epoch, tally: result.vote }] });
    await read.completed;
  });

  const submit = async (tally: GroupExerciseVoteTally, direction: GroupExerciseVote) => {
    if (inFlight.current || resource.offline) return;
    inFlight.current = true;
    setPendingExerciseId(tally.exercise_id);
    try {
      await action.run(tally, direction);
    } finally {
      inFlight.current = false;
      if (mounted.current) setPendingExerciseId(null);
    }
  };

  const message = action.error?.code === 'NETWORK' ? 'Could not confirm your vote.' : action.error?.message;
  return { resource, tallies, submit, message, pendingExerciseId, disabled: pendingExerciseId !== null || action.offline || resource.offline };
}

export type GroupExerciseVoting = Pick<ReturnType<typeof useGroupExerciseVoting>, 'tallies' | 'submit' | 'message' | 'pendingExerciseId' | 'disabled'>;
