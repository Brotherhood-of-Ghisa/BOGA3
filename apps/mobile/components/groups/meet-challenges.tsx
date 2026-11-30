import type { StagedMeetChallenge } from '@/src/groups/meet-draft';
import { useCallback, useState, type ReactNode } from 'react';
import { Alert, ScrollView, Text, View } from 'react-native';
import { ActionButton, ActionRow, Card, ChoiceRow, FormSection, IconButton, makeStyles, SearchField, SectionHeader, Sheet, uiBorder, uiSpace, useUiText, useUiTextTone } from '@/components/ui';
import { listCompetitionExercises, removeMeetChallenge, saveMeetChallenge } from '@/src/groups/api';
import { groupCacheKeys } from '@/src/groups/cache';
import { createCoWId } from '@/src/groups/cow-draft';
import { canEditMeetChallenge, MEET_METRICS, meetMetrics, meetPermissions, meetWriteMessage } from '@/src/groups/meet-presentation';
import type { MeetChallengeWire, MeetDetailWire, MeetMetric } from '@/src/groups/meet-wire';
import { useGroupAction } from '@/src/groups/use-group-action';
import { useGroupResource } from '@/src/groups/use-group-resource';
import { useMeetClock } from '@/src/groups/use-meets';
import type { MeetResultsWire } from '@/src/groups/meet-results-wire';
import { meetChallengeLatestAtMs } from '@/src/groups/meet-results-view-model';
import { MeetStandings } from './meet-standings';
import { GroupCycleButton } from './group-cycle-button';
import { filterPodiumCards, sortPodiumCards } from './group-leaderboards-page';
import { GroupWriteNotice } from './write-notice';
import { GroupMissingDataState, GroupStateView, pickInlineError } from './group-state-view';

/** The schedule form's challenges: rows staged before the meet saves, and how Add works there. */
export type MeetChallengeFormMode = {
  staged: StagedMeetChallenge[];
  onRemoveStaged: (challengeId: string) => void;
  /** Present while Add stages (a new meet, or staged rows still unsaved); absent, Add saves at once. */
  onAddStaged?: () => void;
  disabled: boolean;
};

/** Add, edit and remove for a meet's saved challenges: the catalogue Add needs, the editor in view and the remove write. */
function useChallengeActions(data: MeetDetailWire, userId: string, onChanged: () => Promise<void>) {
  const catalogueRead = useCallback(() => listCompetitionExercises(data.meet.group_id), [data.meet.group_id]);
  const catalogue = useGroupResource({ userId, cacheKey: groupCacheKeys.groupExercises(data.meet.group_id), fetcher: catalogueRead, evictGroupIdOnNotFound: data.meet.group_id });
  const [editing, setEditing] = useState<MeetChallengeWire | 'new' | null>(null);
  const now = useMeetClock();
  const permissions = meetPermissions(data.meet, data.viewer.role, now);
  const remove = useGroupAction((challenge: MeetChallengeWire) => removeMeetChallenge(data.meet.group_id, data.meet.meet_id, challenge.challenge_id, challenge.version));
  const [message, setMessage] = useState<string | null>(null);
  const removeChallenge = async (challenge: MeetChallengeWire) => {
    const result = await remove.run(challenge);
    setMessage(result.ok ? null : meetWriteMessage(result.error.code, remove.offline));
    await onChanged();
  };
  const confirmRemove = (challenge: MeetChallengeWire) => Alert.alert('Remove challenge?', challenge.exercise_name,
    [{ text: 'Keep challenge', style: 'cancel' }, { text: 'Remove', style: 'destructive', onPress: () => void removeChallenge(challenge) }]);
  const notice = message ? <GroupWriteNotice testID="meet-write-notice" message={message} tone="error" /> : null;
  const editor = <>
    {editing ? <MeetChallengeEditor key={editing === 'new' ? 'new' : editing.challenge_id} userId={userId}
      groupId={data.meet.group_id} meetId={data.meet.meet_id} challenge={editing === 'new' ? null : editing} onDismiss={() => setEditing(null)} onChanged={onChanged} /> : null}
  </>;
  const editable = (challenge: MeetChallengeWire) => permissions.challenges && canEditMeetChallenge(challenge, data.viewer.role, userId);
  return { catalogue, permissions, setEditing, confirmRemove, removing: remove.pending, editable, notice, editor };
}

/** How the meet page orders its challenge cards: by exercise name, or the latest ranked set first. */
export type MeetChallengeOrder = 'name' | 'recent';
const ORDER_OPTIONS = [
  { value: 'name' as const, label: 'A–Z', spokenLabel: 'A to Z' },
  { value: 'recent' as const, label: 'Last updated' },
];

/**
 * The meet page's Challenges: a section header with Add as a framed +, a
 * search box narrowing the cards by exercise name and a pill ordering them
 * A–Z or by the latest set in their standings (`recorded_at_ms`; challenges
 * without standings last), then one card per challenge: the exercise as a
 * title, its metric, framed edit / remove squares, the standings box once the
 * page has `results`, and who added it. Online-only writes; author/admin
 * actions and per-challenge versions.
 */
export function MeetChallengeCards({ data, userId, onChanged, results, readOnly = false }: { data: MeetDetailWire; userId: string; onChanged: () => Promise<void>; results: MeetResultsWire | null; readOnly?: boolean }) {
  const actions = useChallengeActions(data, userId, onChanged); const styles = useStyles();
  const [query, setQuery] = useState(''); const [order, setOrder] = useState<MeetChallengeOrder>('name');
  const addDisabled = !actions.catalogue.data;
  const cards = data.challenges.map(challenge => ({ challenge, name: challenge.exercise_name, archived: challenge.exercise_archived,
    latestRecordAtMs: meetChallengeLatestAtMs(results, challenge.challenge_id) }));
  const shown = sortPodiumCards(filterPodiumCards(cards, query), order);
  const add = !readOnly && actions.permissions.challenges
    ? <IconButton framed name="plus" accessibilityLabel="Add challenge" testID="meet-add-challenge" disabled={addDisabled} onPress={() => actions.setEditing('new')} /> : undefined;
  return <View style={styles.cards} testID="meet-challenges">
    <SectionHeader title={`Challenges · ${data.challenges.length}`} trailing={add} />
    {actions.notice}
    {data.challenges.length ? <View style={styles.controls}>
      <View style={styles.search}>
        <SearchField accessibilityLabel="Search challenges" onChangeText={setQuery} placeholder="Search exercises" testID="meet-challenges-search" value={query} />
      </View>
      <GroupCycleButton accessibilityLabel="Order" onChange={setOrder} options={ORDER_OPTIONS} style={styles.order} testID="meet-challenges-order" value={order} />
    </View> : <Card><NoChallenges /></Card>}
    {data.challenges.length && !shown.length ? <GroupStateView testID="meet-challenges-no-match" title="No challenges match" /> : null}
    {shown.map(({ challenge }) => <Card key={challenge.challenge_id} testID={`meet-challenge-${challenge.challenge_id}`} style={styles.challenge}>
      <SavedChallengeBody challenge={challenge} userId={userId} results={results} showAuthor={!readOnly} editable={!readOnly && actions.editable(challenge)} disabled={actions.removing || addDisabled}
        onEdit={() => actions.setEditing(challenge)} onRemove={() => actions.confirmRemove(challenge)} />
    </Card>)}
    {actions.editor}
  </View>;
}

/**
 * The schedule form's challenges in one card, a hairline between them: the
 * saved ones (edit / remove), the staged rows after them, and Add as the
 * card's last row.
 */
export function MeetChallenges({ data, userId, onChanged, form }: { data: MeetDetailWire; userId: string; onChanged: () => Promise<void>; form: MeetChallengeFormMode }) {
  const actions = useChallengeActions(data, userId, onChanged); const styles = useStyles();
  const addDisabled = !actions.catalogue.data || form.disabled;
  const onAdd = form.onAddStaged ?? (() => actions.setEditing('new'));
  const count = data.challenges.length + form.staged.length;
  return <>
    <FormSection title={`Challenges · ${count}`} testID="meet-challenges">
      {data.challenges.map((challenge, index) => <View key={challenge.challenge_id} testID={`meet-challenge-${challenge.challenge_id}`} style={[styles.challenge, index > 0 ? styles.divider : null]}>
        <SavedChallengeBody challenge={challenge} userId={userId} showAuthor={false} editable={actions.editable(challenge)} disabled={actions.removing || addDisabled}
          onEdit={() => actions.setEditing(challenge)} onRemove={() => actions.confirmRemove(challenge)} />
      </View>)}
      {form.staged.map((challenge, index) => <StagedChallengeRow key={challenge.challengeId} challenge={challenge} divider={index + data.challenges.length > 0} disabled={form.disabled} onRemove={() => form.onRemoveStaged(challenge.challengeId)} />)}
      {!count ? <NoChallenges /> : null}
      {actions.permissions.challenges ? <ActionRow kind="act" icon="plus" label="Add challenge" divider={count > 0} disabled={addDisabled} onPress={onAdd} testID="meet-add-challenge" /> : null}
    </FormSection>
    {actions.notice}
    {actions.editor}
  </>;
}

/** A new meet's challenges before it saves: staged rows and Add as the card's last row. */
export function MeetStagedChallenges({ form, addDisabled }: { form: MeetChallengeFormMode; addDisabled: boolean }) {
  return <FormSection title={`Challenges · ${form.staged.length}`} testID="meet-challenges">
    {form.staged.map((challenge, index) => <StagedChallengeRow key={challenge.challengeId} challenge={challenge} divider={index > 0} disabled={form.disabled} onRemove={() => form.onRemoveStaged(challenge.challengeId)} />)}
    {!form.staged.length ? <NoChallenges /> : null}
    <ActionRow kind="act" icon="plus" label="Add challenge" divider={form.staged.length > 0} disabled={addDisabled || form.disabled} onPress={() => form.onAddStaged?.()} testID="meet-add-challenge" />
  </FormSection>;
}

/** A saved challenge's content; the caller draws its frame (a card on the page, a divided row on the form). */
function SavedChallengeBody({ challenge, userId, results, showAuthor, editable, disabled, onEdit, onRemove }: {
  challenge: MeetChallengeWire; userId: string; results?: MeetResultsWire | null; showAuthor: boolean; editable: boolean; disabled: boolean; onEdit: () => void; onRemove: () => void;
}) {
  const text = useUiText(); const tone = useUiTextTone();
  return <>
    <MeetChallengeHeading name={challenge.exercise_name} metric={challenge.metric}>
      {editable ? <>
        <IconButton framed name="pencil" tone="muted" accessibilityLabel={`Edit challenge ${challenge.exercise_name}`} testID={`meet-challenge-edit-${challenge.challenge_id}`} disabled={disabled} onPress={onEdit} />
        <IconButton framed name="trash" tone="danger" accessibilityLabel={`Remove challenge ${challenge.exercise_name}`} testID={`meet-challenge-remove-${challenge.challenge_id}`} disabled={disabled} onPress={onRemove} />
      </> : null}
    </MeetChallengeHeading>
    {results ? <MeetStandings results={results} challenge={challenge} userId={userId} /> : null}
    {showAuthor ? <Text allowFontScaling={false} style={[text.meta, tone.faint]}>{`Added by ${challenge.author?.username ?? 'Former member'}`}</Text> : null}
  </>;
}

/** A challenge staged on the form, saved with the meet; removing it needs no confirmation. */
function StagedChallengeRow({ challenge, divider, disabled, onRemove }: { challenge: StagedMeetChallenge; divider: boolean; disabled: boolean; onRemove: () => void }) {
  const styles = useStyles();
  return <View testID={`meet-staged-${challenge.challengeId}`} style={[styles.challenge, divider ? styles.divider : null]}>
    <MeetChallengeHeading name={challenge.exerciseName} metric={challenge.metric}>
      <IconButton framed name="trash" tone="danger" accessibilityLabel={`Remove challenge ${challenge.exerciseName}`} testID={`meet-staged-remove-${challenge.challengeId}`} disabled={disabled} onPress={onRemove} />
    </MeetChallengeHeading>
  </View>;
}

function NoChallenges() {
  const text = useUiText(); const styles = useStyles();
  return <Text allowFontScaling={false} style={[text.body, styles.challenge]}>No challenges</Text>;
}

/** A challenge's title row: the exercise, its metric under it, and the row's square controls on the right. */
export function MeetChallengeHeading({ name, metric, children }: { name: string; metric: MeetMetric; children?: ReactNode }) {
  const text = useUiText(); const tone = useUiTextTone(); const styles = useStyles();
  return <View style={styles.heading}>
    <View style={styles.name}>
      <Text allowFontScaling={false} style={text.title}>{name}</Text>
      <Text allowFontScaling={false} style={[text.label, tone.muted]}>{MEET_METRICS[metric]}</Text>
    </View>
    {children}
  </View>;
}

const useStyles = makeStyles((roles) => ({
  challenge: { padding: uiSpace.md, gap: uiSpace.sm },
  divider: { borderTopWidth: uiBorder.width, borderTopColor: roles.ruleSoft },
  heading: { flexDirection: 'row', alignItems: 'center', gap: uiSpace.sm },
  name: { flex: 1, gap: uiSpace.xs },
  cards: { gap: uiSpace.md },
  controls: { flexDirection: 'row', alignItems: 'center', gap: uiSpace.sm },
  search: { flex: 1, minWidth: 0 },
  order: { flex: 0, minWidth: 112 },
}));

export function MeetChallengeEditor({ groupId, meetId, userId, challenge, onDismiss, onChanged, onStage }: {
  groupId: string; meetId: string | null; userId: string; challenge: MeetChallengeWire | null; onDismiss: () => void; onChanged: () => Promise<void>;
  onStage?: (challenge: StagedMeetChallenge) => void;
}) {
  const read = useCallback(() => listCompetitionExercises(groupId), [groupId]);
  const exercises = useGroupResource({ userId, cacheKey: groupCacheKeys.groupExercises(groupId), fetcher: read, evictGroupIdOnNotFound: groupId });
  const [challengeId] = useState(() => challenge?.challenge_id ?? createCoWId());
  const [exerciseId, setExerciseId] = useState(challenge?.group_exercise_id ?? '');
  const [metric, setMetric] = useState<MeetMetric>(challenge?.metric ?? 'e1rm');
  const [version, setVersion] = useState(challenge?.version ?? null);
  const [blocked, setBlocked] = useState(false); const [message, setMessage] = useState<string | null>(null);
  const action = useGroupAction(() => saveMeetChallenge({ groupId, meetId: meetId!, challengeId, exerciseId, metric, version }));
  const chosen = exercises.data?.exercises.find(e => e.group_exercise_id === exerciseId);
  const submit = async () => {
    if (action.pending || blocked) return;
    if (onStage && chosen) { onStage({ challengeId, exerciseId, exerciseName: chosen.name, metric }); onDismiss(); return; }
    const result = await action.run();
    if (result.ok) { await onChanged(); onDismiss(); return; }
    setMessage(meetWriteMessage(result.error.code, action.offline));
    if (!action.offline && ['CONFLICT', 'NETWORK', 'INTERNAL'].includes(result.error.code)) setBlocked(true);
  };
  const check = async () => {
    // Re-read with the server, retaining fields and the original create identity.
    const { getMeet } = await import('@/src/groups/api');
    try {
      const latest = await getMeet(groupId, meetId!);
      const current = latest.challenges.find(c => c.challenge_id === challengeId);
      if (current?.group_exercise_id === exerciseId && current.metric === metric) { await onChanged(); onDismiss(); return; }
      if (challenge && !current) { setMessage('This challenge was removed.'); return; }
      setVersion(current?.version ?? null); setBlocked(false); setMessage('Review your selections before saving again.');
      await onChanged();
    } catch { setMessage("Couldn't check status. Try again when connected."); }
  };
  return <Sheet visible onDismiss={() => { if (!action.pending) onDismiss(); }} dismissLabel="Dismiss challenge" testID="meet-challenge-editor" title={challenge ? 'Edit challenge' : 'Add challenge'}>
    <ScrollView keyboardShouldPersistTaps="handled" style={{ flexShrink: 1 }} contentContainerStyle={{ padding: uiSpace.md, gap: uiSpace.md }}>
      {!exercises.data ? <GroupMissingDataState error={pickInlineError(exercises.error)} offline={exercises.offline} onRetry={() => void exercises.refresh()} testIDPrefix="meet-challenge-exercises" /> : <>
        <FormSection title="Exercise">{exercises.data.exercises.filter(e => e.archived_at_ms === null).map(e =>
          <ChoiceRow key={e.group_exercise_id} testID={`meet-challenge-exercise-${e.group_exercise_id}`} label={`${e.name}${e.group_exercise_id === exerciseId ? ' · Selected' : ''}`} disabled={action.pending || blocked}
            onPress={() => { setExerciseId(e.group_exercise_id); setMetric(e.rules.default_metric === 'seconds' ? 'seconds' : 'e1rm'); }} />)}</FormSection>
        <FormSection title="Metric">{meetMetrics(chosen?.rules.default_metric === 'seconds').map(m =>
          <ChoiceRow key={m} label={`${MEET_METRICS[m]}${metric === m ? ' · Selected' : ''}`} disabled={action.pending || blocked} onPress={() => setMetric(m)} />)}</FormSection>
      </>}
      {message ? <GroupWriteNotice testID="meet-write-notice" tone="error" message={message} /> : null}
      {blocked ? <ActionButton label="Check status" variant="outline" disabled={action.offline} onPress={() => void check()} /> : null}
      <ActionButton variant="primary" testID="meet-challenge-save" label="Save challenge" disabled={action.pending || blocked || !chosen || chosen.archived_at_ms !== null} onPress={() => void submit()} />
    </ScrollView>
  </Sheet>;
}
