import { ATLAS_ORIGIN, isAtlasTest, recoveryEnabled } from '@/src/config/atlas';

import { previewBuild } from '@/src/config/preview';

type Operation = 'login' | 'initial' | 'incremental' | 'workout';

let transport = 'unknown';
export const setAtlasTransport = (type: string) => {
  transport = ['wifi', 'cellular', 'vpn'].includes(type) ? type : 'unknown';
};

// Measure on the phone. No tokens, account identifiers or workout contents.
// Send after the measured operation and never wait for the diagnostic request.
export const reportAtlasTiming = (operation: Operation, startedAt: number): void => {
  if (previewBuild() || !isAtlasTest() || recoveryEnabled()) return;
  const elapsed = Math.round(performance.now() - startedAt);
  if (!Number.isSafeInteger(elapsed) || elapsed < 0) return;
  void sendSample(operation, elapsed).catch(() => undefined);
};

const sendSample = async (operation: Operation, elapsed: number) => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    await fetch(`${ATLAS_ORIGIN}/_atlas/timing/${transport}/${operation}/${elapsed}`, {
      method: 'POST', credentials: 'omit', signal: controller.signal,
      headers: { apikey: process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ?? '', 'x-boga-timing': 'atlas-v1' },
    });
  } finally {
    clearTimeout(timer);
  }
};
