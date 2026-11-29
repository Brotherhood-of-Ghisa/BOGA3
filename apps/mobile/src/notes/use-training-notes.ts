import { useFocusEffect } from 'expo-router';
import { useCallback, useMemo, useRef, useState } from 'react';

import { listTrainingNotes, type TrainingNoteView } from '@/src/data/training-notes';
import { recentNoteTags } from './note-tags';

export type TrainingNotesState =
  | { status: 'loading'; notes: readonly TrainingNoteView[] }
  | { status: 'ready'; notes: readonly TrainingNoteView[] }
  | { status: 'error'; notes: readonly TrainingNoteView[] };

export const TRAINING_NOTES_LOAD_ERROR = 'Couldn’t load notes.';

/**
 * Live notes, scoped for display and shared for tag suggestions. Read on every
 * focus so sync pulls appear on return. Keep the current list during a refresh.
 */
export function useTrainingNotes(exerciseId?: string) {
  const [state, setState] = useState<TrainingNotesState>({ status: 'loading', notes: [] });
  const latest = useRef(0);

  const reload = useCallback(() => {
    const request = ++latest.current;
    setState((current) => (current.status === 'ready' ? current : { status: 'loading', notes: current.notes }));
    return listTrainingNotes().then(
      (notes) => {
        if (latest.current === request) setState({ status: 'ready', notes });
      },
      () => {
        if (latest.current === request) setState((current) => ({ status: 'error', notes: current.notes }));
      },
    );
  }, []);

  useFocusEffect(useCallback(() => {
    void reload();
  }, [reload]));

  const tags = useMemo(() => recentNoteTags(state.notes), [state.notes]);
  const scopedState = useMemo(
    () => exerciseId === undefined
      ? state
      : { ...state, notes: state.notes.filter((note) => note.exerciseId === exerciseId) },
    [exerciseId, state],
  );

  return { state: scopedState, tags, reload };
}
