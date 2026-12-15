import { useState } from 'react';
import { ScrollView } from 'react-native';

import { Card, Icon, ListRow, Notice, Sheet } from '@/components/ui';
import { useGroupLinkingUserId } from '@/src/groups/use-group-exercise-linking';
import { useNetworkOnline } from '@/src/groups/use-network-online';
import { useWorkoutAudience, useWorkoutShareEligibility } from '@/src/groups/use-workout-watch';
import type { WorkoutAudienceCheer } from '@/src/groups/workout-watch-wire';

function cheerMessage(cheer: WorkoutAudienceCheer) {
  const group = cheer.group_name?.trim();
  const sender = group ? `${cheer.name} (${group})` : cheer.name;
  return `${sender} sent ${cheer.emoji}`;
}

export function WorkoutWatchAudience({ sessionId, startedAtMs }: { sessionId: string; startedAtMs: number }) {
  const userId = useGroupLinkingUserId();
  const online = useNetworkOnline(Boolean(userId));
  if (!userId || online === false) return null;
  return <AudienceContent key={JSON.stringify([userId, sessionId])} sessionId={sessionId} userId={userId} startedAtMs={startedAtMs} />;
}

function AudienceContent({ sessionId, userId, startedAtMs }: { sessionId: string; userId: string; startedAtMs: number }) {
  const shared = useWorkoutShareEligibility(userId, sessionId, startedAtMs);
  const audience = useWorkoutAudience(sessionId, shared);
  const [open, setOpen] = useState(false);
  if (!audience) return null;

  const { viewers, cheers } = audience;
  if (!open && viewers.length === 0 && cheers.length === 0) return null;
  const count = viewers.length;
  return (
    <>
      {count > 0 ? (
        <Card>
          <ListRow density="compact" divider={false} label={`👀 ${count} watching`}
            accessibilityLabel={`${count} watching`} onPress={() => setOpen(true)}
            trailing={<Icon name="chevron-right" size="xs" colorRole="inkMuted" />} testID="workout-watch-audience" />
        </Card>
      ) : null}
      {cheers.length ? <Notice live message={cheers.map(cheerMessage).join(' · ')}
        testID="workout-watch-received-cheer" /> : null}
      <Sheet visible={open} title="Watching" dismissLabel="Dismiss watchers"
        onDismiss={() => setOpen(false)} testID="workout-watch-audience-sheet">
        <ScrollView>
          {count === 0 ? <Notice message="Nobody is watching now." /> : viewers.map((viewer, index) => (
            <ListRow key={viewer.id} label={viewer.name} divider={index > 0} />
          ))}
        </ScrollView>
      </Sheet>
    </>
  );
}
