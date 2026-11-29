import { useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { FormField, FormSection, ListRow, uiSpace, useUiText, useUiTextTone } from '@/components/ui';
import {
  GROUP_DESCRIPTION_MAX_LENGTH,
  GROUP_NAME_MAX_LENGTH,
  describeGroupWriteError,
  validateGroupDetails,
  type GroupSummary,
} from '@/src/groups';

import type { GroupDetailsWriter } from './use-group-details-writer';
import { GroupWriteNotice } from './write-notice';

type Field = 'name' | 'description';
type Drafts = Record<Field, string | null>;

const savedValue = (summary: GroupSummary, field: Field): string =>
  field === 'name' ? summary.name : summary.description ?? '';

/** A field's change to write, or null when there is nothing valid to write. */
function pendingChange(summary: GroupSummary, field: Field, draft: string | null) {
  if (draft === null) return null;
  const name = field === 'name' ? draft : summary.name;
  const description = field === 'description' ? draft : summary.description ?? '';
  const validation = validateGroupDetails(name, description);
  const value = validation.value[field];
  if (!validation.valid || value === (field === 'name' ? summary.name : summary.description)) return null;
  return field === 'name' ? { name: validation.value.name } : { description: validation.value.description };
}

/**
 * The group page's Name and Description: each a label over its text box. An
 * owner or admin edits in place; leaving a field (or the page) saves that field
 * alone onto the newest group (`group_update`, online only, through the page's
 * one writer). Until a field is typed in it shows the group as last read, so a
 * rename elsewhere shows up and is never written back over. Nothing writes when
 * the trimmed text is unchanged or invalid; a failed write keeps the typed text
 * with the reason under the fields. A member reads the two values as text.
 */
export function GroupDetailsInline({ summary, canEdit, writer }: {
  summary: GroupSummary;
  canEdit: boolean;
  writer: GroupDetailsWriter;
}) {
  const [drafts, setDrafts] = useState<Drafts>({ name: null, description: null });
  const [touched, setTouched] = useState<Record<Field, boolean>>({ name: false, description: false });
  const name = drafts.name ?? summary.name;
  const description = drafts.description ?? summary.description ?? '';
  const validation = validateGroupDetails(name, description);

  const save = async (field: Field) => {
    setTouched((previous) => ({ ...previous, [field]: true }));
    const change = pendingChange(summary, field, drafts[field]);
    if (!change) {
      // Unchanged text drops its draft, so the field follows the group again.
      if (drafts[field] !== null && drafts[field]!.trim() === savedValue(summary, field)) {
        setDrafts((previous) => ({ ...previous, [field]: null }));
      }
      return;
    }
    const typed = drafts[field];
    const result = await writer.write(change, 'details');
    if (result.ok) setDrafts((previous) => (previous[field] === typed ? { ...previous, [field]: null } : previous));
  };

  useFlushOnLeave(summary, canEdit ? drafts : { name: null, description: null }, writer);

  if (!canEdit) return <ReadOnlyDetails summary={summary} />;
  const error = writer.errorFor('details');
  return (
    <View style={styles.fields} testID="group-details">
      <FormField
        accessibilityLabel="Group name"
        error={touched.name ? validation.errors.name : undefined}
        errorTestID="group-details-name-error"
        face="text"
        hint={`Up to ${GROUP_NAME_MAX_LENGTH} characters`}
        label="Name"
        onBlur={() => void save('name')}
        onChangeText={(text) => setDrafts((previous) => ({ ...previous, name: text }))}
        placeholder="e.g. Garage Gym"
        returnKeyType="done"
        testID="group-details-name-input"
        value={name}
      />
      <FormField
        accessibilityLabel="Group description"
        error={touched.description ? validation.errors.description : undefined}
        errorTestID="group-details-description-error"
        face="text"
        hint={`${description.trim().length}/${GROUP_DESCRIPTION_MAX_LENGTH}`}
        label="Description"
        multiline
        onBlur={() => void save('description')}
        onChangeText={(text) => setDrafts((previous) => ({ ...previous, description: text }))}
        placeholder="What the group is about"
        testID="group-details-description-input"
        value={description}
      />
      {writer.pending ? <SavingLine /> : null}
      {error ? <GroupWriteNotice message={describeGroupWriteError(error)} testID="group-details-error" tone="error" /> : null}
    </View>
  );
}

/** Leaving the page fires no blur, so a typed, valid change is written on the way out. */
function useFlushOnLeave(summary: GroupSummary, drafts: Drafts, writer: GroupDetailsWriter) {
  const state = useRef({ summary, drafts, writer });
  useEffect(() => {
    state.current = { summary, drafts, writer };
  });
  useEffect(() => () => {
    const { summary: last, drafts: typed, writer: write } = state.current;
    for (const field of ['name', 'description'] as const) {
      const change = pendingChange(last, field, typed[field]);
      if (change) void write.write(change, 'details');
    }
  }, []);
}

function SavingLine() {
  const text = useUiText();
  const tone = useUiTextTone();
  return <Text allowFontScaling={false} style={[text.meta, tone.pageMuted]} testID="group-details-saving">Saving…</Text>;
}

function ReadOnlyDetails({ summary }: { summary: GroupSummary }) {
  return (
    <FormSection testID="group-details">
      <ListRow density="list" description={summary.name} label="Name" testID="group-details-name" />
      {summary.description ? (
        <ListRow density="list" description={summary.description} divider label="Description" testID="group-details-description" />
      ) : null}
    </FormSection>
  );
}

const styles = StyleSheet.create({
  fields: { gap: uiSpace.md },
});
