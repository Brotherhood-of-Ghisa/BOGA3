// Expo runs on loopback. Tailscale Serve injects a verified login on HTTP
// and removes client-supplied identity and capability headers. Keep the
// published port on loopback. Members only need the native launcher's reads.
const http = require('node:http');
const { URLSearchParams } = require('node:url');
const { spawn } = require('node:child_process');
const { runtime, metadata } = require('../preview-metro.cjs');

function options(port, request) {
  const headers = { ...request.headers };
  for (const name of Object.keys(headers)) if (name.startsWith('tailscale-')) delete headers[name];
  return { hostname: '127.0.0.1', port, path: request.url, method: request.method, headers };
}

function hasMemberGrant(headers, host) {
  const login = headers['tailscale-user-login'];
  if (!login || !login.trim() || login.includes(',')) return false;
  try {
    const grants = JSON.parse(headers['tailscale-app-capabilities'])[host + '/cap/atlas-metro'];
    return Array.isArray(grants) && grants.some(grant => grant?.read === true);
  } catch {
    return false;
  }
}

// Expo encodes an asset's relative path in the query. Accept only iOS media,
// never arbitrary Metro entries, source maps, debugging or control routes.
function previewAsset(url) {
  if (!url.startsWith('/assets/?')) return false;
  const params = new URLSearchParams(url.slice('/assets/?'.length));
  let asset = params.get('unstable_path') ?? '';
  // React Native appends a second '?' to Expo's already queried asset URL.
  // Metro accepts that iOS suffix as well as Expo's top-level platform field.
  const suffix = '?platform=ios';
  if (params.size === 2 && asset.endsWith(suffix)) asset = asset.slice(0, -suffix.length);
  else if (params.size !== 3 || params.get('platform') !== 'ios') return false;
  return /^[a-f0-9]{32}$/.test(params.get('hash') ?? '') &&
    /^\.\/(assets|node_modules)\/(?:[\w@-]+\/)*[\w@-]+\.(png|jpg|webp|wav|mp3|ttf|otf)$/.test(asset);
}

function memberRequest(req, deployment) {
  if (deployment?.location !== 'atlas' || deployment.backend !== 'atlas' ||
      req.method !== 'GET' || !hasMemberGrant(req.headers, deployment.host)) return false;
  const stamp = [deployment.runtime, deployment.revision, deployment.backend].join('.');
  const bundle = '/.expo/.virtual-metro-entry.bundle?platform=ios&dev=true&minify=false&hot=false&transform.engine=hermes&boga=';
  return req.url === '/boga-preview' || req.url === bundle + stamp || previewAsset(req.url);
}

function proxy(port, owner, deployment) {
  if (!owner) throw Error('Missing Tailscale owner.');
  const isOwner = req => req.headers['tailscale-user-login'] === owner;
  const server = http.createServer((req, res) => {
    const admin = isOwner(req);
    if (!admin && !memberRequest(req, deployment)) return res.writeHead(403).end();
    const request = options(port, req);
    // Metro needs the original host for asset URLs. Strip member credentials
    // and request overrides before handing the read to Expo.
    if (!admin) request.headers = { host: deployment.host + ':9443' };
    const upstream = http.request(request, response => {
      res.writeHead(response.statusCode, response.headers);
      response.pipe(res);
    });
    upstream.on('error', () => res.writeHead(502).end());
    if (admin) req.pipe(upstream);
    else { req.resume(); upstream.end(); }
  });
  server.on('upgrade', (req, socket, head) => {
    if (!isOwner(req)) return socket.destroy();
    const upstream = http.request(options(port, req));
    upstream.on('upgrade', (response, dest, extra) => {
      socket.write('HTTP/1.1 101 Switching Protocols\r\n');
      for (const [key, value] of Object.entries(response.headers)) socket.write(key + ': ' + value + '\r\n');
      socket.write('\r\n');
      if (extra.length) socket.write(extra);
      if (head.length) dest.write(head);
      dest.on('error', () => socket.destroy());
      socket.on('error', () => dest.destroy());
      socket.pipe(dest).pipe(socket);
    });
    upstream.on('response', response => { response.resume(); socket.destroy(); });
    upstream.on('error', () => socket.destroy());
    upstream.end();
  });
  return server;
}

function start() {
  const { BOGA_METRO_OWNER: owner, BOGA_METRO_HOST: host, BOGA_METRO_PORT: port,
    BOGA_METRO_LOCATION: location, BOGA_METRO_REVISION: revision, BOGA_METRO_BACKEND: backend } = process.env;
  if (!['mac', 'atlas'].includes(location) || !/^[a-z0-9-]+\.[a-z0-9-]+\.ts\.net$/.test(host)) {
    throw Error('Invalid Metro location or MagicDNS host.');
  }
  const local = location === 'mac';
  const origin = 'https://' + host + (local ? ':9445' : ':9443');
  const env = {
    PATH: process.env.PATH, HOME: process.env.HOME, LANG: 'en_US.UTF-8', TMPDIR: process.env.TMPDIR,
    EXPO_NO_DOTENV: '1', EXPO_OFFLINE: '1', EXPO_NO_TELEMETRY: '1', EXPO_PACKAGER_PROXY_URL: origin,
    EXPO_PUBLIC_SUPABASE_URL: 'https://preview.invalid',
    EXPO_PUBLIC_SUPABASE_ANON_KEY: 'injected-by-preview-config',
    EXPO_PUBLIC_BOGA_ATLAS: 'preview', BOGA_METRO_SERVER: '1',
    EXPO_PUBLIC_BOGA_METRO_BACKEND: backend, EXPO_PUBLIC_BOGA_METRO_REVISION: revision,
    EXPO_PUBLIC_BOGA_METRO_RUNTIME: runtime(),
  };
  const deployment = { ...metadata(env), location, host };
  if (!local) env.CI = '1';
  const server = proxy(Number(port), owner, deployment);
  server.listen(local ? 48971 : 8082, local ? '127.0.0.1' : '0.0.0.0', () => {
    console.log(`Preview • ${origin} • ${backend} • ${revision}`);
    const child = spawn('node_modules/.bin/expo', ['start', '--dev-client', '--localhost',
      '--max-workers', '2', '--port', port], { env, stdio: 'inherit' });
    for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => child.kill(signal));
    child.once('exit', code => process.exit(code ?? 1));
  });
}

if (require.main === module) start();
module.exports = { proxy };
