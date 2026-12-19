import Constants from 'expo-constants';

// Both Preview backends disable external effects. Only Atlas requires Cloud proof.
export const previewBuild = () => Constants.expoConfig?.extra?.env === 'atlas-preview';

export const previewDev = () => previewBuild() && process.env.EXPO_PUBLIC_BOGA_METRO_BACKEND === 'dev';

export function previewLabel() {
  const native = Constants.expoConfig?.extra?.metro;
  if (!previewBuild() || !native) return null;
  const revision = process.env.EXPO_PUBLIC_BOGA_METRO_REVISION ?? native.revision;
  return `${previewDev() ? 'Mac · Dev' : 'Atlas'} · ${revision.slice(0, 10)}${revision.endsWith('-dirty') ? ' · edited' : ''}`;
}

export function requireSharingAllowed() {
  if (previewBuild()) throw new Error('Sharing is disabled in Boga3 Preview.');
}
