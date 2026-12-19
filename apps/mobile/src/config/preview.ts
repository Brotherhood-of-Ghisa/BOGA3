import Constants from 'expo-constants';

// Unlike the existing development client this standalone build shares no
// session, workout store, export path or delivery provider with other builds.
export const previewBuild = () => Constants.expoConfig?.extra?.env === 'atlas-preview';

export function requireSharingAllowed() {
  if (previewBuild()) throw new Error('Sharing is disabled in Boga3 Preview.');
}
