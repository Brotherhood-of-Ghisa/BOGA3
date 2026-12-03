import type { ExerciseCatalogExercise } from '@/src/data/exercise-catalog';

import { publishGroupSharedExercise } from './api';
import type { GroupSharedExerciseDetailsWire } from './competition-wire';

export function sharedExerciseImportInput(exercise: GroupSharedExerciseDetailsWire) {
  return {
    name: exercise.name,
    loadInputMode: exercise.load_input_mode,
    bodyweightContribution: exercise.bodyweight_contribution,
    recordingMode: exercise.recording_mode ?? 'reps',
    mappings: exercise.mappings.map(mapping => ({
      muscleGroupId: mapping.muscle_group_id,
      weight: mapping.weight,
      role: mapping.role ?? 'primary',
    })),
  };
}

export function publishExerciseSnapshot(groupId: string, exercise: ExerciseCatalogExercise) {
  return publishGroupSharedExercise({
    groupId, name: exercise.name, mode: exercise.loadInputMode ?? 'total_load',
    recordingMode: exercise.recordingMode ?? 'reps', contribution: exercise.bodyweightContribution,
    mappings: exercise.mappings.map(mapping => ({
      muscle_group_id: mapping.muscleGroupId, weight: mapping.weight, role: mapping.role,
    })),
  });
}
