import { View } from 'react-native';

import { MeetSummaryCard } from '@/components/groups/meet-summary-card';
import { pickTodayMeet } from '@/src/groups/meet-today';
import { useMeetClock, useMeets } from '@/src/groups/use-meets';

/** A nearby meet's details and clock-driven status, with one action to open the meet. */
export function TodayMeetCard({ groupId, userId }: { groupId: string; userId: string }) {
  const meets = useMeets(groupId, userId);
  const now = useMeetClock();
  const meet = meets.data && !meets.lostAccess ? pickTodayMeet(meets.data, now) : null;
  if (!meet) return null;

  return <View testID="today-meet-card"><MeetSummaryCard meet={meet} now={now} /></View>;
}
