import { useMemo, type ComponentProps, type ReactNode } from 'react';
import { Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ExerciseSetsCard } from '@/components/session-detail/exercise-sets-card';
import { SessionFactsCard } from '@/components/session-detail/session-facts-card';
import { ActionButton, Icon, ListRow, Notice, Screen, ScreenScroll, makeStyles, uiBorder, uiSpace, useUiText, useUiTextTone } from '@/components/ui';
import { buildCompetitionSession } from '@/src/groups/competition-session-view-model';
import type { CompetitionSessionWire } from '@/src/groups/competition-wire';
import { formatSetCount } from '@/src/groups/stream-view-model';
import { useWorkoutWatch } from '@/src/groups/use-workout-watch';
import { workoutWatchRecordLines } from '@/src/groups/workout-watch-records';
import { WORKOUT_CHEERS } from '@/src/groups/workout-watch-wire';
import { formatElapsed } from '@/src/session-recorder/session-view-model';

type ActiveFriendWorkoutProps = {
  groupId: string;
  session: CompetitionSessionWire;
  online: boolean;
  reloadSummary: () => Promise<void>;
  refreshControl: ComponentProps<typeof ScreenScroll>['refreshControl'];
  children: ReactNode;
};

function ActiveWorkoutSummary({ session, onJoin, disabled }: {
  session: CompetitionSessionWire; onJoin: () => void; disabled: boolean;
}) {
  const styles = useStyles();
  return (
    <>
      <SessionFactsCard
        header={<ListRow density="list" divider={false} label="Training now"
          leading={<Icon name="set-current" colorRole="accent" size="xs" />} />}
        facts={[
          { label: 'Gym', value: session.gym_name?.trim() || 'No gym', kind: 'text' },
          { label: 'Elapsed', value: formatElapsed(new Date(session.started_at_ms), new Date()) },
        ]}
        testID="group-watch-summary"
      />
      <View style={styles.join}>
        <ActionButton variant="primary" size="compact" label="Watch workout" disabled={disabled}
          onPress={onJoin} testID="group-watch-join" />
      </View>
    </>
  );
}

export function ActiveFriendWorkout({ groupId, session, online, reloadSummary, refreshControl, children }: ActiveFriendWorkoutProps) {
  const styles = useStyles();
  const insets = useSafeAreaInsets();
  const text = useUiText();
  const tone = useUiTextTone();
  const { member, session_id: sessionId } = session;
  const scope = useMemo(() => ({ groupId, memberId: member.user_id, sessionId }), [groupId, member.user_id, sessionId]);
  const { watch, joining, sending, error, join, leave, cheer } = useWorkoutWatch(scope, online, reloadSummary);
  const cards = useMemo(() => watch ? buildCompetitionSession(watch.session).cards : [], [watch]);

  if (!watch) return (
    <ScreenScroll refreshControl={refreshControl} testID="group-session-screen">
      {children}
      <ActiveWorkoutSummary session={session} onJoin={() => void join()} disabled={!online || joining} />
      {error ? <Notice tone="danger" live message={error} testID="group-watch-error" /> : null}
    </ScreenScroll>
  );

  return (
    <Screen testID="group-session-screen">
      <ScreenScroll refreshControl={refreshControl}>
        {children}
        <ListRow density="list" divider={false} testID="group-watch-live"
          leading={<Icon name="set-current" colorRole="pageInk" size="xs" />}
          meta={<ActionButton variant="text" size="compact" label="Leave" onPress={leave} testID="group-watch-leave" />}>
          <Text allowFontScaling={false} style={[text.option, tone.page]}>Watching live</Text>
        </ListRow>
        {cards.length === 0 ? <Notice message="No performed sets yet." /> : null}
        {cards.map(card => (
          <ExerciseSetsCard key={card.id} name={card.name} count={formatSetCount(card.rows.length)} rows={card.rows}
            hideDerivedMetrics={card.hideDerivedMetrics} percentageMetrics={card.percentageMetrics}
            record={workoutWatchRecordLines(watch.records, new Set(card.rows.map(row => row.id)))}
            testID={`group-watch-exercise-${card.id}`} />
        ))}
      </ScreenScroll>
      <View style={[styles.cheers, { paddingBottom: Math.max(insets.bottom, uiSpace.md) }]} testID="group-watch-cheers">
        {error ? <Notice tone="danger" live message={error} testID="group-watch-error" /> : null}
        <Text allowFontScaling={false} style={[text.label, tone.pageMuted]}>Send a cheer</Text>
        <View style={styles.choices}>
          {WORKOUT_CHEERS.map(({ id, emoji, label }) => (
            <ActionButton key={id} label={emoji} accessibilityLabel={`Send ${label.toLowerCase()} cheer`}
              variant="outline" disabled={sending} onPress={() => void cheer(emoji)} testID={`group-watch-cheer-${id}`} />
          ))}
        </View>
      </View>
    </Screen>
  );
}

const useStyles = makeStyles(roles => ({
  join: { alignItems: 'flex-start', paddingVertical: uiSpace.sm },
  cheers: {
    gap: uiSpace.xs, paddingTop: uiSpace.sm, paddingHorizontal: uiSpace.lg,
    borderTopWidth: uiBorder.width, borderTopColor: roles.ruleSoft,
  },
  choices: { flexDirection: 'row', flexWrap: 'wrap', gap: uiSpace.sm },
}));
