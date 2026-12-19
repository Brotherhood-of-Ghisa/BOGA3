import { backendProfile, type RecoveryProfile } from '@/src/config/atlas';
import { requireRoute } from './atlas-route';
import { createFetchWithTimeout } from './fetch-with-timeout';

type Preview = NonNullable<RecoveryProfile['preview']>;
const request = createFetchWithTimeout();
const ownerId = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;

async function post(url: string, headers: Record<string, string>, body: object) {
  const res = await request(url, {
    method: 'POST', redirect: 'error', credentials: 'omit',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
  requireRoute(res.status === (url.endsWith('/logout?scope=local') ? 204 : 200));
  return res;
}

// Use a fresh password session. No SDK persistence, refresh, sync, device registration
// or global sign-out. Only a signed, challenge-specific comparison crosses to Atlas.
async function prove(preview: Preview, challenge: string, email: string, password: string) {
  const { authOrigin, authKey, batch } = preview;
  const headers = { apikey: authKey, 'X-Supabase-Api-Version': '2024-01-01' };
  const login = await post(authOrigin + '/auth/v1/token?grant_type=password', headers, { email, password });
  const { access_token: token, user } = await login.json();
  requireRoute(typeof token === 'string' && !!token);
  const authenticated = { ...headers, Authorization: 'Bearer ' + token };
  try {
    requireRoute(ownerId.test(user?.id) && user.email?.toLowerCase() === email.toLowerCase());
    const res = await post(authOrigin + '/functions/v1/preview-auth', authenticated, { batch, challenge });
    const { signature, expires } = await res.json();
    requireRoute(typeof signature === 'string' && /^[a-f0-9]{128}$/.test(signature) && Number.isSafeInteger(expires));
    return { owner: user.id, signature, challenge, expires };
  } finally {
    await post(authOrigin + '/auth/v1/logout?scope=local', authenticated, {});
  }
}

export async function comparePreview(email: string, password: string) {
  const config = backendProfile();
  requireRoute(config.mode === 'recovery' && config.preview);
  const { batch, key } = config.preview;
  const origin = config.origins.atlas;
  const headers = { apikey: key, 'x-boga-preview': batch };
  const start = await post(origin + '/preview/challenge', headers, {});
  const { challenge } = await start.json();
  requireRoute(typeof challenge === 'string' && /^[a-f0-9]{64}$/.test(challenge));
  const proof = await prove(config.preview, challenge, email, password);
  const response = await post(origin + '/preview/compare', headers, proof);
  const data = await response.json();
  requireRoute(data?.batch === batch && data.owner === proof.owner);
  const { snapshot, completed, latest } = data;
  requireRoute(validDate(snapshot) && Number.isSafeInteger(completed) && completed >= 0);
  requireRoute(completed === 0 ? latest === null : validDate(latest));
  return { snapshot: new Date(snapshot), completed, latest: latest ? new Date(latest) : null };
}

function validDate(value: number) {
  return Number.isSafeInteger(value) && value > 0 && Number.isFinite(new Date(value).getTime());
}
