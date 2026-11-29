import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { FormField, uiSpace, useUiText, useUiTextTone } from '@/components/ui';
import {
  GROUP_DESCRIPTION_MAX_LENGTH,
  GROUP_NAME_MAX_LENGTH,
  describeGroupWriteError,
  updateGroup,
  useGroupAction,
  validateGroupDetails,
  type GroupSummary,
  type GroupUpdateInput,
} from '@/src/groups';

import { GroupWriteNotice } from './write-notice';

type Field = 'name' | 'description';

/**
 * The group page's Name and Description: each a label over its text box. An
 * owner or admin edits in place, and leaving a field saves it (`group_update`,
 * online only). Nothing writes when the trimmed text is unchanged or invalid; a
 * failed write keeps the typed text with the reason under the fields. A member
 * reads the same two values.
 */
export function GroupDetailsInline({ summary, canEdit, onSaved }: {
  summary: GroupSummary;
  canEdit: boolean;
  /** Re-reads the group after a successful save. */
  onSaved: () => Promise<void>;
}) {
  const [name, setName] = useState(summary.name);
  const [description, setDescription] = useState(summary.description ?? '');
  const [touched, setTouched] = useState<Record<Field, boolean>>({ name: false, description: false });
  const update = useGroupAction((input: GroupUpdateInput) => updateGroup(summary.group_id, input));
  const validation = validateGroupDetails(name, description);

  const save = async (field: Field) => {
    setTouched((previous) => ({ ...previous, [field]: true }));
    if (!validation.valid || update.pending) return;
    const { value } = validation;
    if (value.name === summary.name && value.description === (summary.description ?? null)) return;
    const result = await update.run({ ...value, bodyweightCalculationsEnabled: summary.bodyweight_calculations_enabled });
    if (result.ok) await onSaved();
  };

  if (!canEdit) return <ReadOnlyDetails summary={summary} />;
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
        onChangeText={setName}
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
        onChangeText={setDescription}
        placeholder="What the group is about"
        testID="group-details-description-input"
        value={description}
      />
      {update.pending ? <SavingLine /> : null}
      {update.error ? <GroupWriteNotice message={describeGroupWriteError(update.error)} testID="group-details-error" tone="error" /> : null}
    </View>
  );
}

function SavingLine() {
  const text = useUiText();
  const tone = useUiTextTone();
  return <Text allowFontScaling={false} style={[text.meta, tone.pageMuted]} testID="group-details-saving">Saving…</Text>;
}

function ReadOnlyDetails({ summary }: { summary: GroupSummary }) {
  return (
    <View style={styles.fields} testID="group-details">
      <FormField accessibilityLabel="Group name" editable={false} face="text" label="Name" testID="group-details-name-input" value={summary.name} />
      {summary.description ? (
        <FormField accessibilityLabel="Group description" editable={false} face="text" label="Description" multiline
          testID="group-details-description-input" value={summary.description} />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  fields: { gap: uiSpace.md },
});
