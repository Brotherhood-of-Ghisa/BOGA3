import { useMemo, useRef, useState } from 'react';

import { useOpenExerciseEditor } from '@/components/exercise-catalog/exercise-editor-request';
import { normalizeExerciseGraphInput, saveExerciseCatalogExercise } from '@/src/data/exercise-catalog';
import {
  ensureExerciseCatalogLoaded,
  getExerciseCatalogSnapshot,
  useExerciseCatalog,
} from '@/src/exercise-catalog/cache';
import type { GroupSharedLibraryItem } from '@/src/groups/competition-wire';
import { sharedExerciseImportInput } from '@/src/groups/shared-exercise-import';

export function useSharedExerciseImport(onResult: (ok: boolean, message: string) => void) {
  const catalog = useExerciseCatalog();
  const openEditor = useOpenExerciseEditor();
  const busyRef = useRef(false);
  const [importing, setImporting] = useState(false);

  const addedNames = useMemo(
    () => new Set(catalog.exercises.filter(exercise => !exercise.deletedAt).map(exercise => exercise.name.trim().toLowerCase())),
    [catalog.exercises],
  );

  const isAdded = (item: GroupSharedLibraryItem) => addedNames.has(item.exercise.name.trim().toLowerCase());

  const openCustomizer = (
    input: ReturnType<typeof sharedExerciseImportInput>,
    muscleGroupsById: ReturnType<typeof getExerciseCatalogSnapshot>['muscleGroupsById'],
  ) => {
    const muscleIds = new Set(Object.keys(muscleGroupsById));
    openEditor({
      title: 'Customize shared exercise',
      prefill: { ...input, mappings: input.mappings.filter(mapping => muscleIds.has(mapping.muscleGroupId)) },
      onSave: saveExerciseCatalogExercise,
      onSaved: exercise => onResult(true, `Added "${exercise.name}" to your exercises.`),
    });
  };

  const add = async (item: GroupSharedLibraryItem) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setImporting(true);
    try {
      await ensureExerciseCatalogLoaded();
      const input = sharedExerciseImportInput({ ...item.exercise, recording_mode: item.recording_mode });
      const { muscleGroupsById } = getExerciseCatalogSnapshot();
      const muscleIds = new Set(Object.keys(muscleGroupsById));
      try {
        normalizeExerciseGraphInput(input, muscleIds);
      } catch {
        openCustomizer(input, muscleGroupsById);
        return;
      }
      await saveExerciseCatalogExercise(input);
      onResult(true, `Added "${item.exercise.name}" to your exercises.`);
    } catch (error) {
      onResult(false, error instanceof Error ? error.message : 'Could not add exercise.');
    } finally {
      busyRef.current = false;
      setImporting(false);
    }
  };

  const customize = async (item: GroupSharedLibraryItem) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setImporting(true);
    try {
      await ensureExerciseCatalogLoaded();
      const input = sharedExerciseImportInput({ ...item.exercise, recording_mode: item.recording_mode });
      openCustomizer(input, getExerciseCatalogSnapshot().muscleGroupsById);
    } catch (error) {
      onResult(false, error instanceof Error ? error.message : 'Could not load exercise editor.');
    } finally {
      busyRef.current = false;
      setImporting(false);
    }
  };

  return { catalog, importing, isAdded, add, customize };
}
