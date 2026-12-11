import type { Href } from 'expo-router';

import { mainTabHref } from '@/src/navigation/main-tabs';

/** The session view for one session as a page: a completed session's edit. */
export const sessionViewHref = (sessionId: string): Href =>
  `/session/${encodeURIComponent(sessionId)}` as Href;

export type ActiveWorkoutExercise = { sessionExerciseId: string; setId: string };

/** The exercise page for one exercise of a session. */
export const sessionExerciseHref = (sessionId: string, sessionExerciseId: string, setId?: string): Href =>
  `/session/${encodeURIComponent(sessionId)}/exercise/${encodeURIComponent(sessionExerciseId)}${setId ? `?setId=${encodeURIComponent(setId)}` : ''}` as Href;

/** The exercise picker that adds an exercise to a session (an iOS page sheet). */
export const sessionAddExerciseHref = (sessionId: string, incognito = false): Href =>
  `/session/${encodeURIComponent(sessionId)}/add-exercise${incognito ? '?incognito=1' : ''}` as Href;

/** The open session's volume against the user's history. */
export const sessionCompareHref = (sessionId: string): Href =>
  `/session/${encodeURIComponent(sessionId)}/compare` as Href;

/**
 * Where the workout in progress lives: the Train tab shows it in place of its
 * Start disc, so every way into it opens Train.
 */
export const ACTIVE_WORKOUT_HREF: Href = mainTabHref('train');
