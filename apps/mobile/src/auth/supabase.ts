import 'react-native-url-polyfill/auto';

import { createClient, type SupabaseClient } from '@supabase/supabase-js';

import { backendProfile, recoveryEnabled } from '@/src/config/atlas';
import { getAuthStorageKey } from '@/src/utils/app-flavor';

import { AtlasRecovery } from './atlas-recovery';
import { createFetchWithTimeout } from './fetch-with-timeout';
import { getAuthStorageAdapter } from './storage';

export type MobileAuthRuntimeConfig = {
  anonKey: string | null;
  disabledReason: string | null;
  isConfigured: boolean;
  url: string | null;
};

const resolveMissingEnvNames = () => {
  const missingEnvNames: string[] = [];

  if (!process.env.EXPO_PUBLIC_SUPABASE_URL) {
    missingEnvNames.push('EXPO_PUBLIC_SUPABASE_URL');
  }

  if (!process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY) {
    missingEnvNames.push('EXPO_PUBLIC_SUPABASE_ANON_KEY');
  }

  return missingEnvNames;
};

const createRuntimeConfig = (): MobileAuthRuntimeConfig => {
  const profile = backendProfile();
  if (profile.mode === 'preview-dev') {
    return { url: profile.url, anonKey: profile.key, isConfigured: true, disabledReason: null };
  }
  if (profile.mode === 'recovery' && profile.preview) {
    return { url: profile.origins.atlas, anonKey: profile.preview.key, isConfigured: true, disabledReason: null };
  }
  const missingEnvNames = resolveMissingEnvNames();

  if (missingEnvNames.length > 0) {
    return {
      url: null,
      anonKey: null,
      isConfigured: false,
      disabledReason: `Supabase mobile auth is not configured. Missing ${missingEnvNames.join(', ')}.`,
    };
  }

  return {
    url: process.env.EXPO_PUBLIC_SUPABASE_URL ?? null,
    anonKey: process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ?? null,
    isConfigured: true,
    disabledReason: null,
  };
};

let runtimeConfig: MobileAuthRuntimeConfig | null = null;
let supabaseClient: SupabaseClient | null = null;
let recovery: AtlasRecovery | null = null;

export const getMobileAuthRuntimeConfig = () => {
  if (runtimeConfig) {
    return runtimeConfig;
  }

  runtimeConfig = createRuntimeConfig();
  return runtimeConfig;
};

export const getSupabaseMobileClient = () => {
  if (supabaseClient) {
    return supabaseClient;
  }

  const config = getMobileAuthRuntimeConfig();

  if (!config.isConfigured || !config.url || !config.anonKey) {
    return null;
  }

  const profile = backendProfile();
  if (profile.mode === 'recovery') {
    recovery ??= new AtlasRecovery(profile, config.anonKey, getAuthStorageKey());
    return recovery.current;
  }

  supabaseClient = createClient(config.url, config.anonKey, {
    // Sync v4: the 16-entity / five-layer planning topology. The server
    // rejects older protocols with UPDATE_REQUIRED before any row moves.
    // Every request (RPCs and the auth token refresh alike) is bounded by
    // SUPABASE_REQUEST_TIMEOUT_MS, so a dead connection fails instead of
    // hanging its caller.
    global: { headers: { 'x-boga-sync-protocol': '8', 'x-boga-incognito-sync': '1' }, fetch: createFetchWithTimeout() },
    auth: {
      storage: getAuthStorageAdapter(),
      // Pin the session storage key to the deployment flavor instead of letting
      // supabase-js derive it from the URL (`sb-<hostname-label>-auth-token`),
      // so the session survives backend-URL changes (localhost ↔ LAN ↔ tailnet)
      // while staying isolated per Preview / Full / local build.
      storageKey: getAuthStorageKey(),
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: false,
    },
  });

  return supabaseClient;
};

export const getRequiredSupabaseMobileClient = () => {
  const config = getMobileAuthRuntimeConfig();

  if (!config.isConfigured) {
    throw new Error(config.disabledReason ?? 'Supabase mobile auth is not configured.');
  }

  const client = getSupabaseMobileClient();

  if (!client) {
    throw new Error('Supabase mobile auth client could not be created.');
  }

  return client;
};

// Reading Settings must never create a client or trigger a sign-in.
export const getAtlasBackendStatus = () => recovery?.status;

export function getAtlasRecovery() {
  if (!recoveryEnabled()) return null;
  getRequiredSupabaseMobileClient();
  return recovery;
}

export const __resetSupabaseMobileClientForTests = () => {
  recovery?.stop();
  recovery = null;
  runtimeConfig = null;
  supabaseClient = null;
};
