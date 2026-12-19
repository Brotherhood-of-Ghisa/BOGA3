import Constants from 'expo-constants';
import { previewBuild } from './preview';
import { metroPreview, standalonePreview } from '@/src/utils/isDevMode';
import * as Application from 'expo-application';

import { ATLAS_DEPLOYMENT as deployment, ATLAS_UPGRADE } from './atlas-deployment';

export type RecoveryProfile = {
  mode: 'recovery';
  owner: string;
  email: string;
  origins: { atlas: string; frankfurt: string };
  drKey: string;
  reuseLocalData?: true;
  preview?: { batch: string; key: string; authOrigin: string; authKey: string };
  issuer?: { url: string; key: string };
};

type BackendProfile = { mode: 'preview-dev'; url: string; key: string } | { mode: 'direct' } | { mode: 'fixed' } | RecoveryProfile;

const publishable = /^sb_publishable_[A-Za-z0-9_-]+$/;
const ownerId = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const approved = () => process.env.EXPO_PUBLIC_BOGA_ATLAS === '1'
  && deployment.applications.includes(Application.applicationId ?? '');

export const isAtlasTest = () => previewBuild() || (deployment.synthetic && approved());
export const ATLAS_ORIGIN = deployment.fixed;
export const FRANKFURT_ORIGIN = deployment.standby;

function ordinaryDestination(url: string) {
  // Unconfigured local-only clients retain their ordinary offline store.
  if (!url) return true;
  const reservedHosts: string[] = [...deployment.reservedHosts];
  if (ATLAS_UPGRADE) {
    reservedHosts.push(new URL(ATLAS_UPGRADE.primary).hostname, new URL(ATLAS_UPGRADE.standby).hostname);
  }
  try {
    const host = new URL(url).hostname.toLowerCase().replace(/\.+$/, '');
    return !reservedHosts.some(reserved => reserved === host);
  } catch {
    return !reservedHosts.some(reserved => url.toLowerCase().includes(reserved));
  }
}

function resolveUpgrade(url: string, key: string, drKey: string): RecoveryProfile | null {
  const target = ATLAS_UPGRADE;
  if (!target || !target.applications.includes(Application.applicationId ?? '')) return null;
  if (!publishable.test(key) || !publishable.test(drKey) || key === drKey) return null;
  if (target.primaryKey !== key || target.standbyKey !== drKey || !target.issuer.startsWith('https://')
    || !publishable.test(target.issuerKey) || [key, drKey].includes(target.issuerKey)
    || [target.primary, target.standby].includes(target.issuer)) return null;
  if (url !== target.primary || deployment.primary.test(url) || !url.startsWith('https://')
    || !target.standby.startsWith('https://') || target.standby === url) return null;
  // Account identity comes from this installation and verified sessions,
  // never from a build variable containing a developer's personal details.
  return { mode: 'recovery', reuseLocalData: true, owner: '', email: '', drKey,
    issuer: { url: target.issuer, key: target.issuerKey }, origins: { atlas: url, frankfurt: target.standby } };
}

function metroBackend() {
  const backend = process.env.EXPO_PUBLIC_BOGA_METRO_BACKEND;
  const runtime = process.env.EXPO_PUBLIC_BOGA_METRO_RUNTIME;
  const revision = process.env.EXPO_PUBLIC_BOGA_METRO_REVISION;
  if (!backend && !runtime && !revision) return standalonePreview() ? 'atlas' : null;
  if (!metroPreview() || !runtime || runtime !== Constants.expoConfig?.extra?.metro.runtime ||
      !/^[a-f0-9]{40}(-dirty)?$/.test(revision ?? '')) return null;
  return backend === 'atlas' || backend === 'dev' ? backend : null;
}

function previewProfile(url: string, key: string): BackendProfile | null {
  const pair = Constants.expoConfig?.extra?.preview;
  const backend = metroBackend();
  if (!backend || process.env.EXPO_PUBLIC_BOGA_ATLAS !== 'preview' || ATLAS_UPGRADE ||
      url !== 'https://preview.invalid' || key !== 'injected-by-preview-config' ||
      !pair || !/^https:\/\/[a-z0-9]{20}\.supabase\.co$/.test(pair.authOrigin) ||
      !publishable.test(pair.authKey) || [pair.primary, pair.standby].includes(pair.authOrigin) ||
      [pair.primaryKey, pair.standbyKey].includes(pair.authKey) ||
      !/^[a-f0-9]{32}$/.test(pair.batch) ||
      !publishable.test(pair.primaryKey) || !publishable.test(pair.standbyKey) || pair.primaryKey === pair.standbyKey ||
      !pair.primary?.startsWith('https://') || !pair.standby?.startsWith('https://') || pair.primary === pair.standby) return null;
  if (backend === 'dev') {
    const { devUrl, devKey, mac } = Constants.expoConfig?.extra?.metro;
    if (!/^https:\/\/[a-z0-9-]+\.[a-z0-9-]+\.ts\.net:9444$/.test(devUrl) || mac !== devUrl.replace(/:9444$/, ':9445') ||
        !devKey || [pair.primaryKey, pair.standbyKey, pair.authKey].includes(devKey)) return null;
    return { mode: 'preview-dev', url: devUrl, key: devKey };
  }
  return { mode: 'recovery', owner: '', email: '', drKey: pair.standbyKey,
    preview: { batch: pair.batch, key: pair.primaryKey, authOrigin: pair.authOrigin, authKey: pair.authKey },
    origins: { atlas: pair.primary, frankfurt: pair.standby } };
}

// All consumers, including the store openers, resolve the same profile. A
// partial recovery configuration must never fall through to a direct client.
function resolveProfile(url: string, key: string): BackendProfile | null {
  const recovery = process.env.EXPO_PUBLIC_BOGA_RECOVERY;
  const drKey = process.env.EXPO_PUBLIC_BOGA_RECOVERY_KEY ?? '';
  const owner = process.env.EXPO_PUBLIC_BOGA_RECOVERY_OWNER ?? '';
  if (process.env.EXPO_PUBLIC_BOGA_METRO_BACKEND || process.env.EXPO_PUBLIC_BOGA_METRO_RUNTIME ||
      process.env.EXPO_PUBLIC_BOGA_METRO_REVISION || previewBuild() || Constants.expoConfig?.extra?.preview || process.env.EXPO_PUBLIC_BOGA_ATLAS === 'preview'
    || url === 'https://preview.invalid' || key === 'injected-by-preview-config') {
    return recovery || drKey || owner ? null : previewProfile(url, key);
  }
  if (!process.env.EXPO_PUBLIC_BOGA_ATLAS && !recovery && !drKey && !owner) {
    return !ATLAS_UPGRADE && ordinaryDestination(url) ? { mode: 'direct' } : null;
  }
  if (process.env.EXPO_PUBLIC_BOGA_ATLAS === 'upgrade') {
    return recovery === '1' && !owner ? resolveUpgrade(url, key, drKey) : null;
  }
  if (!approved() || !publishable.test(key)) return null;
  if (!recovery && !drKey && !owner) return deployment.synthetic && url === deployment.fixed ? { mode: 'fixed' } : null;
  if (recovery !== '1' || !deployment.primary.test(url) || !ownerId.test(owner)
      || !publishable.test(drKey) || drKey === key) return null;
  return {
    mode: 'recovery', owner, email: deployment.email, drKey,
    origins: { atlas: url, frankfurt: deployment.standby },
  };
}

export const validAtlasTarget = (url: string, key: string) => resolveProfile(url, key) !== null;

export function backendProfile(): BackendProfile {
  const profile = resolveProfile(process.env.EXPO_PUBLIC_SUPABASE_URL ?? '', process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ?? '');
  if (!profile) throw new Error('Invalid Atlas configuration. Use BoGa Dev or Preview with the Atlas launcher.');
  return profile;
}

export const recoveryEnabled = () => backendProfile().mode === 'recovery';

// One namespace per backend pair, stable across both writer directions.
// Keep the pilot names so previously recorded workouts and sessions survive.
export function backendStorage() {
  const profile = backendProfile();
  if (profile.mode === 'direct' || (profile.mode === 'recovery' && profile.reuseLocalData)) return null;
  if (profile.mode === 'preview-dev' || (profile.mode === 'recovery' && profile.preview)) {
    const namespace = profile.mode === 'preview-dev' ? 'preview-dev-' + new URL(profile.url).hostname : 'preview-' + profile.preview!.batch;
    return { database: namespace + '.db', preferences: namespace + '-kv.db', backups: namespace + '-backups', namespace };
  }
  return deployment.synthetic
    ? { database: 'boga-atlas.db', preferences: 'boga-atlas-kv.db', backups: 'atlas-backups', namespace: 'atlas' }
    : { database: 'boga-recovery.db', preferences: 'boga-recovery-kv.db', backups: 'recovery-backups', namespace: 'recovery' };
}

export const mobileDatabaseName = () => backendStorage()?.database ?? 'scaffolding-local.db';

export const requireAtlasAccount = (email: string): void => {
  const profile = backendProfile();
  if (profile.mode === 'recovery' && profile.preview) throw new Error('Preview requires a Cloud proof.');
  const address = email.trim().toLowerCase();
  if (profile.mode === 'preview-dev') {
    if (!address.endsWith('@dev.local')) throw new Error('Use a Mac development account.');
    return;
  }
  if (profile.mode === 'recovery' && !profile.reuseLocalData && address !== profile.email) throw new Error('Use the configured recovery account.');
  if (isAtlasTest() && !/^atlas-(owner|observer)@example\.com$/.test(address)) {
    throw new Error('Use an Atlas test account. Never enter your live password here.');
  }
};
