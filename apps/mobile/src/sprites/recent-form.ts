import { loadExerciseSessionFacts } from '@/src/data/exercise-session-facts';

import { RECENT_FORM_SESSIONS } from './mood';

/**
 * Each exercise's recent form for the sprite mood: the best estimated 1RM of
 * its latest completed sessions that have one, newest first. Read from the
 * device-only session facts, across every gym.
 */
export const loadRecentBestE1rms = async (
  exerciseDefinitionIds: readonly string[],
): Promise<Map<string, number[]>> => {
  const entries = await Promise.all(exerciseDefinitionIds.map(async (id) => {
    const facts = await loadExerciseSessionFacts(id);
    const bests = facts
      .map((fact) => fact.bestE1rmKg)
      .filter((value): value is number => value !== null)
      .reverse()
      .slice(0, RECENT_FORM_SESSIONS);
    return [id, bests] as const;
  }));
  return new Map(entries);
};
