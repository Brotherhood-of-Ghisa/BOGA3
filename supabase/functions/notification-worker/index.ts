import { createClient } from 'npm:@supabase/supabase-js@2.98.0';
import { handleNotificationRequest, notificationServiceKeys, type Rpc, type Schedule } from './handler.ts';

type Runtime = { waitUntil(task: Promise<unknown>): void };
const RERUN_ANSWER_MS = 10_000;

Deno.serve(async (request: Request): Promise<Response> => {
  const serviceKeys = notificationServiceKeys(Deno.env.get('SUPABASE_SERVICE_ROLE_KEY'), Deno.env.get('SUPABASE_SECRET_KEYS'));
  // Authentication precedes creating the privileged database client in the handler seam.
  const rpc: Rpc = async <T>(name: string, args: Record<string, unknown> = {}): Promise<T> => {
    const db = createClient(Deno.env.get('SUPABASE_URL') ?? '', serviceKeys[0] ?? '', {
      auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
    });
    const { data, error } = await db.schema('app_public').rpc(name, args);
    if (error) throw new Error('NOTIFICATION_RPC_FAILED');
    return data as T;
  };
  // A finished workout's summary waits two minutes without writes; rerun this
  // worker at the wake prepare claimed (at most one hop inside the Edge limit).
  const schedule: Schedule = (delayMs) => {
    const task = new Promise((resolve) => setTimeout(resolve, delayMs))
      // The rerun runs on its own; waiting for its whole run would hold this
      // invocation past the wall-clock limit, so the wait for an answer is short.
      .then(() => fetch(`${Deno.env.get('SUPABASE_URL') ?? ''}/functions/v1/notification-worker`, {
        method: 'POST', headers: { apikey: serviceKeys[0] ?? '', 'Content-Type': 'application/json' }, body: JSON.stringify({ source: 'quiet' }),
        signal: AbortSignal.timeout(RERUN_ANSWER_MS),
      }))
      .then((response) => {
        if (!response.ok) console.error('notification-worker: quiet rerun refused');
        return response.body?.cancel();
      })
      .catch((error) => {
        if ((error as { name?: string } | null)?.name !== 'TimeoutError') console.error('notification-worker: quiet rerun failed');
      });
    (globalThis as { EdgeRuntime?: Runtime }).EdgeRuntime?.waitUntil(task);
  };
  return await handleNotificationRequest(request, { serviceKeys, rpc, accessToken: Deno.env.get('EXPO_ACCESS_TOKEN'), schedule });
});
