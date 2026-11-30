import { useCallback, useState } from 'react';
import { Alert, ScrollView, Text, View } from 'react-native';
import { ActionButton, ChoiceRow, FigureText, FormField, FormSection, ListRow, SearchField, SegmentedControl, Sheet, makeStyles, uiSpace, useUiText, useUiTextTone } from '@/components/ui';
import { CheckRow } from '@/components/ui/form-rows';
import { listCompetitionExercises, openMeetBallot, setMeetSelection, submitMeetBallot } from '@/src/groups/api';
import { groupCacheKeys } from '@/src/groups/cache';
import { meetVotingCutoffFields } from '@/src/groups/meet-draft';
import { meetDate, meetWriteMessage } from '@/src/groups/meet-presentation';
import { exceedsMeetVoteLimit, meetSelectionDraftFrom, meetSelectionSettings, meetVoteLimitError, toggleMeetCandidate, type MeetCutoffFields, type MeetSelectionDraft } from '@/src/groups/meet-selection-draft';
import type { MeetBallotWire, MeetDetailWire } from '@/src/groups/meet-wire';
import { useGroupResource } from '@/src/groups/use-group-resource';
import { useGroupAction } from '@/src/groups/use-group-action';
import { useDateFormat } from '@/src/preferences/hooks';
import { GroupWriteNotice } from './write-notice';

const SELECTION_OPTIONS = [{ label: 'Static List', value: 'fixed' }, { label: 'Voting', value: 'voting' }] as const;

export function MeetSelectionMode({ mode, onChange, disabled }: {
  mode: MeetSelectionDraft['mode']; onChange: (mode: MeetSelectionDraft['mode']) => void; disabled: boolean;
}) {
  return <SegmentedControl options={SELECTION_OPTIONS} value={mode} onChange={onChange} disabled={disabled}
    accessibilityLabel="Exercise selection" testIDPrefix="meet-selection" />;
}

export function MeetVoteLimitField({ value, onChangeText, disabled }: {
  value: string; onChangeText: (value: string) => void; disabled: boolean;
}) {
  return <FormField accessibilityLabel="Votes per member" label="Votes per member" face="figure" keyboardType="number-pad"
    editable={!disabled} value={value} onChangeText={onChangeText} placeholder="All" testID="meet-ballot-vote-limit" />;
}

export function MeetSelectionEditor({ draft, onChange, exercises, disabled, voteLimitLocked = false, defaultCutoff, zone }: {
  draft: MeetSelectionDraft; onChange: (draft: MeetSelectionDraft) => void; disabled: boolean; voteLimitLocked?: boolean; defaultCutoff: MeetCutoffFields; zone: string;
  exercises: readonly { group_exercise_id: string; name: string; archived_at_ms: number | null }[] | undefined;
}) {
  const [picking, setPicking] = useState(false);
  const styles = useStyles();
  const text = useUiText();
  return <FormSection title="Voting settings" testID="meet-voting-settings"
    titleAccessory={<Text allowFontScaling={false} style={[text.meta, styles.accessory]}>{`Group time · ${zone}`}</Text>}>
    <View style={styles.fields}>
        <ChoiceRow label="Candidates" value={String(draft.candidateIds.length)} disabled={disabled || !exercises} onPress={() => setPicking(true)}
          testID="meet-ballot-candidates" />
        <FormField accessibilityLabel="Number of winners" label="Number of winners" face="figure" keyboardType="number-pad" editable={!disabled}
          value={draft.winners} onChangeText={winners => onChange({ ...draft, winners })} testID="meet-ballot-winner-count" />
        <MeetVoteLimitField value={draft.votesPerMember} onChangeText={votesPerMember => onChange({ ...draft, votesPerMember })}
          disabled={disabled || voteLimitLocked} />
        <View style={styles.line}>
          <FormField accessibilityLabel="Vote end date" label="Vote end date" face="figure" containerStyle={styles.grow} editable={!disabled}
            value={draft.date} onChangeText={date => onChange({ ...draft, date, exactCutoff: undefined })} placeholder={defaultCutoff.date} testID="meet-ballot-cutoff-date" />
          <FormField accessibilityLabel="Vote end time" label="Vote end time" face="figure" containerStyle={styles.grow} editable={!disabled}
            value={draft.time} onChangeText={time => onChange({ ...draft, time, exactCutoff: undefined })} placeholder={defaultCutoff.time} testID="meet-ballot-cutoff-time" />
        </View>
    </View>
    {picking ? <MeetCandidatePicker exercises={exercises ?? []} ids={draft.candidateIds}
      onToggle={id => onChange({ ...draft, candidateIds: toggleMeetCandidate(draft.candidateIds, id) })} onDismiss={() => setPicking(false)} /> : null}
  </FormSection>;
}

function MeetCandidatePicker({ exercises, ids, onToggle, onDismiss }: {
  exercises: NonNullable<Parameters<typeof MeetSelectionEditor>[0]['exercises']>;
  ids: string[]; onToggle: (id: string) => void; onDismiss: () => void;
}) {
  const [query, setQuery] = useState('');
  const styles = useStyles();
  const shown = exercises.filter(e => (e.archived_at_ms === null || ids.includes(e.group_exercise_id)) &&
    e.name.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));
  return <Sheet visible title="Candidates" onDismiss={onDismiss} dismissLabel="Dismiss candidates" testID="meet-ballot-candidate-picker">
    <View style={styles.fields}>
      <SearchField accessibilityLabel="Find candidates" placeholder="Search exercises" value={query} onChangeText={setQuery} />
      <ScrollView keyboardShouldPersistTaps="handled" style={styles.picker}>
        {shown.map((e, i) => <CheckRow key={e.group_exercise_id} checked={ids.includes(e.group_exercise_id)}
          label={e.name} note={e.archived_at_ms === null ? undefined : 'Archived'} divider={i > 0}
          onPress={() => onToggle(e.group_exercise_id)} testID={`meet-ballot-candidate-${e.group_exercise_id}`} />)}
      </ScrollView>
      <ActionButton label="Done" variant="primary" onPress={onDismiss} />
    </View>
  </Sheet>;
}

export function MeetVoting({ data, ballot, now, onChanged, userId }: {
  data: MeetDetailWire; ballot: MeetBallotWire; now: number; userId: string; onChanged: () => Promise<void>;
}) {
  if (data.meet.cancelled_at_ms !== null) return <BallotReceipt ballot={ballot} submitted={ballot.ranking} />;
  if (ballot.opened_at_ms === null && data.viewer.role !== 'member' && data.meet.time_zone) {
    return <MeetVoteSetup data={data} userId={userId} zone={data.meet.time_zone} now={now} onChanged={onChanged} />;
  }
  return <MeetBallotView data={data} ballot={ballot} now={now} onChanged={onChanged} />;
}

function MeetVoteSetup({ data, userId, zone, now, onChanged }: {
  data: MeetDetailWire; userId: string; zone: string; now: number; onChanged: () => Promise<void>;
}) {
  const format = useDateFormat();
  const { group_id, meet_id, starts_at_ms } = data.meet;
  const [draft, setDraft] = useState(() => meetSelectionDraftFrom(data.selection, zone, format));
  const [version, setVersion] = useState(data.selection!.version);
  const [message, setMessage] = useState<string | null>(null);
  const read = useCallback(() => listCompetitionExercises(group_id), [group_id]);
  const exercises = useGroupResource({ userId, cacheKey: groupCacheKeys.groupExercises(group_id), fetcher: read, evictGroupIdOnNotFound: group_id });
  const defaultCutoff = meetVotingCutoffFields(starts_at_ms, zone, format);
  const settings = meetSelectionSettings(draft, zone, format, defaultCutoff);
  const action = useGroupAction(async (launch: boolean) => {
    const saved = await setMeetSelection(group_id, meet_id, version, settings!);
    setVersion(saved.version);
    if (launch) await openMeetBallot(group_id, meet_id, saved.version);
  });
  const save = async (launch: boolean) => {
    if (!settings || action.pending) return;
    if (launch && !data.roster.some(member => member.joined && member.current_member)) {
      setMessage('At least one athlete must join the meet before voting opens.');
      return;
    }
    if (launch && (settings.cutoffAtMs ?? starts_at_ms) <= now) {
      setMessage('Set a future voting cutoff before opening.');
      return;
    }
    if (launch && settings.winnerCount > settings.candidateIds.length) {
      setMessage('Select at least as many candidates as winners.');
      return;
    }
    if (exceedsMeetVoteLimit(settings)) {
      setMessage(meetVoteLimitError);
      return;
    }
    const result = await action.run(launch);
    setMessage(result.ok ? null : meetWriteMessage(result.error.code, action.offline));
    await onChanged();
  };
  const reload = () => {
    setDraft(meetSelectionDraftFrom(data.selection, zone, format));
    setVersion(data.selection!.version);
    setMessage(null);
  };
  const styles = useStyles();
  return <View style={styles.content} testID="meet-vote-setup">
    <MeetSelectionEditor draft={draft} onChange={setDraft} exercises={exercises.data?.exercises}
      disabled={action.pending || action.offline} defaultCutoff={defaultCutoff} zone={zone} />
    {message ? <GroupWriteNotice message={message} tone="error" testID="meet-vote-error" /> : null}
    {data.selection!.version !== version && action.error?.code === 'CONFLICT' ?
      <ActionButton label="Reload voting settings" variant="outline" onPress={reload} /> : null}
    <ActionButton label="Open vote" variant="primary" testID="meet-open-vote"
      disabled={!settings || action.pending || action.offline} onPress={() => void save(true)} />
    <ActionButton label="Save settings" variant="outline" testID="meet-save-vote-settings"
      disabled={!settings || action.pending || action.offline} onPress={() => void save(false)} />
  </View>;
}

function MeetBallotView({ data, ballot, now, onChanged }: {
  data: MeetDetailWire; ballot: MeetBallotWire; now: number; onChanged: () => Promise<void>;
}) {
  const format = useDateFormat();
  const text = useUiText();
  const styles = useStyles();
  const isDraft = ballot.opened_at_ms === null;
  const closed = ballot.closed_at_ms !== null;
  const expired = now >= ballot.cutoff_at_ms;
  const [ranking, setRanking] = useState<string[]>([]);
  const [receipt, setReceipt] = useState<string[] | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const { group_id, meet_id } = data.meet;
  const vote = useGroupAction((choices: string[]) => submitMeetBallot(group_id, meet_id, ballot.round_id, choices));
  const submit = async (choices: string[]) => {
    const result = await vote.run(choices);
    if (result.ok) setReceipt(choices);
    setMessage(result.ok ? null : meetWriteMessage(result.error.code, vote.offline));
    await onChanged();
  };
  const submitted = ballot.ranking ?? receipt;
  const canVote = !isDraft && !closed && !expired && ballot.eligible && submitted === null;
  const timeLabel = closed ? 'Closed' : 'Cutoff';
  const ballotTime = ballot.closed_at_ms ?? ballot.cutoff_at_ms;
  const winnerNames = ballot.winner_ids.flatMap(id => ballot.candidates.filter(c => c.exercise_id === id).map(c => c.name));
  return <View style={styles.content} testID="meet-voting">
    <Text allowFontScaling={false} style={text.label}>{ballotStatus(ballot, expired)}</Text>
    <Text allowFontScaling={false} style={text.body}>{`Top ${ballot.winner_count} · ${timeLabel} ${meetDate(ballotTime, format)}`}</Text>
    {message ? <GroupWriteNotice message={message} tone="error" testID="meet-vote-error" /> : null}
    {!isDraft && !closed && !expired && !ballot.eligible ?
      <Text allowFontScaling={false} style={text.body}>Voting is limited to athletes confirmed at launch.</Text> : null}
    {closed && winnerNames.length ? <FormSection title="Selected exercises">{winnerNames.map(name =>
      <Text key={name} allowFontScaling={false} style={[text.body, styles.row]}>{name}</Text>)}</FormSection> : null}
    {canVote ? <RankedBallot ballot={ballot} ranking={ranking} onChange={setRanking} disabled={vote.pending || vote.offline}
      onSubmit={(choices, available) => {
        const message = choices.length < available
          ? `Only ${choices.length} of ${available} votes will be cast. Your response is final.`
          : 'Your response is final.';
        Alert.alert('Submit your vote?', message,
          [{ text: 'Keep editing', style: 'cancel' }, { text: 'Submit vote', onPress: () => void submit(choices) }]);
      }} /> : <BallotReceipt ballot={ballot} submitted={submitted} />}
  </View>;
}

function ballotStatus(ballot: MeetBallotWire, expired: boolean) {
  if (ballot.opened_at_ms === null) return 'Voting hasn’t opened';
  if (ballot.no_votes) return 'No votes cast';
  if (ballot.closed_at_ms !== null || expired) return 'Voting closed';
  return 'Voting open';
}

function BallotReceipt({ ballot, submitted }: { ballot: MeetBallotWire; submitted: string[] | null }) {
  const text = useUiText();
  const styles = useStyles();
  const rows = submitted === null ? ballot.candidates : submitted.flatMap(id => ballot.candidates.filter(c => c.exercise_id === id));
  if (submitted?.length === 0) return <Text allowFontScaling={false} style={text.body}>Ballot submitted with 0 votes.</Text>;
  return <FormSection title={submitted ? 'Your vote' : 'Candidates'}>
    {rows.map((c, i) => <Text key={c.exercise_id} allowFontScaling={false} style={[text.body, styles.row]}>
      {submitted ? `${i + 1}. ${c.name}` : c.name}
    </Text>)}
  </FormSection>;
}

function RankedBallot({ ballot, ranking, onChange, onSubmit, disabled }: {
  ballot: MeetBallotWire; ranking: string[]; onChange: (ranked: string[]) => void; onSubmit: (ranked: string[], available: number) => void; disabled: boolean;
}) {
  const text = useUiText();
  const tones = useUiTextTone();
  const styles = useStyles();
  const candidates = ballot.candidates.filter(c => !c.archived);
  const available = Math.min(candidates.length, ballot.votes_per_member ?? candidates.length);
  const active = ranking.filter(id => candidates.some(c => c.exercise_id === id)).slice(0, available);
  return <>
    <FormSection title="Select your chosen exercises" titleAccessory={ballot.votes_per_member != null ?
      <Text allowFontScaling={false} accessibilityLabel={`${active.length} of ${available} votes selected`}
        style={[text.meta, tones.pageMuted, styles.accessory]}><FigureText>{`${active.length}/${available} votes`}</FigureText></Text> : undefined}>
      {candidates.map((c, i) => {
        const rank = active.indexOf(c.exercise_id) + 1;
        const checked = rank > 0;
        const blocked = disabled || (!checked && active.length >= available);
        return <ListRow key={c.exercise_id} label={c.name} checked={checked} divider={i > 0} density="list"
          accessibilityRole="checkbox" accessibilityLabel={checked ? `${c.name}, rank ${rank}` : c.name}
          trailing={checked ? <Text allowFontScaling={false} style={[text.figure, disabled ? tones.muted : tones.accent]}>{rank}</Text> : null}
          disabled={blocked} onPress={() => onChange(toggleMeetCandidate(active, c.exercise_id))} testID={`meet-rank-${c.exercise_id}`} />;
      })}
    </FormSection>
    <ActionButton label="Submit vote" variant="primary" testID="meet-submit-vote" disabled={disabled} onPress={() => onSubmit(active, available)} />
  </>;
}

const useStyles = makeStyles(() => ({
  content: { gap: uiSpace.md },
  accessory: { marginLeft: 'auto' },
  fields: { padding: uiSpace.md, gap: uiSpace.sm },
  row: { padding: uiSpace.md },
  line: { flexDirection: 'row', alignItems: 'center', gap: uiSpace.sm },
  grow: { flex: 1 },
  picker: { maxHeight: 300 },
}));
