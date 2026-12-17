import { Storage } from '@/src/config/device-storage';
import { getAppFlavor } from '@/src/utils/app-flavor';

export const NOTIFICATION_REGISTRATION_MAX_AGE_MS = 24 * 60 * 60_000;

export type RegistrationInputs = {
  installationId: string;
  keyMaterial: string;
  userId: string;
  authSessionId: string;
  permission: string;
  optedIn: boolean;
};

type StoredRegistration = { inputs: string; token: string; at: number };

const storageKey = () => `boga-notifications-registration:${getAppFlavor()}`;

// Change detection only: two 53-bit hashes keep the token and key out of plain storage.
function digest(text: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ code, 2654435761);
    h2 = Math.imul(h2 ^ code, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16);
}

export const hashRegistrationInputs = (inputs: RegistrationInputs): string => digest(JSON.stringify([
  inputs.installationId, digest(inputs.keyMaterial), inputs.userId, inputs.authSessionId, inputs.permission, inputs.optedIn,
]));
export const hashRegistrationToken = (token: string): string => digest(token);

function readStored(): StoredRegistration | null {
  try {
    const parsed: unknown = JSON.parse(Storage.getItemSync(storageKey()) ?? 'null');
    if (parsed === null || typeof parsed !== 'object') return null;
    const { inputs, token, at } = parsed as Partial<StoredRegistration>;
    return typeof inputs === 'string' && typeof token === 'string' && typeof at === 'number' ? { inputs, token, at } : null;
  } catch { return null; }
}

/** True while the last successful registration matches these inputs and is under 24 hours old. A token of
 * `null` skips the token check: a token change reaches the lifecycle through the native token listener. */
export function registrationIsCurrent(inputs: RegistrationInputs, token: string | null, now = Date.now()): boolean {
  const stored = readStored();
  if (!stored || stored.inputs !== hashRegistrationInputs(inputs)) return false;
  if (token !== null && stored.token !== hashRegistrationToken(token)) return false;
  return now >= stored.at && now - stored.at < NOTIFICATION_REGISTRATION_MAX_AGE_MS;
}

export const storeRegistration = (inputs: RegistrationInputs, token: string, now = Date.now()): void => {
  const record: StoredRegistration = { inputs: hashRegistrationInputs(inputs), token: hashRegistrationToken(token), at: now };
  Storage.setItemSync(storageKey(), JSON.stringify(record));
};

export const clearStoredRegistration = (): void => { Storage.removeItemSync(storageKey()); };
