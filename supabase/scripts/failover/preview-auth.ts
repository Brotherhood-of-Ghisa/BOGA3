// Optional Cloud Auth function. Deliberately outside automatic function deployment.
// Verify against the local issuer, never a client-supplied URL, key or identity.
const encoder = new TextEncoder();
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
function hex(data: ArrayBuffer) {
  return Array.from(new Uint8Array(data), b => b.toString(16).padStart(2, '0')).join('');
}
function check(ok: unknown): asserts ok {
  if (!ok) throw new Error('Unavailable');
}

type Config = { batch: string; origin: string; pins: string[]; signingKey: string; workouts?: boolean };
function checkPasswordSession(payload: string, origin: string) {
  // Called only after Auth verified the exact bearer via GET /user.
  const claims = JSON.parse(atob(payload.replaceAll('-', '+').replaceAll('_', '/')));
  const now = Date.now() / 1000;
  check(claims.iss === origin + '/auth/v1' && claims.aud === 'authenticated' &&
    claims.role === 'authenticated' && claims.client_id == null && !claims.is_anonymous &&
    uuid.test(claims.session_id) && uuid.test(claims.sub) && claims.exp > now &&
    Number.isSafeInteger(claims.iat) && claims.iat <= now + 5 && claims.iat >= now - 45);
  const [login] = claims.amr;
  check(claims.amr.length === 1 && login.method === 'password' &&
    Number.isSafeInteger(login.timestamp) && login.timestamp >= now - 45 && login.timestamp <= now + 5);
  return claims;
}

async function readInput(req: Request) {
  check(req.method === 'POST' && req.headers.get('content-type')?.split(';')[0].trim() === 'application/json');
  check(!req.headers.has('content-encoding') && Number(req.headers.get('content-length')) <= 512);
  const reader = req.body?.getReader();
  check(reader);
  const buf = new Uint8Array(512);
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      check(size + value.length <= buf.length);
      buf.set(value, size);
      size += value.length;
    }
  } finally {
    await reader.cancel();
  }
  return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(buf.subarray(0, size)));
}

async function identify(bearer: string, cfg: Config, apikey: string) {
  const res = await fetch(cfg.origin + '/auth/v1/user', {
    headers: { apikey, authorization: bearer }, redirect: 'error', signal: AbortSignal.timeout(6000),
  });
  check(res.status === 200);
  const user = await res.json();
  const claims = checkPasswordSession(bearer.split('.')[1], cfg.origin);
  check(user.id === claims.sub && user.role === 'authenticated' && user.aud === 'authenticated' &&
    user.email && user.email_confirmed_at && claims.email === user.email && !user.is_anonymous &&
    !user.deleted_at && !user.banned_until && !user.factors?.some((f: {status: string}) => f.status === 'verified'));
  const binding = hex(await crypto.subtle.digest('SHA-256', encoder.encode(user.id + '|' + user.email.toLowerCase())));
  check(cfg.pins.includes(binding));
  return { id: user.id, binding };
}

function reply(status: number, data = {}) {
  return Response.json(data, { status, headers: { 'cache-control': 'no-store' } });
}

Deno.serve(async (req: Request) => {
  try {
    const bearer = req.headers.get('authorization') ?? '';
    check(/^Bearer [\w-]+\.[\w-]+\.[\w-]+$/.test(bearer) && bearer.length <= 8192);
    const cfg: Config = JSON.parse(Deno.env.get('BOGA_PREVIEW_AUTH') ?? 'null');
    const apikey = Deno.env.get('SUPABASE_ANON_KEY');
    check(apikey && cfg.origin === Deno.env.get('SUPABASE_URL') && /^https:\/\/[a-z0-9]{20}\.supabase\.co$/.test(cfg.origin));
    check(cfg.pins.length === 5 && new Set(cfg.pins).size === 5 && cfg.pins.every(x => /^[a-f0-9]{64}$/.test(x)));
    const input = await readInput(req);
    const { batch, challenge } = input;
    const exercise = input.mode === 'exercise';
    check(!exercise || cfg.workouts === true);
    check(Object.keys(input).length === (exercise ? 3 : 2) && typeof batch === 'string' && batch === cfg.batch &&
      /^[a-f0-9]{32}$/.test(batch) && typeof challenge === 'string' && /^[a-f0-9]{64}$/.test(challenge));
    const { id, binding } = await identify(bearer, cfg, apikey);
    const key = await crypto.subtle.importKey('pkcs8', Uint8Array.from(atob(cfg.signingKey), c => c.charCodeAt(0)),
      'Ed25519', false, ['sign']);
    const expires = Date.now() + 20_000;
    const domain = exercise ? 'boga-preview-exercise-v1' : 'boga-preview-compare-v1';
    const message = [domain, batch, challenge, id, binding, expires].join('|');
    const signature = hex(await crypto.subtle.sign('Ed25519', key, encoder.encode(message)));
    return reply(200, { signature, expires });
  } catch {
    return reply(403);
  }
});
