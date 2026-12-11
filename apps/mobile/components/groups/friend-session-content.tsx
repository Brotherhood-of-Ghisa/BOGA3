import { useDateFormat } from '@/src/preferences/hooks';
import { useMemo } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { ExerciseSetsCard, SessionFactsCard } from '@/components/session-detail';
import { Icon } from '@/components/ui/icon';
import { useUiText, useUiTextTone } from '@/components/ui/text-roles';
import { uiSpace } from '@/components/ui/tokens';
import type { GroupRole } from '@/src/groups';
import {
  buildSessionRecordBands,
  buildSessionRecordRows,
  sessionSetPlaces,
  shownSessionRecords,
} from '@/src/groups/competition-session-records-view-model';
import { buildCompetitionSession } from '@/src/groups/competition-session-view-model';
import type { CompetitionSessionRecordWire, CompetitionSessionWire } from '@/src/groups/competition-wire';
import { formatGroupDateTime } from '@/src/groups';
import { formatGroupSessionDuration } from '@/src/groups/competition-session-records-view-model';

import { IncognitoExerciseCard } from './incognito-exercise-card';
import { GroupSessionRecordsCard } from './group-session-records-card';

const STATUS_LABELS = { active: 'In progress', draft: 'Draft' } as const;

const formatSetCount = (count: number): string => `${count} ${count === 1 ? 'set' : 'sets'}`;

/**
 * The group session body, in the design language and on the cards View
 * Session uses (`components/session-detail/`): an `In progress` mark while it
 * runs, View Session's facts card (Start, Duration — elapsed while it runs —
 * Gym, Ex, Sets, Volume),
 * the Group records card, then one card per exercise with its performed sets
 * as `type · weight × reps · 1RM · VOL` and a `#1 in group` band on the set
 * that took a group record. Normalized sets use single-line percentage rows
 * (group-competition-contract.md §2). Who and when
 * are the screen title's. Read-only for
 * the session — no edit, delete or append; certification is the records
 * card's. Select performed rows from the permitted set data. Incognito
 * cards arrive as closed placeholders with no set data.
 */
export type FriendSessionRecordsProps = {
  records: readonly CompetitionSessionRecordWire[];
  groupId: string;
  userId: string;
  myRole: GroupRole | null;
  online: boolean | null;
  onRecordsChanged: () => Promise<void>;
};

export function FriendSessionContent({ session, records, groupId, userId, myRole, online, onRecordsChanged }:
  { session: CompetitionSessionWire } & FriendSessionRecordsProps) {
  const text = useUiText();
  const tone = useUiTextTone();
  const dateFormat = useDateFormat();
  const model = useMemo(() => buildCompetitionSession(session),[session]);
  const { rows, bands } = useMemo(() => {
    const shown = shownSessionRecords(session, records);
    const places = sessionSetPlaces(model.cards);
    return { rows: buildSessionRecordRows({ records: shown, places, groupId, userId }), bands: buildSessionRecordBands(shown, places) };
  }, [session, records, model.cards, groupId, userId]);

  return (
    <>
      {session.status === 'completed' ? null : (
        // A ring marks "current" in the design language (§5).
        <View style={styles.status} testID="group-session-status-row">
          {session.status === 'active' ? <Icon colorRole="accent" name="set-current" size="xs" /> : null}
          <Text allowFontScaling={false} style={[text.bodyStrong, tone.muted]} testID="group-session-status">{STATUS_LABELS[session.status]}</Text>
        </View>
      )}
      <SessionFactsCard
        facts={model.blocks.length && !model.cards.length ? [
          { label: 'Gym', value: session.gym_name?.trim() || 'No gym', kind: 'text', testID: 'group-session-gym' },
        ] : [
          { label: 'Gym', value: session.gym_name?.trim() || 'No gym', kind: 'text', testID: 'group-session-gym' },
          { label: 'Ex', spokenLabel: 'Exercises', value: String(model.exerciseCount), testID: 'group-session-exercises' },
          { label: 'Sets', value: String(model.setCount), testID: 'group-session-sets' },
          { label: 'Volume', value: model.volume, align: 'end', testID: 'group-session-volume' },
        ]}
        testID="group-session-summary"
        times={{
          start: formatGroupDateTime(session.started_at_ms, dateFormat),
          duration: formatGroupSessionDuration(session),
          testID: 'group-session-times',
        }}
      />
      <GroupSessionRecordsCard groupId={groupId} myRole={myRole} onChanged={onRecordsChanged} online={online} rows={rows} userId={userId} />
      {model.blocks.length === 0 ? (
        <Text allowFontScaling={false} style={[text.body, tone.muted]} testID="group-session-no-sets">
          No performed sets yet.
        </Text>
      ) : (
        model.blocks.map((card, index) => 'visibility' in card ? (
          <IncognitoExerciseCard block={card} key={`incognito-${index}`} />
        ) : (
          <ExerciseSetsCard
            accessibilityLabel={[card.name, formatSetCount(card.rows.length), ...(bands.get(card.id) ?? []).map(line => line.spoken)].join(', ')}
            count={formatSetCount(card.rows.length)}
            key={card.id}
            name={card.name}
            record={bands.get(card.id) ?? []}
            rowTestID={(row) => `group-session-set-row-${row.id}`}
            rows={card.rows}
            hideDerivedMetrics={card.hideDerivedMetrics}
            percentageMetrics={card.percentageMetrics}
            testID={`group-session-exercise-${card.id}`}
          />
        ))
      )}
    </>
  );
}

const styles = StyleSheet.create({
  status: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: uiSpace.xs,
  },
});
