import { useDateFormat } from '../preferences/hooks';
import { useCallback, useEffect, useRef, useState } from 'react';
import { GroupApiError, createMeet, getGroup, getMeet, isMeetNotFound, listCompetitionExercises, saveMeetChallenge, setMeetSelection, updateMeet } from './api';
import { groupCacheKeys } from './cache';
import { createCoWId } from './cow-draft';
import { emptyMeetDraft, meetDraftFields, meetDraftFrom, meetVotingCutoffFields, sameMeetFields, updateMeetDraft, type MeetDraft, type MeetDraftKey, type StagedMeetChallenge } from './meet-draft';
import { exceedsMeetVoteLimit, meetSelectionDraftFrom, meetSelectionMatches, meetSelectionSettings, meetVoteLimitError, type MeetSelectionDraft } from './meet-selection-draft';
import { meetPermissions, meetWriteMessage } from './meet-presentation';
import { checkMeetAddress, type MeetLocation } from './meet-location';
import { useGroupAction } from './use-group-action';
import { useGroupResource } from './use-group-resource';
import { useCoWCalendar } from './use-cow-calendar';
import { useMeet, useMeetClock } from './use-meets';

/** Draft intent is never replaced by a background refresh. Conflict rebasing is explicit. */
export function useMeetEditor(groupId: string, meetId: string | null, userId: string) {
  const preferredFormat = useDateFormat(); const [dateFormat] = useState(preferredFormat);
  const read = useCallback(() => getGroup(groupId), [groupId]);
  const group = useGroupResource({ userId, cacheKey: groupCacheKeys.group(groupId), fetcher: read, evictGroupIdOnNotFound: groupId });
  const readExercises = useCallback(() => listCompetitionExercises(groupId), [groupId]);
  const exercises = useGroupResource({ userId, cacheKey: groupCacheKeys.groupExercises(groupId), fetcher: readExercises, evictGroupIdOnNotFound: groupId });
  const calendar = useCoWCalendar(groupId, userId);
  const [createdId, setCreatedId] = useState<string | null>(null);
  const effectiveId = meetId ?? createdId;
  const [staged, setStaged] = useState<StagedMeetChallenge[]>([]);
  const definition = useMeet(groupId, effectiveId, userId); const meet = definition.data?.meet;
  const zone = meet?.time_zone ?? calendar.firstPage?.time_zone ?? null;
  const [requestId] = useState(createCoWId);
  const [draft, setDraft] = useState<MeetDraft | null>(null);
  const [version, setVersion] = useState<number | null>(null);
  if (!draft && zone && (!meetId || meet)) { setDraft(meet ? meetDraftFrom(meet, zone, dateFormat) : emptyMeetDraft(zone, dateFormat)); setVersion(meet?.version ?? null); }
  const [selectionDraft, setSelectionDraft] = useState<MeetSelectionDraft | null>(null);
  const [selectionVersion, setSelectionVersion] = useState(0);
  const [selectionChanged, setSelectionChanged] = useState(false);
  if (!selectionDraft && zone && (!meetId || definition.data)) {
    setSelectionDraft(meetSelectionDraftFrom(definition.data?.selection, zone, dateFormat));
    setSelectionVersion(definition.data?.selection?.version ?? 0);
  }
  const ballot = definition.data?.selection?.ballot;
  const replacesBallot = ballot?.opened_at_ms != null && selectionDraft?.mode === 'voting' &&
    (ballot.candidates.length !== selectionDraft.candidateIds.length ||
      ballot.candidates.some(candidate => !selectionDraft.candidateIds.includes(candidate.exercise_id)));
  const frozenCutoff = ballot?.closed_at_ms != null && ballot.default_cutoff && !replacesBallot;
  const defaultCutoff = frozenCutoff && zone
    ? meetVotingCutoffFields(ballot.cutoff_at_ms, zone, dateFormat)
    : { date: draft?.date ?? '', time: draft?.start ?? '' };
  const parsedSelection = selectionChanged && selectionDraft && zone ? meetSelectionSettings(selectionDraft, zone, dateFormat, defaultCutoff) : null;
  const selectionSettings = parsedSelection && ballot?.opened_at_ms != null
    ? { ...parsedSelection, votesPerMember: undefined } : parsedSelection;
  const changeSelection = (next: MeetSelectionDraft) => {
    setSelectionDraft(next);
    setSelectionChanged(true);
  };
  const [defaultEnd, setDefaultEnd] = useState(!meetId);
  const [message, setMessage] = useState<string | null>(null);
  const [blocked, setBlocked] = useState(false);
  const [checking, setChecking] = useState(false);
  const [preview, setPreview] = useState<MeetLocation | null>(null);
  const [checkingAddress, setCheckingAddress] = useState(false);
  const addressSequence = useRef(0);
  const now = useMeetClock();
  const permissions = meet ? meetPermissions(meet, group.data?.group.my_role ?? 'member', now) : null;
  const action = useGroupAction(async () => {
    const fields = meetDraftFields(draft!, zone!, dateFormat)!;
    let settings = selectionSettings;
    if (settings?.winnerCount && !definition.data?.selection?.ballot) {
      const catalogue = await listCompetitionExercises(groupId);
      const candidateIds = catalogue.exercises.filter(e => e.archived_at_ms === null).map(e => e.group_exercise_id);
      settings = { ...settings, candidateIds };
      setSelectionDraft({ ...selectionDraft!, candidateIds });
    }
    if (settings && exceedsMeetVoteLimit(settings)) throw new GroupApiError('VALIDATION', meetVoteLimitError);
    const written = effectiveId
      ? meet && (!permissions?.fields || sameMeetFields(meet, fields)) ? { meet } : await updateMeet(groupId, effectiveId, version!, fields)
      : await createMeet(groupId, requestId, fields);
    setCreatedId(written.meet.meet_id); setVersion(written.meet.version);
    if (settings) {
      const selection = await setMeetSelection(groupId, written.meet.meet_id, selectionVersion, settings);
      setSelectionVersion(selection.version);
      if (settings.winnerCount > 0) return written;
    }
    for (const challenge of staged) {
      await saveMeetChallenge({ groupId, meetId: written.meet.meet_id, ...challenge, version: null });
      setStaged(previous => previous.filter(row => row.challengeId !== challenge.challengeId));
    }
    setStaged([]);
    return written;
  });
  const refreshDefinition = definition.refresh;
  useEffect(() => { if (createdId && !action.pending) void refreshDefinition(); }, [createdId, action.pending, refreshDefinition]);
  const change = (key: MeetDraftKey, value: string) => {
    if (!draft || !zone) return;
    if (key === 'end') setDefaultEnd(false);
    if (key === 'address') { addressSequence.current++; setPreview(null); setCheckingAddress(false); }
    setDraft(updateMeetDraft(draft, key, value, zone, { defaultEnd, format: dateFormat }));
  };
  const checkAddress = async () => {
    if (!draft) return;
    const sequence = ++addressSequence.current; const address = draft.address;
    setCheckingAddress(true);
    const result = await checkMeetAddress(address, !action.offline);
    if (sequence !== addressSequence.current) return;
    setCheckingAddress(false); setPreview(result.latitude === null ? null : result);
    setDraft(previous => previous?.address === address ? { ...previous, latitude: result.latitude, longitude: result.longitude } : previous);
  };
  const save = async () => {
    if (!draft || !zone || blocked || action.pending || checking || checkingAddress) return null;
    if (!meetDraftFields(draft, zone, dateFormat)) { setMessage('Check the date, start, end and venue.'); return null; }
    if (selectionChanged && !selectionSettings) {
      setMessage('Check the candidates, number of winners and voting cutoff.');
      return null;
    }
    const result = await action.run();
    if (result.ok) return result.value.meet.meet_id;
    setMessage(result.error.message === meetVoteLimitError ? meetVoteLimitError : meetWriteMessage(result.error.code, action.offline));
    void definition.refresh();
    if (!action.offline && ['NETWORK', 'INTERNAL', 'CONFLICT'].includes(result.error.code)) setBlocked(true);
    return null;
  };
  const checkStatus = async () => {
    if (checking || action.offline) return null;
    setChecking(true);
    try {
      const current = await getMeet(groupId, effectiveId ?? requestId).catch(error => { if (isMeetNotFound(error)) return null; throw error; });
      const fields = draft && zone ? meetDraftFields(draft, zone, dateFormat) : null;
      if (current) {
        setCreatedId(current.meet.meet_id);
        setStaged(previous => previous.filter(row => !current.challenges.some(saved => saved.challenge_id === row.challengeId)));
      }
      const selectionSaved = current && (!selectionSettings || meetSelectionMatches(current.selection, selectionSettings));
      const challengesSaved = current && (selectionSettings?.winnerCount || staged.every(c => current.challenges.some(stored => stored.challenge_id === c.challengeId && stored.group_exercise_id === c.exerciseId && stored.metric === c.metric)));
      if (current && fields && (permissions?.fields === false || sameMeetFields(current.meet, fields)) && selectionSaved && challengesSaved) return current.meet.meet_id;
      setSelectionVersion(current?.selection?.version ?? 0);
      setVersion(current?.meet.version ?? null); setBlocked(false);
      setMessage('Review your input before saving again.');
      await Promise.all([definition.refresh(), group.refresh()]);
    } catch { setMessage("Couldn't check status. Try again when connected."); }
    finally { setChecking(false); }
    return null;
  };
  return { dateFormat, group, exercises, calendar, definition, meet, zone, draft, change, version, message, blocked, checking, save, checkStatus,
    selectionDraft, changeSelection, selectionChanged, replacesBallot, defaultCutoff, staged, setStaged, preview, checkAddress, checkingAddress, pending: action.pending, offline: action.offline, permissions };
}
