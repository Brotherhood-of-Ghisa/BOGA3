// Standalone Preview gateway. No production password, bearer, database key,
// client-selected endpoint or Cloud session enters the Atlas protocol.
'use strict';
const { createServer } = require('node:http');
const { createPublicKey, randomBytes, verify } = require('node:crypto');
const upstream = 'http://127.0.0.1:48950';
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const hex = /^[a-f0-9]{64}$/;
function check(value) {
  if (!value) throw new Error('Unavailable');
}

function verifier(config) {
  const { batch, owners, publicKey } = config;
  const key = createPublicKey(publicKey);
  check(key.asymmetricKeyType === 'ed25519' && !publicKey.includes('PRIVATE'));
  check(/^[a-f0-9]{32}$/.test(batch) && owners.length === 5);
  for (const field of ['id', 'binding', 'alias', 'password']) check(new Set(owners.map(o => o[field])).size === 5);
  for (const o of owners) {
    check(uuid.test(o.id) && hex.test(o.binding) && /^trial-[a-f0-9]{24}@example\.invalid$/.test(o.alias));
    check(/^[a-zA-Z0-9_-]{40,64}$/.test(o.password));
  }
  const pending = new Map();
  function issue() {
    for (const [id, deadline] of pending) if (deadline <= performance.now()) pending.delete(id);
    check(pending.size < 128);
    const challenge = randomBytes(32).toString('hex');
    pending.set(challenge, performance.now() + 60_000);
    return { challenge };
  }
  function consume({ challenge, owner, expires, signature }) {
    const deadline = pending.get(challenge);
    pending.delete(challenge);
    check(deadline > performance.now() && Number.isSafeInteger(expires) &&
      expires > Date.now() && expires <= Date.now() + 25_000);
    const match = owners.find(o => o.id === owner);
    check(match && typeof signature === 'string' && /^[a-f0-9]{128}$/.test(signature));
    const domain = config.mode === 'exercise' ? 'boga-preview-exercise-v1' : 'boga-preview-compare-v1';
    const message = [domain, batch, challenge, owner, match.binding, expires].join('|');
    check(verify(null, Buffer.from(message), key, Buffer.from(signature, 'hex')));
    return match;
  }
  return { issue, consume };
}

async function compare(config, account, expires, transport) {
  const headers = { apikey: config.key, 'content-type': 'application/json' };
  async function post(path, data, extra = {}) {
    return transport(upstream + path, { method: 'POST', headers: { ...headers, ...extra },
      body: JSON.stringify(data), redirect: 'error', signal: AbortSignal.timeout(5000) });
  }
  const login = await post('/auth/v1/token?grant_type=password',
    { email: account.alias, password: account.password }, { 'x-supabase-api-version': '2024-01-01' });
  check(login.status === 200);
  const { access_token: token, user } = await login.json();
  check(typeof token === 'string' && token);
  headers.authorization = 'Bearer ' + token;
  try {
    check(user.id === account.id && user.email === account.alias && user.email_confirmed_at &&
      !user.is_anonymous && user.role === 'authenticated' && user.app_metadata.preview_batch === config.batch &&
      user.app_metadata.preview_mode === 'compare' && Date.now() < expires);
    const response = await post('/rest/v1/rpc/preview_compare', {}, {
      'content-profile': 'app_public', 'accept-profile': 'app_public', 'x-boga-preview': config.batch,
    });
    check(response.status === 200);
    const { owner, batch, snapshot, completed, latest } = await response.json();
    check(owner === account.id && batch === config.batch && snapshot === config.snapshot &&
      Number.isSafeInteger(completed) && completed >= 0 &&
      (completed === 0 ? latest === null : Number.isSafeInteger(latest) && latest > 0));
    return { owner, batch, snapshot, completed, latest };
  } finally {
    check((await post('/auth/v1/logout?scope=local', {})).status === 204);
  }
}

const operations = new Set([
  'preview_recovery_route', 'sync_pull', 'sync_pull_layers', 'sync_push', 'sync_push_incognito',
  'exercise_merge_review', 'exercise_merge_save_conflict', 'exercise_merge_save_incognito_conflict',
  'exercise_merge_snapshot', 'exercise_merge_status', 'workout_set_control',
  'group_list_mine', 'group_get', 'group_workout_share_state',
]);

function owner(config, user) {
  const match = config.owners.find(o => o.id === user?.id && o.alias === user.email);
  check(match && user.email_confirmed_at && user.role === 'authenticated' && !user.is_anonymous &&
    user.app_metadata?.preview_batch === config.batch && user.app_metadata.preview_mode === 'exercise');
  return match;
}

async function request(config, transport, path, token, data, headers = {}) {
  const auth = { apikey: config.key, 'x-supabase-api-version': '2024-01-01' };
  if (token) auth.authorization = token;
  if (data) auth['content-type'] = 'application/json';
  return transport(upstream + path, {
    method: data ? 'POST' : 'GET', headers: { ...auth, ...headers },
    body: data ? JSON.stringify(data) : undefined, signal: AbortSignal.timeout(6500), redirect: 'error',
  });
}

function rest(config, h) {
  const headers = { 'accept-profile': 'app_public', 'content-profile': 'app_public', 'x-boga-preview': config.batch };
  for (const [key, value] of Object.entries(h)) {
    if (/^x-boga-(sync-protocol|incognito-sync|group-(contract|set-metrics|seconds|added-load|shared-places|incognito|incognito-names))$/.test(key)
        && /^[0-9]{1,3}$/.test(value)) headers[key] = value;
  }
  return headers;
}

async function issueSession(config, transport, account, expires) {
  const login = await request(config, transport, '/auth/v1/token?grant_type=password', null,
    { email: account.alias, password: account.password });
  check(login.status === 200);
  const { access_token, refresh_token, user } = await login.json();
  check(typeof access_token === 'string' && access_token);
  const token = 'Bearer ' + access_token;
  try {
    check(owner(config, user) === account && typeof refresh_token === 'string' && refresh_token);
    const route = await request(config, transport, '/rest/v1/rpc/preview_recovery_route', token, {}, rest(config, {}));
    check(route.status === 200);
    const decision = await route.json();
    check(decision?.writer === 'atlas' && decision.version === 2 && decision.owner === account.id &&
      decision.preview_batch === config.batch && decision.until > decision.now && Date.now() < Math.min(config.until, expires));
    return { owner: account.id, batch: config.batch, access_token, refresh_token };
  } catch (error) {
    await request(config, transport, '/auth/v1/logout?scope=local', token, {});
    throw error;
  }
}

async function exercise(config, transport, req, send) {
  const h = req.headers;
  const token = h.authorization;
  const path = req.url;
  const verb = req.method;
  if (verb === 'POST' && path === '/auth/v1/token?grant_type=refresh_token') {
    check(!token || token === 'Bearer ' + config.key);
    const { refresh_token } = await readBody(req, 4096);
    check(typeof refresh_token === 'string' && refresh_token.length > 0 && refresh_token.length < 2048);
    const response = await request(config, transport, path, null, { refresh_token });
    if (response.status !== 200) return send(response.status >= 500 ? 503 : 400, { error: 'invalid_grant' });
    const session = await response.json();
    owner(config, session.user);
    check(session.access_token && session.refresh_token && Date.now() < config.until);
    return send(200, session);
  }
  const rpc = verb === 'POST' && /^\/rest\/v1\/rpc\/([a-z_]+)$/.exec(path);
  const profile = verb === 'GET' && /^\/rest\/v1\/user_(profiles|settings)\?([^#]+)$/.exec(path);
  const logout = verb === 'POST' && path === '/auth/v1/logout?scope=local';
  const identity = verb === 'GET' && path === '/auth/v1/user';
  if (!(rpc && operations.has(rpc[1])) && !profile && !logout && !identity) return send(404);
  if (!/^Bearer [\w-]+\.[\w-]+\.[\w-]+$/.test(token) || token.length > 6000) return send(401);
  const auth = await request(config, transport, '/auth/v1/user', token);
  if (auth.status !== 200) return send(auth.status >= 500 ? 503 : 401);
  const user = await auth.json();
  owner(config, user);
  if (identity) return send(200, user);
  if (logout) {
    const result = await request(config, transport, path, token, {});
    check(result.status === 204);
    return send(204);
  }
  if (profile) {
    const params = new URLSearchParams(profile[2]);
    // Settings use one fixed row ID per owner. RLS scopes that row to the bearer.
    const id = profile[1] === 'settings' ? 'settings' : user.id;
    check(params.get('id') === 'eq.' + id && /^[a-z_*,]+$/.test(params.get('select') ?? '') &&
      [...params.keys()].length === 2);
  }
  const data = rpc ? await readBody(req, rpc[1].startsWith('sync_push') ? 8388608 : 524288) : null;
  check(Date.now() < config.until);
  const result = await request(config, transport, path, token, data, rest(config, h));
  if (result.status >= 500) return send(503);
  check(result.status >= 200 && (result.status < 300 || result.status >= 400));
  const body = result.status === 204 ? undefined : await result.json();
  check(Date.now() < config.until);
  return send(result.status, body);
}


async function readBody(req, limit = 1024) {
  check(/^application\/json\b/i.test(req.headers['content-type']) && !req.headers['content-encoding']);
  let size = 0;
  const parts = [];
  for await (const chunk of req) {
    size += chunk.length;
    check(size <= limit);
    parts.push(chunk);
  }
  const input = JSON.parse(Buffer.concat(parts).toString('utf8'));
  check(input && typeof input === 'object' && !Array.isArray(input));
  return input;
}

function create(config, transport = fetch) {
  const { host, batch, key, until, mode, snapshot } = config;
  check(/^[a-z0-9.-]+\.ts\.net:10000$/.test(host) && /^sb_publishable_[\w-]{16,}$/.test(key));
  check(['compare', 'exercise'].includes(mode) && !config.coach && Number.isSafeInteger(until) && Number.isSafeInteger(snapshot) && snapshot > 0);
  const guard = verifier(config);
  let active = 0;
  const server = createServer({ maxHeaderSize: 8192, requestTimeout: 12_000, headersTimeout: 8000 }, async (req, res) => {
    function send(status, data = {}) {
      res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'private, no-store',
        'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'; frame-ancestors 'none'" });
      res.end(JSON.stringify(data));
    }
    try {
      const h = req.headers;
      if (h.host !== host) return send(404);
      if (req.method === 'GET' && req.url === '/healthz') {
        const health = await transport(upstream + '/auth/v1/health',
          { headers: { apikey: key }, redirect: 'error', signal: AbortSignal.timeout(4000) });
        await health.body?.cancel();
        return send(health.status === 200 ? 200 : 503);
      }
      const login = mode === 'exercise' ? '/preview/session' : '/preview/compare';
      const proof = req.method === 'POST' && [login, '/preview/challenge'].includes(req.url);
      if (!proof && mode !== 'exercise') return send(404);
      if ((proof && h.authorization) || h.cookie || h.apikey !== key || h['x-boga-preview'] !== batch || Date.now() >= until) return send(403);
      if (active >= 12) return send(429);
      active++;
      try {
        if (!proof) return await exercise(config, transport, req, send);
        const input = await readBody(req);
        if (req.url === '/preview/challenge') {
          check(mode === 'exercise' ? input.mode === mode && Object.keys(input).length === 1 : Object.keys(input).length === 0);
          return send(200, guard.issue());
        }
        check(Object.keys(input).sort().join() === 'challenge,expires,owner,signature' && Date.now() < until);
        const account = guard.consume(input);
        if (mode === 'exercise') return send(200, await issueSession(config, transport, account, input.expires));
        const data = await compare(config, account, input.expires, transport);
        check(Date.now() < Math.min(input.expires, until));
        return send(200, data);
      } finally { active--; }
    } catch { if (!res.headersSent) send(req.url === '/healthz' ? 503 : 403); }
  });
  server.maxConnections = 50;
  return server;
}
module.exports = { create };
if (require.main === module) create(JSON.parse(require('node:fs').readFileSync('/config/gateway.json'))).listen(48951, '127.0.0.1');
