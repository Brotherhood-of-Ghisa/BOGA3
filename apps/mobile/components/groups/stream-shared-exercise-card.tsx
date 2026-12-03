import { useMemo, useState } from 'react';
import { Text, View } from 'react-native';

import { useOpenExerciseEditor } from '@/components/exercise-catalog/exercise-editor-request';
import {
  ActionButton,
  Card,
  Notice,
  Tag,
  makeStyles,
  uiFonts,
  uiSpace,
  uiTypography,
} from '@/components/ui';
import { GroupWriteNotice } from './write-notice';
import { saveExerciseCatalogExercise } from '@/src/data/exercise-catalog';
import { useExerciseCatalog } from '@/src/exercise-catalog/cache';
import { reportedExerciseMuscles, reportedMuscleName } from '@/src/exercise-catalog/reported-muscles';
import { LOAD_INPUT_MODE_LABELS } from '@/src/exercise-core';
import { formatBoardDate } from '@/src/groups/board-view-model';
import type { CompetitionStreamSharedExerciseWire } from '@/src/groups/competition-wire';
import { formatMemberName } from '@/src/groups/stream-view-model';
import { sharedExerciseImportInput } from '@/src/groups/shared-exercise-import';
import { useDateFormat } from '@/src/preferences/hooks';

type Props = {
  item: CompetitionStreamSharedExerciseWire;
  userId: string | null;
  showGroupName: boolean;
  onAdded?: (exerciseName: string) => void;
};

export function StreamSharedExerciseCard({ item, userId, showGroupName, onAdded }: Props) {
  const styles = useStyles();
  const dateFormat = useDateFormat();
  const catalog = useExerciseCatalog();
  const openExerciseEditor = useOpenExerciseEditor();

  const [pending, setPending] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const isAuthor = item.shared_by.user_id === userId;
  const who = isAuthor ? 'You' : formatMemberName(item.shared_by.username);
  const date = formatBoardDate(item.sort_at_ms, dateFormat);

  const matchingExercise = catalog.exercises.some(exercise => !exercise.deletedAt &&
    exercise.name.trim().toLowerCase() === item.exercise.name.trim().toLowerCase());
  const testID = `group-stream-shared-exercise-${item.id}`;
  const input = sharedExerciseImportInput(item.exercise);

  const muscleNames = useMemo(() => {
    const exerciseForReport = {
      mappings: item.exercise.mappings.map((m, index) => ({
        id: `m-${index}`,
        muscleGroupId: m.muscle_group_id,
        weight: m.weight,
        role: m.role ?? null,
      })),
    };
    return reportedExerciseMuscles(exerciseForReport, catalog.muscleSetup.assignment)
      .map(({ muscleGroupId }) => reportedMuscleName(catalog.muscleSetup, catalog.muscleGroupsById, muscleGroupId))
      .filter((name): name is string => Boolean(name));
  }, [catalog.muscleGroupsById, catalog.muscleSetup, item.exercise.mappings]);

  const added = (name: string) => {
    setFeedback(`Added "${name}" to your exercises.`);
    onAdded?.(name);
  };

  const handleDirectAdd = async () => {
    setError(null);
    setPending(true);
    try {
      const exercise = await saveExerciseCatalogExercise(input);
      added(exercise.name);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not add exercise.');
    } finally {
      setPending(false);
    }
  };

  const handleOpenCustomizer = () => openExerciseEditor({
    title: 'Customize shared exercise', prefill: input,
    onSave: saveExerciseCatalogExercise, onSaved: exercise => added(exercise.name),
  });

  return (
    <Card accessibilityLabel={`${who} shared ${item.exercise.name}`} style={styles.card} testID={testID}>
      {showGroupName ? <Text allowFontScaling={false} style={styles.muted}>{item.group_id}</Text> : null}
      <Text allowFontScaling={false} style={styles.label}>
        {who} shared an exercise
      </Text>
      <Text allowFontScaling={false} style={styles.exerciseName}>
        {item.exercise.name}
      </Text>
      <View style={styles.metaRow}>
        <Tag label={LOAD_INPUT_MODE_LABELS[item.exercise.load_input_mode]} tone="neutral" />
        {!isAuthor && matchingExercise ? <Tag label="Already in your exercises" testID={`${testID}-status-exists`} tone="neutral" /> : null}
      </View>
      {muscleNames.length > 0 ? (
        <View style={styles.musclePillsRow}>
          {muscleNames.map((name, idx) => (
            <Tag key={idx} label={name} tone="neutral" />
          ))}
        </View>
      ) : null}
      {error ? <Notice live message={error} testID={`${testID}-error`} tone="danger" /> : null}
      {feedback ? (
        <GroupWriteNotice message={feedback} testID={`${testID}-feedback`} tone="success" />
      ) : !isAuthor && !matchingExercise ? (
        <View style={styles.actionsRow}>
          <ActionButton accessibilityLabel={`Add ${item.exercise.name} to my exercises`} label="Add" onPress={() => void handleDirectAdd()}
            disabled={pending} size="compact" testID={`${testID}-add-btn`} variant="primary" />
          <ActionButton label="Customize…" onPress={handleOpenCustomizer}
            disabled={pending} size="compact" testID={`${testID}-customize-btn`} variant="outline" />
        </View>
      ) : null}
      <Text allowFontScaling={false} style={styles.muted}>
        {date}
      </Text>
    </Card>
  );
}

const useStyles = makeStyles((roles) => ({
  card: { padding: uiSpace.md, gap: uiSpace.xs },
  label: { fontFamily: uiFonts.display.family, fontSize: uiTypography.size.sm, color: roles.record },
  exerciseName: { fontFamily: uiFonts.display.family, fontSize: uiTypography.size.lg, color: roles.ink },
  metaRow: { flexDirection: 'row', flexWrap: 'wrap', gap: uiSpace.xs, marginTop: uiSpace.xs },
  musclePillsRow: { flexDirection: 'row', flexWrap: 'wrap', gap: uiSpace.xs, marginTop: uiSpace.xs },
  actionsRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: uiSpace.sm, marginTop: uiSpace.xs },
  muted: { fontFamily: uiFonts.body.family, fontSize: uiTypography.size.sm, color: roles.inkMuted },
}));
