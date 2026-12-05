import { useRef, useState } from 'react';
import { Keyboard, ScrollView, StyleSheet, Text } from 'react-native';

import { ActionButton, FormField, Notice, Sheet } from '@/components/ui';
import { useUiText, useUiTextTone } from '@/components/ui/text-roles';
import { uiSpace } from '@/components/ui/tokens';
import {
  addTrainingNote,
  toLocalDateKey,
  TRAINING_NOTE_MAX_LENGTH,
  TrainingNoteInputError,
} from '@/src/data/training-notes';
import { NOTE_SAVE_ERROR } from './note-form';

/** What a note from the recorder attaches to: the whole session, or one exercise in it. */
export type AttachedNoteTarget =
  | { kind: 'session' }
  | { kind: 'exercise'; exerciseId: string; exerciseName: string };

/** The sheet's title and the line that says where the note goes. */
export const attachedNoteCopy = (target: AttachedNoteTarget) =>
  target.kind === 'session'
    ? { title: 'Session note', attachedTo: 'Attached to this session' }
    : { title: 'Exercise note', attachedTo: `Attached to ${target.exerciseName} in this session` };

type AttachedNoteSheetProps = {
  visible: boolean;
  target: AttachedNoteTarget;
  sessionId: string;
  onDismiss: () => void;
  onSaved?: () => void;
};

/**
 * A quick note from the session recorder's ⋮: where it goes, the text, Save.
 * Dated today ([[notes.definition]]); a failed save keeps the text.
 */
export function AttachedNoteSheet({ visible, target, sessionId, onDismiss, onSaved }: AttachedNoteSheetProps) {
  const text = useUiText();
  const tone = useUiTextTone();
  const [body, setBody] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);
  const copy = attachedNoteCopy(target);

  // Each opening starts empty.
  const [wasVisible, setWasVisible] = useState(visible);
  if (visible !== wasVisible) {
    setWasVisible(visible);
    if (visible) { setBody(''); setError(null); }
  }

  const save = async () => {
    if (saving.current) return;
    saving.current = true;
    setBusy(true);
    setError(null);
    try {
      await addTrainingNote({
        body,
        notedOn: toLocalDateKey(new Date()),
        exerciseId: target.kind === 'exercise' ? target.exerciseId : null,
        sessionId,
      });
      Keyboard.dismiss();
      onSaved?.();
      onDismiss();
    } catch (saveError) {
      setError(saveError instanceof TrainingNoteInputError ? saveError.message : NOTE_SAVE_ERROR);
    } finally {
      saving.current = false;
      setBusy(false);
    }
  };

  return (
    <Sheet dismissLabel="Dismiss note" keyboardAvoiding onDismiss={() => { if (!saving.current) onDismiss(); }}
      testID="attached-note-sheet" title={copy.title} visible={visible}>
      <ScrollView contentContainerStyle={styles.form} keyboardShouldPersistTaps="handled">
        <Text allowFontScaling={false} style={[text.body, tone.muted]} testID="attached-note-target">
          {copy.attachedTo}
        </Text>
        <FormField accessibilityLabel="Note" autoFocus editable={!busy} face="text" label="Note"
          maxLength={TRAINING_NOTE_MAX_LENGTH} multiline onChangeText={setBody} testID="attached-note-body" value={body} />
        {error ? <Notice live message={error} testID="attached-note-error" tone="danger" /> : null}
        <ActionButton disabled={busy} label={busy ? 'Saving…' : 'Save note'} onPress={() => { void save(); }}
          testID="attached-note-save" variant="primary" />
      </ScrollView>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  // Sheet rows bring their own inset; a form inside the sheet needs one.
  form: {
    paddingHorizontal: uiSpace.lg,
    paddingBottom: uiSpace.md,
    gap: uiSpace.md,
  },
});
