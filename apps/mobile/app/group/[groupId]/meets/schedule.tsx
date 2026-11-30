import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useState, type ReactNode } from 'react';
import { Alert, StyleSheet, Text, View } from 'react-native';
import { ActionButton, FormField, FormSection, Icon, IconButton, ScreenScroll, uiSpace, useUiText, useUiTextTone, type FormFieldProps, type IconName } from '@/components/ui';
import { GroupsSignInRequired } from '@/components/groups/sign-in-required';
import { GroupLostAccessState, GroupMissingDataState, GroupStateView, pickInlineError } from '@/components/groups/group-state-view';
import { GroupWriteNotice } from '@/components/groups/write-notice';
import { MeetSelectionEditor, MeetSelectionMode, MeetVoteLimitField } from '@/components/groups/meet-voting';
import { MeetChallengeEditor, MeetChallenges, MeetStagedChallenges, type MeetChallengeFormMode } from '@/components/groups/meet-challenges';
import { useAuth } from '@/src/auth';
import { canManageGroup } from '@/src/groups';
import { isMeetNotFound } from '@/src/groups/api';
import { openMeetMaps } from '@/src/groups/meet-location';
import { meetHref } from '@/src/groups/meet-presentation';
import { meetDraftEndLine, type MeetDraftKey } from '@/src/groups/meet-draft';
import { useMeetEditor } from '@/src/groups/use-meet-editor';

export default function MeetScheduleRoute() {
  const { isConfigured, user } = useAuth(); const { groupId, meetId } = useLocalSearchParams<{ groupId: string; meetId?: string }>();
  if (!isConfigured || !user) return <GroupsSignInRequired isConfigured={isConfigured} />;
  if (!groupId) return <GroupLostAccessState testID="meet-lost-access" />;
  return <MeetEditor key={`${user.id}:${groupId}:${meetId ?? 'new'}`} userId={user.id} groupId={groupId} meetId={meetId ?? null} />;
}
function MeetEditor({ groupId, meetId, userId }: { groupId: string; meetId: string | null; userId: string }) {
  const model = useMeetEditor(groupId, meetId, userId); const router = useRouter();
  const complete = async (check = false) => { const id = await (check ? model.checkStatus() : model.save()); if (id) router.replace(meetHref(groupId, id)); };
  let body;
  if (isMeetNotFound(model.definition.error)) body = <GroupStateView testID="meet-state" title="Meet unavailable" />;
  else if (model.group.lostAccess || model.definition.lostAccess || model.calendar.lostAccess) body = <GroupLostAccessState testID="meet-lost-access" />;
  else if (!model.group.data) body = <GroupMissingDataState error={pickInlineError(model.group.error)} offline={model.group.offline} onRetry={() => void model.group.refresh()} testIDPrefix="meet-form" />;
  else if (!canManageGroup(model.group.data.group.my_role)) body = <GroupStateView testID="meet-state" title="Only owners and admins can schedule meets" />;
  else if (model.permissions && !model.permissions.challenges) body = <GroupStateView testID="meet-state" title="This meet is cancelled" />;
  else if (!model.zone) body = <GroupStateView testID="meet-state" title="Set the group time zone before scheduling a meet" />;
  else if (!model.draft) body = <GroupMissingDataState error={pickInlineError(model.definition.error)} offline={model.definition.offline} onRetry={() => void model.definition.refresh()} testIDPrefix="meet-form-definition" />;
  else body = <MeetEditorFields model={model} userId={userId} groupId={groupId} onSave={() => void complete()} onCheck={() => void complete(true)} />;
  return <ScreenScroll keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" automaticallyAdjustKeyboardInsets testID="meet-form-screen"><Stack.Screen options={{ title: meetId ? 'Edit meet' : 'Schedule meet' }} />{body}</ScreenScroll>;
}
/**
 * The meet form, grouped as the meet page draws it: When (one date, start and
 * end in the group zone, named once; an end at or before the start ends the
 * next day [[meets.single-day]]), Where (venue, address and a Maps square once
 * it resolves), Message, then Challenges.
 */
function MeetEditorFields({ model, userId, groupId, onSave, onCheck }: { model: ReturnType<typeof useMeetEditor>; userId: string; groupId: string; onSave: () => void; onCheck: () => void }) {
  const [adding, setAdding] = useState(false);
  const busy = model.pending || model.checking || model.blocked;
  const editable = !!(!model.meet || model.permissions?.fields) && !busy;
  const field = (key: MeetDraftKey, label: string, extra: Partial<FormFieldProps> = {}) => <FormField key={key} label={label} accessibilityLabel={label}
    face="text" value={model.draft![key]} editable={editable} autoCorrect={false} onChangeText={value => model.change(key, value)} testID={`meet-form-${key}`} containerStyle={key === 'title' ? undefined : styles.grow} {...extra} />;
  const ballot = model.definition.data?.selection?.ballot;
  const selection = model.selectionDraft;
  const canEditVote = ballot && ballot.opened_at_ms !== null;
  const saveSelection = () => {
    if (!model.replacesBallot) { onSave(); return; }
    Alert.alert('Replace current ballot?', 'Athletes will need to vote again.',
      [{ text: 'Keep editing', style: 'cancel' }, { text: 'Replace ballot', style: 'destructive', onPress: onSave }]);
  };
  const form: MeetChallengeFormMode = { staged: model.staged, disabled: busy,
    onRemoveStaged: id => model.setStaged(previous => previous.filter(row => row.challengeId !== id)),
    onAddStaged: !model.meet || ballot || model.staged.length ? () => setAdding(true) : undefined };
  return <>
    {field('title', 'Title', { maxLength: 80, placeholder: 'Meet name' })}
    <MeetWhen model={model} field={field} />
    <MeetWhere model={model} field={field} />
    <FormSection title="Message">
      <View style={styles.block}><IconRow icon="notes">{field('note', 'Entry note', { maxLength: 1000, multiline: true })}</IconRow></View>
    </FormSection>
    {selection ? <FormSection title="Exercise selection">
      <View style={styles.block}><MeetSelectionMode mode={selection.mode} disabled={busy}
        onChange={mode => model.changeSelection({ ...selection, mode })} />
        {selection.mode === 'voting' && !canEditVote ?
          <MeetVoteLimitField value={selection.votesPerMember} disabled={busy}
            onChangeText={votesPerMember => model.changeSelection({ ...selection, votesPerMember })} /> : null}
      </View>
    </FormSection> : null}
    {selection?.mode === 'voting' ? canEditVote && model.zone ? <MeetSelectionEditor draft={{ ...selection, votesPerMember: String(ballot.votes_per_member ?? '') }} onChange={model.changeSelection}
      disabled={busy} voteLimitLocked exercises={model.exercises.data?.exercises} defaultCutoff={model.defaultCutoff} zone={model.zone} /> : null
      : model.definition.data && !ballot ? <MeetChallenges data={model.definition.data} userId={userId} onChanged={model.definition.refresh} form={form} />
        : <MeetStagedChallenges form={form} addDisabled={!model.exercises.data} />}

    <MeetEditorActions model={model} busy={busy} onSave={saveSelection} onCheck={onCheck} />
    {adding ? <MeetChallengeEditor groupId={groupId} meetId={null} userId={userId} challenge={null} onDismiss={() => setAdding(false)} onChanged={async () => undefined}
      onStage={challenge => model.setStaged(previous => [...previous, challenge])} /> : null}
  </>;
}

type FieldFor = (key: MeetDraftKey, label: string, extra?: Partial<FormFieldProps>) => ReactNode;

/** Where: venue and address, a Maps square once the address resolves, and what it resolved to. */
function MeetWhere({ model, field }: { model: ReturnType<typeof useMeetEditor>; field: FieldFor }) {
  const text = useUiText(); const tone = useUiTextTone();
  return <>
    <FormSection title="Where">
      <View style={styles.block}>
        <IconRow icon="location">{field('venue', 'Venue', { maxLength: 80 })}</IconRow>
        <IconRow>
          {field('address', 'Address', { maxLength: 200, onBlur: () => void model.checkAddress()})}
          {model.preview ? <IconButton framed name="arrow-up-right" tone="muted" accessibilityLabel="Open in Maps" testID="meet-form-open-maps" onPress={() => { void openMeetMaps(model.preview!).catch(() => undefined); }} /> : null}
        </IconRow>
        {model.checkingAddress ? <Text allowFontScaling={false} style={[text.meta, tone.muted, styles.indent]}>Checking address…</Text> : null}
        {model.preview ? <Text allowFontScaling={false} style={[text.meta, tone.muted, styles.indent]} testID="meet-form-address-found">{model.preview.address}</Text> : null}
      </View>
    </FormSection>
  </>;
}

/** The form's write state and its one primary action. */
function MeetEditorActions({ model, busy, onSave, onCheck }: { model: ReturnType<typeof useMeetEditor>; busy: boolean; onSave: () => void; onCheck: () => void }) {
  return <>
    {model.message ? <GroupWriteNotice testID="meet-write-notice" tone="error" message={model.message} /> : null}
    {model.blocked ? <ActionButton label={model.checking ? 'Checking…' : 'Check status'} disabled={model.checking || model.offline} variant="outline" onPress={onCheck} /> : null}
    {!model.meet || model.permissions?.fields || model.selectionChanged ? <ActionButton variant="primary" label={model.pending ? 'Saving…' : model.meet ? 'Save changes' : 'Schedule meet'} disabled={busy || model.checkingAddress} onPress={onSave} testID="meet-form-submit" /> : null}
  </>;
}

/** When: the group zone named once, one date, start and end on a row, and the end's day spelled out when it rolls over. */
function MeetWhen({ model, field }: { model: ReturnType<typeof useMeetEditor>; field: FieldFor }) {
  const text = useUiText(); const tone = useUiTextTone();
  const draft = model.draft!;
  const ends = meetDraftEndLine(draft, model.zone!, model.dateFormat);
  const zone = <View style={styles.accessory}><Text allowFontScaling={false} style={[text.meta, tone.pageMuted]} testID="meet-form-zone">{`Group time · ${model.zone}`}</Text></View>;
  return <FormSection title="When" titleAccessory={zone}>
    <View style={styles.block}>
      <IconRow icon="calendar-grid">{field('date', `Date (${model.dateFormat})`, { face: 'figure' })}</IconRow>
      <IconRow>
        {field('start', 'Start (HH:MM)', { face: 'figure'})}
        <Text allowFontScaling={false} style={[text.figure, tone.faint]}>–</Text>
        {field('end', 'End (HH:MM)', { face: 'figure'})}
      </IconRow>
      {ends ? <Text allowFontScaling={false} style={[text.meta, tone.muted, styles.indent]} testID="meet-form-ends">{ends}</Text> : null}
    </View>
  </FormSection>;
}

/** A row of fields under a leading icon; a row without one keeps the icon's column so fields align. */
function IconRow({ icon, children }: { icon?: IconName; children: ReactNode }) {
  return <View style={styles.row}>
    <View style={styles.icon}>{icon ? <Icon name={icon} colorRole="inkMuted" size="sm" /> : null}</View>
    <View style={[styles.row, styles.grow]}>{children}</View>
  </View>;
}

const styles = StyleSheet.create({
  block: { padding: uiSpace.md, gap: uiSpace.sm },
  row: { flexDirection: 'row', alignItems: 'center', gap: uiSpace.sm },
  grow: { flex: 1 },
  icon: { width: uiSpace.lg, alignItems: 'center' },
  indent: { marginLeft: uiSpace.lg + uiSpace.sm },
  accessory: { marginLeft: 'auto' },
});
