import { BROAD_COMBINED_MUSCLES } from '@/src/data/combined-muscles';
import {
  buildDuplicateExercisePrefill,
  editorOpenState,
  validateEditorInput,
  type EditorMapping,
  parseRestTimerText,
  muscleSelectorOptions,
} from '@/src/exercise-catalog/editor-model';
import type { ExerciseCatalogExercise } from '@/src/data/exercise-catalog';
import { buildMuscleSetup } from '@/src/exercise-catalog/muscle-setup';

import { broadMuscleRows, detailedMuscleRows } from './helpers/muscle-setup';

describe('exercise-editor-model', () => {
  describe('buildDuplicateExercisePrefill', () => {
    it('creates prefill data with (Copy) suffix, preserving load mode, bodyweight contribution, and mappings', () => {
      const source: ExerciseCatalogExercise = {
        id: 'bench-1',
        name: 'Plank',
        recordingMode: 'hold',
        loadInputMode: 'total_load',
        bodyweightContribution: 0.15,
        splitByGym: false,
        restTimerSec: null, spriteAnimation: null,
        deletedAt: null,
        mappings: [
          { id: 'm1', muscleGroupId: 'chest', weight: 1, role: 'primary' },
          { id: 'm2', muscleGroupId: 'triceps', weight: 0.5, role: 'secondary' },
        ],
      };

      const prefill = buildDuplicateExercisePrefill(source);

      expect(prefill).toEqual({
        name: 'Plank (Copy)',
        recordingMode: 'hold',
        loadInputMode: 'total_load',
        bodyweightContribution: 0.15,
        splitByGym: false,
        restTimerSec: null, spriteAnimation: null,
        mappings: [
          { muscleGroupId: 'chest', weight: 1, role: 'primary' },
          { muscleGroupId: 'triceps', weight: 0.5, role: 'secondary' },
        ],
      });
    });

    it('defaults loadInputMode to total_load when omitted on source exercise', () => {
      const source: ExerciseCatalogExercise = {
        id: 'squat-1',
        name: 'Bodyweight Squat',
        bodyweightContribution: 1,
        splitByGym: false,
        restTimerSec: null, spriteAnimation: null,
        deletedAt: null,
        mappings: [{ id: 'm3', muscleGroupId: 'quads', weight: 1, role: 'primary' }],
      };

      const prefill = buildDuplicateExercisePrefill(source);

      expect(prefill.loadInputMode).toBe('total_load');
      expect(prefill.name).toBe('Bodyweight Squat (Copy)');
      expect(prefill.bodyweightContribution).toBe(1);
    });

    it('preserves per_side_load input mode', () => {
      const source: ExerciseCatalogExercise = {
        id: 'curl-1',
        name: 'Dumbbell Curl',
        loadInputMode: 'per_side_load',
        bodyweightContribution: 0,
        splitByGym: false,
        restTimerSec: null, spriteAnimation: null,
        deletedAt: null,
        mappings: [{ id: 'm4', muscleGroupId: 'biceps', weight: 1, role: 'primary' }],
      };

      const prefill = buildDuplicateExercisePrefill(source);

      expect(prefill.loadInputMode).toBe('per_side_load');
    });

    it('populates editorOpenState correctly when fed the prefill', () => {
      const source: ExerciseCatalogExercise = {
        id: 'press-1',
        name: 'Overhead Press',
        loadInputMode: 'total_load',
        bodyweightContribution: 0.2,
        splitByGym: false,
        restTimerSec: null, spriteAnimation: null,
        deletedAt: null,
        mappings: [
          { id: 'm5', muscleGroupId: 'shoulders', weight: 1, role: 'primary' },
          { id: 'm6', muscleGroupId: 'triceps', weight: 0.5, role: 'secondary' },
        ],
      };

      const prefill = buildDuplicateExercisePrefill(source);
      const state = editorOpenState(null, prefill);

      expect(state.name).toBe('Overhead Press (Copy)');
      expect(state.loadInputMode).toBe('total_load');
      expect(state.primaryMuscleGroupIds).toEqual(['shoulders']);
      expect(state.secondaryMuscleRows).toHaveLength(1);
      expect(state.secondaryMuscleRows[0].muscleGroupId).toBe('triceps');
      expect(state.contributionPercentage).toBe('20');
      expect(state.splitByGym).toBe(false);
    });
  });

  describe('Track each gym separately', () => {
    const split: ExerciseCatalogExercise = {
      id: 'bench-1',
      name: 'Bench Press',
      bodyweightContribution: 0,
      splitByGym: true,
      restTimerSec: null, spriteAnimation: null,
      deletedAt: null,
      mappings: [{ id: 'm1', muscleGroupId: 'chest', weight: 1, role: 'primary' }],
    };

    it('opens with the edited exercise\'s setting, and a duplicate keeps it', () => {
      expect(editorOpenState(split, null).splitByGym).toBe(true);
      expect(editorOpenState(null, buildDuplicateExercisePrefill(split)).splitByGym).toBe(true);
    });

    it('opens off for a new exercise and a prefill that does not set it (Add as new)', () => {
      expect(editorOpenState(null, null).splitByGym).toBe(false);
      expect(editorOpenState(null, { name: 'Bench', loadInputMode: 'total_load', mappings: [] }).splitByGym).toBe(false);
    });
  });

  describe('Sprite animation ([[sprites.settings]])', () => {
    const animated: ExerciseCatalogExercise = {
      id: 'squat-1',
      name: 'Back Squat',
      bodyweightContribution: 0,
      splitByGym: false,
      restTimerSec: null,
      spriteAnimation: 'squat',
      deletedAt: null,
      mappings: [{ id: 'm1', muscleGroupId: 'quads', weight: 1, role: 'primary' }],
    };

    it('opens on the edited exercise\'s animation as stored, and a duplicate keeps it', () => {
      expect(editorOpenState(animated, null).spriteAnimation).toBe('squat');
      expect(editorOpenState({ ...animated, spriteAnimation: 'a-later-animation' }, null).spriteAnimation).toBe('a-later-animation');
      expect(editorOpenState(null, buildDuplicateExercisePrefill(animated)).spriteAnimation).toBe('squat');
    });

    it('opens with none for a new exercise and a prefill without one', () => {
      expect(editorOpenState(null, null).spriteAnimation).toBeNull();
      expect(editorOpenState(null, { name: 'Bench', loadInputMode: 'total_load', mappings: [] }).spriteAnimation).toBeNull();
    });
  });

  describe('Rest timer ([[timer.rest-default]])', () => {
    const timed: ExerciseCatalogExercise = {
      id: 'bench-1',
      name: 'Bench Press',
      bodyweightContribution: 0,
      splitByGym: false,
      restTimerSec: 120,
      spriteAnimation: null,
      deletedAt: null,
      mappings: [{ id: 'm1', muscleGroupId: 'chest', weight: 1, role: 'primary' }],
    };

    it('opens on the edited exercise\'s timer, and a duplicate keeps it', () => {
      expect(editorOpenState(timed, null).restTimerText).toBe('120');
      expect(editorOpenState(null, buildDuplicateExercisePrefill(timed)).restTimerText).toBe('120');
    });

    it('opens blank (the global timer) for a new exercise and a prefill without one', () => {
      expect(editorOpenState(null, null).restTimerText).toBe('');
      expect(editorOpenState({ ...timed, restTimerSec: null }, null).restTimerText).toBe('');
      expect(editorOpenState(null, { name: 'Bench', loadInputMode: 'total_load', mappings: [] }).restTimerText).toBe('');
    });

    it('opens blank on a stored value outside the range, as the timer ignores it, so Save is not blocked', () => {
      expect(editorOpenState({ ...timed, restTimerSec: 5 }, null).restTimerText).toBe('');
    });

    it('saves blank as null and whole seconds in range as a number', () => {
      expect(parseRestTimerText('')).toEqual({ ok: true, value: null });
      expect(parseRestTimerText('   ')).toEqual({ ok: true, value: null });
      expect(parseRestTimerText(' 15 ')).toEqual({ ok: true, value: 15 });
      expect(parseRestTimerText('600')).toEqual({ ok: true, value: 600 });
    });

    it.each(['14', '601', '1.5', '-30', '1e2', 'ninety'])('rejects %p', (text) => {
      expect(parseRestTimerText(text).ok).toBe(false);
    });
  });

  describe('co-primary validation', () => {
    const input = { name: 'Machine Dips', loadInputMode: 'total_load' as const,
      primaryMuscleGroupIds: ['chest', 'triceps'], secondaryMuscleRows: [] };

    it('allows several distinct primaries and excludes every chosen opposite-role muscle from each picker', () => {
      expect(validateEditorInput(input).mappings).toEqual([
        { muscleGroupId: 'chest', weight: 1, role: 'primary' },
        { muscleGroupId: 'triceps', weight: 1, role: 'primary' },
      ]);
      const muscles = buildMuscleSetup(detailedMuscleRows(), null).muscles;
      expect(muscleSelectorOptions('secondary', muscles, new Set(['chest', 'triceps']), new Set()).map(({ id }) => id))
        .not.toEqual(expect.arrayContaining(['chest', 'triceps']));
      expect(muscleSelectorOptions('primary', muscles, new Set(['chest', 'triceps']), new Set(['delts_front'])).map(({ id }) => id))
        .not.toContain('delts_front');
    });

    it('rejects missing or repeated primaries and overlap with secondary', () => {
      expect(validateEditorInput({ ...input, primaryMuscleGroupIds: [] })).toMatchObject({
        mappings: null, validation: { primaryMuscleError: 'Select a primary muscle before saving.' },
      });
      expect(validateEditorInput({ ...input, primaryMuscleGroupIds: ['chest', 'chest'] })).toMatchObject({
        mappings: null, validation: { primaryMuscleError: 'Duplicate primary muscle.' },
      });
      expect(validateEditorInput({ ...input, secondaryMuscleRows: [{ rowId: 'triceps', muscleGroupId: 'triceps' }] }))
        .toMatchObject({ mappings: null, validation: { secondaryMusclesError: 'Duplicate secondary muscle.' } });
    });
  });

  describe("in the user's muscles ([[muscle.no-breakdown]])", () => {
    const broad = buildMuscleSetup(broadMuscleRows(), BROAD_COMBINED_MUSCLES).assignment;
    const detailed = buildMuscleSetup(detailedMuscleRows(), null).assignment;
    const exerciseMapped = (mappings: EditorMapping[]): ExerciseCatalogExercise => ({
      id: 'exercise',
      name: 'Exercise',
      bodyweightContribution: 0,
      splitByGym: false,
      restTimerSec: null, spriteAnimation: null,
      deletedAt: null,
      mappings: mappings.map((mapping) => ({ id: `map-${mapping.muscleGroupId}`, ...mapping })),
    });
    const primary = (muscleGroupId: string): EditorMapping => ({ muscleGroupId, weight: 1, role: 'primary' });
    const secondary = (muscleGroupId: string): EditorMapping => ({ muscleGroupId, weight: 0.5, role: 'secondary' });
    /** What Save writes under Broad after the user leaves the form with these muscles. */
    const saveUnderBroad = (opened: ExerciseCatalogExercise, primaryMuscle: string | null | string[], secondaryMuscles: string[]) => {
      const { validation, mappings } = validateEditorInput({
        name: opened.name,
        loadInputMode: 'total_load',
        primaryMuscleGroupIds: primaryMuscle === null ? [] : typeof primaryMuscle === 'string' ? [primaryMuscle] : primaryMuscle,
        secondaryMuscleRows: secondaryMuscles.map((muscleGroupId) => ({ rowId: muscleGroupId, muscleGroupId })),
        openedMappings: opened.mappings,
        assignment: broad,
      });
      return { validation, mappings: mappings?.slice().sort((left, right) => left.muscleGroupId.localeCompare(right.muscleGroupId)) };
    };

    it('shows an exercise mapped Quads primary and Adductors secondary as Quads once, primary', () => {
      const squat = exerciseMapped([primary('quads'), secondary('adductors')]);
      expect(editorOpenState(squat, null, broad)).toMatchObject({ primaryMuscleGroupIds: ['cm_quads'], secondaryMuscleRows: [] });
      expect(editorOpenState(squat, null, detailed)).toMatchObject({
        primaryMuscleGroupIds: ['quads'],
        secondaryMuscleRows: [{ muscleGroupId: 'adductors' }],
      });
    });

    it('adds Back as one mapping to its anchor, Lats', () => {
      const row = exerciseMapped([primary('biceps')]);
      expect(saveUnderBroad(row, 'cm_biceps', ['cm_back']).mappings).toEqual([secondary('back_lats'), primary('biceps')]);
    });

    it('keeps an unchanged muscle\'s mappings as they were, entry by entry', () => {
      const deadlift = exerciseMapped([primary('glutes_max'), primary('hamstrings'), secondary('hip_abductors'), secondary('quads')]);
      const opened = editorOpenState(deadlift, null, broad);
      expect(opened).toMatchObject({ primaryMuscleGroupIds: ['cm_glutes_hams'], secondaryMuscleRows: [{ muscleGroupId: 'cm_quads' }] });
      expect(saveUnderBroad(deadlift, 'cm_glutes_hams', ['cm_quads']).mappings).toEqual([
        primary('glutes_max'), primary('hamstrings'), secondary('hip_abductors'), secondary('quads'),
      ]);
    });

    it.each([broad, detailed])('keeps multiple primary muscles when saving a name-only edit', (assignment) => {
      const squat = exerciseMapped([primary('glutes_max'), primary('quads'), secondary('spinal_erectors')]);
      const selection = editorOpenState(squat, null, assignment);
      const saved = validateEditorInput({ name: 'My Squat', loadInputMode: 'total_load',
        primaryMuscleGroupIds: selection.primaryMuscleGroupIds,
        secondaryMuscleRows: selection.secondaryMuscleRows, openedMappings: squat.mappings, assignment });
      expect(saved.mappings).toEqual([primary('glutes_max'), primary('quads'), secondary('spinal_erectors')]);
    });

    it.each([broad, detailed])('saves a primary as secondary when explicitly moved to the secondary selection', (assignment) => {
      const squat = exerciseMapped([primary('glutes_max'), primary('quads')]);
      const saved = validateEditorInput({ name: squat.name, loadInputMode: 'total_load',
        primaryMuscleGroupIds: [assignment.get('glutes_max')!.muscle.id],
        secondaryMuscleRows: [{ rowId: 'new-secondary-row', muscleGroupId: assignment.get('quads')!.muscle.id }],
        openedMappings: squat.mappings, assignment });
      expect(saved.mappings).toEqual([primary('glutes_max'), secondary('quads')]);
    });

    it('rewrites every Glute Max, Hamstrings and Hip Abductors mapping when Glutes & Hams turns secondary, and removes them all', () => {
      const deadlift = exerciseMapped([primary('glutes_max'), primary('hamstrings'), secondary('hip_abductors'), secondary('quads')]);
      expect(saveUnderBroad(deadlift, 'cm_quads', ['cm_glutes_hams']).mappings).toEqual([
        secondary('glutes_max'), secondary('hamstrings'), secondary('hip_abductors'), primary('quads'),
      ]);
      expect(saveUnderBroad(deadlift, 'cm_quads', []).mappings).toEqual([primary('quads')]);
    });

    it('keeps a Forearms mapping it hides under Broad, and needs no primary when the hidden one is primary', () => {
      const curl = exerciseMapped([primary('biceps'), secondary('forearms_grip')]);
      expect(editorOpenState(curl, null, broad)).toMatchObject({ primaryMuscleGroupIds: ['cm_biceps'], secondaryMuscleRows: [] });
      expect(saveUnderBroad(curl, 'cm_biceps', []).mappings).toEqual([primary('biceps'), secondary('forearms_grip')]);
      expect(saveUnderBroad(curl, 'cm_biceps', ['cm_back']).mappings).toEqual([
        secondary('back_lats'), primary('biceps'), secondary('forearms_grip'),
      ]);

      const agentWeighted = exerciseMapped([primary('biceps'), { muscleGroupId: 'forearms_grip', weight: 0.3, role: 'secondary' }]);
      expect(saveUnderBroad(agentWeighted, 'cm_biceps', []).mappings).toEqual([
        primary('biceps'), { muscleGroupId: 'forearms_grip', weight: 0.3, role: 'secondary' },
      ]);

      const wristCurl = exerciseMapped([primary('forearms_grip')]);
      expect(editorOpenState(wristCurl, null, broad).primaryMuscleGroupIds).toEqual([]);
      expect(saveUnderBroad(wristCurl, null, []).mappings).toEqual([primary('forearms_grip')]);
      expect(saveUnderBroad(curl, null, []).validation.primaryMuscleError).toBe('Select a primary muscle before saving.');
    });

    it('adds a tracked entry when the reported anchor is hidden, preserving its raw Primary', () => {
      const assignment = buildMuscleSetup(broadMuscleRows().map((row) => row.id === 'chest' ? { ...row, tracked: 0 } : row), BROAD_COMBINED_MUSCLES).assignment;
      const opened = exerciseMapped([primary('chest')]);
      expect(editorOpenState(opened, null, assignment)).toMatchObject({ primaryMuscleGroupIds: [], secondaryMuscleRows: [] });
      const saved = validateEditorInput({ name: opened.name, loadInputMode: 'total_load', primaryMuscleGroupIds: [],
        secondaryMuscleRows: [{ rowId: 'visible-chest', muscleGroupId: 'cm_chest' }], openedMappings: opened.mappings, assignment });
      expect(saved.mappings).toEqual([secondary('serratus_anterior'), primary('chest')]);
      expect(editorOpenState(exerciseMapped(saved.mappings!), null, assignment)).toMatchObject({
        primaryMuscleGroupIds: [], secondaryMuscleRows: [{ muscleGroupId: 'cm_chest' }],
      });
    });

    it('rejects a Primary selection that cannot resolve to any tracked entry', () => {
      const assignment = buildMuscleSetup(broadMuscleRows().map((row) =>
        ['chest', 'serratus_anterior'].includes(row.id) ? { ...row, tracked: 0 } : row), BROAD_COMBINED_MUSCLES).assignment;
      expect(validateEditorInput({ name: 'Exercise', loadInputMode: 'total_load', primaryMuscleGroupIds: ['cm_chest'],
        secondaryMuscleRows: [], assignment })).toMatchObject({
        validation: { primaryMuscleError: 'Select a primary muscle before saving.' }, mappings: null,
      });
    });

    it('opens with no primary when the primary is hidden, so an untouched Save keeps every role', () => {
      const backExtension = exerciseMapped([primary('spinal_erectors'), secondary('glutes_max'), secondary('hamstrings')]);
      expect(editorOpenState(backExtension, null, broad)).toMatchObject({
        primaryMuscleGroupIds: [],
        secondaryMuscleRows: [{ muscleGroupId: 'cm_glutes_hams' }],
      });
      expect(saveUnderBroad(backExtension, null, ['cm_glutes_hams']).mappings).toEqual([
        secondary('glutes_max'), secondary('hamstrings'), primary('spinal_erectors'),
      ]);
      const unmarked = exerciseMapped([{ muscleGroupId: 'quads', weight: 0.75, role: 'secondary' }, secondary('adductors')]);
      expect(editorOpenState(unmarked, null, broad).primaryMuscleGroupIds).toEqual(['cm_quads']);
    });
  });
});
