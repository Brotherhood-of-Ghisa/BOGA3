// Expo runs on loopback. Tailscale Serve injects a verified login on HTTP
// and WebSocket requests. Only the host owner can reach this development tool.
const http = require('node:http');
const { spawn } = require('node:child_process');
const { runtime, metadata } = require('../preview-metro.cjs');

function options(port, request) {
  const headers = { ...request.headers };
  for (const name of Object.keys(headers)) if (name.startsWith('tailscale-')) delete headers[name];
  return { hostname: '127.0.0.1', port, path: request.url, method: request.method, headers };
}

function proxy(port, owner) {
  if (!owner) throw Error('Missing Tailscale owner.');
  const allowed = req => req.headers['tailscale-user-login'] === owner;
  const server = http.createServer((req, res) => {
    if (!allowed(req)) return res.writeHead(403).end();
    const upstream = http.request(options(port, req), response => {
      res.writeHead(response.statusCode, response.headers);
      response.pipe(res);
    });
    upstream.on('error', () => res.writeHead(502).end());
    req.pipe(upstream);
  });
  server.on('upgrade', (req, socket, head) => {
    if (!allowed(req)) return socket.destroy();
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
  metadata(env);
  if (!local) env.CI = '1';
  const server = proxy(Number(port), owner);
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
