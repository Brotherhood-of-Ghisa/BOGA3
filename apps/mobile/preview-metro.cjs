const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');

// Deliberately conservative. Include all native modules, plugins, fonts and icon
// inputs, but allow application JS and JS-only asset edits without a rebuild.
function runtime() {
  const hash = createHash('sha256');
  function add(name) {
    const file = path.join(__dirname, name);
    if (fs.statSync(file).isDirectory()) {
      for (const entry of fs.readdirSync(file).sort()) {
        if (!entry.startsWith('.')) add(name + '/' + entry);
      }
    } else {
      hash.update(name + '\0').update(fs.readFileSync(file)).update('\0');
    }
  }
  ['app.config.ts', 'package-lock.json', 'modules', 'plugins', 'assets/images/app-icons',
    'atlas-preview.cjs', 'preview-metro.cjs'].forEach(add);
  return hash.digest('hex');
}

function nativeConfig(env) {
  const mac = env.BOGA_METRO_MAC_HOST;
  const atlas = env.BOGA_METRO_ATLAS_HOST;
  const host = /^[a-z0-9-]+\.[a-z0-9-]+\.ts\.net$/;
  const key = env.BOGA_METRO_DEV_KEY || '';
  if (!host.test(mac) || !host.test(atlas) || mac === atlas ||
      !/^[a-f0-9]{40}$/.test(env.BOGA_METRO_REVISION || '')) throw Error('Invalid Preview hosts or build revision.');
  // Supabase local CLI currently supplies a legacy anon JWT.
  const legacy = key.split('.');
  const anon = legacy.length === 3 && JSON.parse(Buffer.from(legacy[1], 'base64url')).role === 'anon';
  if (!anon && !/^sb_publishable_[\w-]+$/.test(key)) throw Error('Expected the dev stack public key.');
  return { mac: 'https://' + mac + ':9445', atlas: 'https://' + atlas + ':9443',
    devUrl: 'https://' + mac + ':9444', devKey: key, runtime: runtime(), revision: env.BOGA_METRO_REVISION };
}

function metadata(env) {
  const backend = env.EXPO_PUBLIC_BOGA_METRO_BACKEND;
  const revision = env.EXPO_PUBLIC_BOGA_METRO_REVISION;
  if (!['atlas', 'dev'].includes(backend) || !/^[a-f0-9]{40}(-dirty)?$/.test(revision || '')) {
    throw Error('Expected an explicit Metro backend and Git revision.');
  }
  return { backend, revision, runtime: runtime() };
}

function attach(config, env) {
  const info = metadata(env);
  if (env.EXPO_PUBLIC_BOGA_METRO_RUNTIME !== info.runtime) throw Error('Metro runtime changed. Restart Metro.');
  const enhance = config.server.enhanceMiddleware;
  config.server.enhanceMiddleware = (middleware, server) => {
    const next = enhance ? enhance(middleware, server) : middleware;
    return (req, res, done) => {
      const url = new URL(req.url, 'http://localhost');
      if (url.pathname === '/boga-preview') {
        res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
        return res.end(JSON.stringify(info));
      }
      if (url.pathname.endsWith('.bundle') && url.searchParams.has('boga') &&
          url.searchParams.get('boga') !== [info.runtime, info.revision, info.backend].join('.')) {
        res.writeHead(409);
        return res.end('Deployment changed. Choose the server again.');
      }
      return next(req, res, done);
    };
  };
}

module.exports = { nativeConfig, runtime, metadata, attach };
