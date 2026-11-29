import { useLayoutEffect, useRef, useState, type ComponentRef } from 'react';
import { StyleSheet, View, type TextInput } from 'react-native';

import { ActionButton } from '@/components/ui/action-button';
import { FormField } from '@/components/ui/form-field';
import { uiSpace } from '@/components/ui/tokens';
import { TRAINING_NOTE_MAX_LENGTH } from '@/src/data/training-notes';
import { suggestNoteTags } from '@/src/notes/note-tags';

type NoteBodyFieldProps = {
  body: string;
  onChangeBody: (body: string) => void;
  saving: boolean;
  recentTags: readonly string[];
};

export function NoteBodyField({ body, onChangeBody, saving, recentTags }: NoteBodyFieldProps) {
  const input = useRef<ComponentRef<typeof TextInput>>(null);
  const pendingCaret = useRef<number | null>(null);
  const [selection, setSelection] = useState<{ start: number; end: number } | null>(null);
  const suggestions = suggestNoteTags(body, selection, recentTags, TRAINING_NOTE_MAX_LENGTH);

  useLayoutEffect(() => {
    const caret = pendingCaret.current;
    if (caret === null) return;
    pendingCaret.current = null;
    input.current?.setSelection(caret, caret);
  }, [body]);

  return (
    <View style={styles.field}>
      <FormField
        accessibilityLabel="Note"
        editable={!saving}
        face="text"
        inputRef={input}
        label="Note"
        maxLength={TRAINING_NOTE_MAX_LENGTH}
        multiline
        onChangeText={onChangeBody}
        onSelectionChange={({ nativeEvent }) => setSelection(nativeEvent.selection)}
        testID="note-form-body"
        value={body}
      />
      {suggestions.length > 0 ? (
        <View style={styles.suggestions}>
          {suggestions.map((suggestion) => (
            <ActionButton
              accessibilityLabel={`Insert ${suggestion.tag}`}
              disabled={saving}
              key={suggestion.tag}
              label={suggestion.tag}
              onPress={() => {
                pendingCaret.current = suggestion.caret;
                setSelection({ start: suggestion.caret, end: suggestion.caret });
                onChangeBody(suggestion.body);
                input.current?.focus();
              }}
              size="compact"
              variant="outline"
            />
          ))}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  field: {
    gap: uiSpace.sm,
  },
  suggestions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: uiSpace.sm,
  },
});
