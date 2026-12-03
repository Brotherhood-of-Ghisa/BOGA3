import { Redirect, useLocalSearchParams } from 'expo-router';

export default function LegacyExerciseLibraryRoute() {
  const { groupId } = useLocalSearchParams<{ groupId?: string | string[] }>();
  return <Redirect href={{ pathname: '/groups', params: {
    groupId: Array.isArray(groupId) ? groupId[0] : groupId,
    section: 'exercises', library: 'shared',
  } }} />;
}
