// Standalone comparison gateway. No production password, bearer, database key,
// client-selected endpoint or reusable session enters the comparison protocol.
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
    const message = ['boga-preview-compare-v1', batch, challenge, owner, match.binding, expires].join('|');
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

async function readBody(req) {
  check(/^application\/json\b/i.test(req.headers['content-type']) && !req.headers['content-encoding']);
  let size = 0;
  const parts = [];
  for await (const chunk of req) {
    size += chunk.length;
    check(size <= 1024);
    parts.push(chunk);
  }
  const input = JSON.parse(Buffer.concat(parts).toString('utf8'));
  check(input && typeof input === 'object' && !Array.isArray(input));
  return input;
}

function create(config, transport = fetch) {
  const { host, batch, key, until, mode, snapshot } = config;
  check(/^[a-z0-9.-]+\.ts\.net:10000$/.test(host) && /^sb_publishable_[\w-]{16,}$/.test(key));
  check(mode === 'compare' && !config.coach && Number.isSafeInteger(until) && Number.isSafeInteger(snapshot) && snapshot > 0);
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
      if (req.method !== 'POST' || !['/preview/challenge', '/preview/compare'].includes(req.url)) return send(404);
      if (h.authorization || h.cookie || h.apikey !== key || h['x-boga-preview'] !== batch || Date.now() >= until) return send(403);
      if (active >= 12) return send(429);
      active++;
      try {
        const input = await readBody(req);
        if (req.url === '/preview/challenge') {
          check(Object.keys(input).length === 0);
          return send(200, guard.issue());
        }
        check(Object.keys(input).sort().join() === 'challenge,expires,owner,signature' && Date.now() < until);
        const account = guard.consume(input);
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
