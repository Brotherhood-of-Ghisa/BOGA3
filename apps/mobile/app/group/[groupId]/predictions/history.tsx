import { Stack, useLocalSearchParams } from 'expo-router';
import { GroupStateView } from '@/components/groups/group-state-view';
import { PredictionHistoryPage } from '@/components/groups/prediction-history-page';
import { GroupsSignInRequired } from '@/components/groups/sign-in-required';
import { useAuth } from '@/src/auth';

export default function PredictionHistoryRoute() {
  const { isConfigured, user } = useAuth();
  const { groupId } = useLocalSearchParams<{ groupId: string }>();
  if (!isConfigured || !user) return <GroupsSignInRequired isConfigured={isConfigured} />;
  if (!groupId) return <GroupStateView testID="prediction-history-unavailable" title="Predictions aren't available" />;
  return <><Stack.Screen options={{ title: 'Past weeks' }} /><PredictionHistoryPage key={`${user.id}:${groupId}`} groupId={groupId} userId={user.id} /></>;
}
