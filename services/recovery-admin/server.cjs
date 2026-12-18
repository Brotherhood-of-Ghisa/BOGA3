'use strict';
const { createServer } = require('node:http');
const { createHmac, scrypt, timingSafeEqual } = require('node:crypto');
const { promisify } = require('node:util');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { database, setting } = require('./connection.cjs');

const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
const hex = /^[a-f0-9]{64}$/;
const assets = new Map([['/', ['index.html', 'text/html']], ['/app.js', ['app.js', 'text/javascript']],
  ['/style.css', ['style.css', 'text/css']]].map(([path, [file, type]]) => [path, {type, body: readFileSync(join(__dirname, file))}]));

async function derive(password, salt) {
  return promisify(scrypt)(password, Buffer.from(salt, 'hex'), 32, {N: 131072, r: 8, p: 1, maxmem: 160 * 1024 ** 2});
}

function review(db, {actor, salt}) {
  if (!uuid.test(actor) || !hex.test(salt)) throw new Error('Missing operator binding');
  return async ({incident, action, password, ref = '', code = ''}) => {
    if (![incident, action, password, ref, code].every(x => typeof x === 'string') ||
        !uuid.test(incident) || password.length < 12 || password.length > 256 ||
        !((['review', 'wait'].includes(action) && !ref && !code) ||
          (['challenge', 'challenge_loss'].includes(action) && hex.test(ref) && !code) ||
          (['approve', 'accept_loss'].includes(action) && uuid.test(ref) && /^\d{6}$/.test(code)))) return null;
    const key = await derive(password, salt);
    const params = [actor, incident, action, ref, code];
    const signature = createHmac('sha256', key).update(params.join('|')).digest('hex');
    key.fill(0);
    const {rows} = await db.query('select boga_ops.request($1,$2,$3,$4,$5,$6) as result', [...params, signature]);
    return rows[0].result;
  };
}

function mail(db, token) {
  if (!hex.test(token)) throw new Error('Missing mail binding');
  const expected = Buffer.from('Bearer ' + token);
  return async ({action, id, claim}, auth) => {
    const got = Buffer.from(auth || '');
    if (got.length !== expected.length || !timingSafeEqual(got, expected)) return null;
    if (action === 'claim') return (await db.query('select boga_ops.claim() as item')).rows[0];
    if (action === 'ack' && uuid.test(id) && uuid.test(claim)) {
      return (await db.query('select boga_ops.ack($1,$2) as acknowledged', [id, claim])).rows[0];
    }
    return null;
  };
}

async function parse(req) {
  if (req.headers['content-type'] !== 'application/json' || req.headers['transfer-encoding'] ||
      !(Number(req.headers['content-length']) <= 2048)) return null;
  let data = '';
  req.setEncoding('utf8');
  for await (const chunk of req) data += chunk;
  try { return JSON.parse(data); } catch { return null; }
}

function service({origin, request, deliver}) {
  if (Boolean(request) === Boolean(deliver)) throw new Error('Choose one role');
  let busy = false;
  return createServer({requestTimeout: 10000, headersTimeout: 8000}, async (req, res) => {
    function reply(status, body = '{}', type = 'application/json') {
      res.writeHead(status, {
        'Content-Type': type + '; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer',
        'X-Content-Type-Options': 'nosniff', 'Strict-Transport-Security': 'max-age=31536000',
        'Content-Security-Policy': "default-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'; object-src 'none'",
      });
      res.end(body);
    }
    if (request && req.method === 'GET' && assets.has(req.url)) {
      const asset = assets.get(req.url);
      return reply(200, asset.body, asset.type);
    }
    if (req.method !== 'POST' || req.url !== (request ? '/decision' : '/delivery')) return reply(404);
    if (request && (!origin || req.headers.origin !== origin)) return reply(403);
    try {
      const input = await parse(req);
      if (!input) return reply(400);
      if (busy) return reply(429);
      busy = true;
      let result;
      try { result = await (request || deliver)(input, req.headers.authorization); }
      finally { busy = false; }
      if (!result || result.outcome === 'denied') return reply(403);
      return reply(200, JSON.stringify(result));
    } catch {
      return reply(503);
    }
  });
}

if (require.main === module) {
  const port = Number(process.env.PORT || 8080);
  if (setting('PROCESS_ROLE') === 'mail') {
    service({deliver: mail(database('mail'), setting('MAIL_TOKEN'))}).listen(port);
  } else if (setting('PROCESS_ROLE') === 'web') {
    const origin = setting('REVIEW_ORIGIN');
    if (!origin.startsWith('https://') || new URL(origin).origin !== origin) throw new Error('Invalid origin');
    service({origin, request: review(database('web'), {actor: setting('ADMIN_ID'), salt: setting('ADMIN_SALT')})}).listen(port);
  } else throw new Error('Unknown service role');
}

module.exports = { derive, review, service, mail };
