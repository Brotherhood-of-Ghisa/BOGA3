import { createClient } from '@supabase/supabase-js';
import { backendProfile } from '@/src/config/atlas';
import { requireRoute } from './atlas-route';
import { createFetchWithTimeout } from './fetch-with-timeout';

// Comparison is a one-shot read. It never starts sync or persists a session.
export async function comparePreview(email: string, password: string) {
  const config = backendProfile();
  requireRoute(config.mode === 'recovery' && config.preview);
  const { batch, key } = config.preview;
  const origin = config.origins.atlas;
  const transport = createFetchWithTimeout(async (input, init) => {
    const url = typeof input === 'string' ? input : 'url' in input ? input.url : String(input);
    requireRoute(init?.method === 'POST' && [
      '/auth/v1/token?grant_type=password', '/auth/v1/logout?scope=local', '/rest/v1/rpc/preview_compare',
    ].some(path => url === origin + path));
    return fetch(input, { ...init, redirect: 'error', credentials: 'omit' });
  });
  const client = createClient(origin, key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false, storageKey: 'compare-' + batch },
    global: { fetch: transport, headers: { 'x-boga-preview': batch } },
  });
  const login = await client.auth.signInWithPassword({ email, password });
  requireRoute(!login.error && login.data.session);
  try {
    const owner = login.data.session.user;
    requireRoute(owner.app_metadata?.preview_batch === batch && owner.app_metadata.preview_mode === 'compare');
    const { data, error } = await client.schema('app_public').rpc('preview_compare', {});
    requireRoute(!error && data?.batch === batch && data.owner === owner.id);
    const { snapshot, completed, latest } = data;
    requireRoute(validDate(snapshot) && Number.isSafeInteger(completed) && completed >= 0);
    requireRoute(completed === 0 ? latest === null : validDate(latest));
    return { snapshot: new Date(snapshot), completed: Number(completed), latest: latest ? new Date(latest) : null };
  } finally {
    const { error } = await client.auth.signOut({ scope: 'local' });
    requireRoute(!error);
  }
}

function validDate(value: number) {
  return Number.isSafeInteger(value) && value > 0 && Number.isFinite(new Date(value).getTime());
}
