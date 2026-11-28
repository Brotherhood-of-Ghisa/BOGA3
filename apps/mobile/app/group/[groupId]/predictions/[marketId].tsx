import { Stack, useLocalSearchParams } from 'expo-router';
import { GroupStateView } from '@/components/groups/group-state-view';
import { PredictionThreadPage } from '@/components/groups/prediction-thread-page';
import { GroupsSignInRequired } from '@/components/groups/sign-in-required';
import { useAuth } from '@/src/auth';

export default function PredictionMarketRoute() {
  const { isConfigured, user } = useAuth();
  const { groupId, marketId } = useLocalSearchParams<{ groupId: string; marketId: string }>();
  if (!isConfigured || !user) return <GroupsSignInRequired isConfigured={isConfigured} />;
  if (!groupId || !marketId) return <GroupStateView testID="prediction-thread-unavailable" title="Predictions aren't available" />;
  return <><Stack.Screen options={{ title: 'Prediction' }} /><PredictionThreadPage key={`${user.id}:${groupId}:${marketId}`} groupId={groupId} marketId={marketId} userId={user.id} /></>;
}
