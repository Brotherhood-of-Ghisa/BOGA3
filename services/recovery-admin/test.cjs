'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {runInNewContext} = require('node:vm');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const {randomUUID, createHmac} = require('node:crypto');
const {review, derive, service, mail} = require('./server.cjs');
const {observe} = require('./observer.cjs');

const origin = 'https://recovery.invalid';
const token = '7'.repeat(64);
const incident = randomUUID();

test('the alert link cannot execute an action or expose a credential', async t => {
  const calls = [];
  const app = service({origin, request: input => { calls.push(input); return {outcome:'held'}; }});
  await new Promise(resolve => app.listen(0, '127.0.0.1', resolve));
  t.after(() => app.close());
  const url = 'http://127.0.0.1:' + app.address().port;
  const page = await fetch(url + '/#' + incident);
  assert.equal(page.status, 200);
  assert.equal(page.headers.get('cache-control'), 'no-store');
  assert.match(page.headers.get('content-security-policy'), /frame-ancestors 'none'/);
  assert.equal((await fetch(url + '/decision?approve=true')).status, 404);
  function send(headers, body = '{}') {
    return fetch(url + '/decision', {headers, method: 'POST', body});
  }
  const json = {'Content-Type':'application/json'};
  assert.equal((await send(json)).status, 403);
  assert.equal((await send({...json, origin:'https://other.invalid'})).status, 403);
  assert.equal((await send({origin})).status, 400);
  assert.equal((await send({...json, origin}, ' '.repeat(2100))).status, 400);
  assert.deepEqual(calls, []);
  assert.equal((await send({...json, origin}, '{"action":"wait"}')).status, 200);
  assert.deepEqual(calls, [{action:'wait'}]);
});

test('server binds the operator, action, nonce, incident and code without forwarding the password', async () => {
  const actor = randomUUID();
  const password = randomUUID();
  const input = {actor:randomUUID(), action:'approve', password, incident, ref:randomUUID(), code:'003456'};
  const calls = [];
  const request = review({query(sql, args) {
    calls.push({sql,args});
    return {rows:[{result:{outcome:'denied'}}]};
  }}, {actor, salt:token});
  for (const bad of [{ref:''},{ref:token},{action:'promote'},{code:3456},{code:'12345'},{incident:1},{password:''}]) {
    assert.equal(await request({...input, ...bad}), null);
  }
  assert.equal((await request(input)).outcome,'denied');
  assert.equal(calls.length, 1);
  assert(!JSON.stringify(calls).includes(password));
  const args = [actor, incident, 'approve', input.ref, input.code];
  const mac = createHmac('sha256', await derive(password, token)).update(args.join('|')).digest('hex');
  assert.deepEqual(calls[0].args, [...args, mac]);
});

test('an unavailable observer, invalid response or redirect never authorizes a switch', async () => {
  const seen = [];
  const db = {query(sql,args) {
    if (!args) return {rows:[{epoch:'8'}]};
    assert.match(sql,/boga_ops.tick/);
    assert.equal(args[0],'8');
    assert(args[1] instanceof Date);
    seen.push(args[2]);
    return {rows:[{state:'hold'}]};
  }};
  for (const body of [null, 'portal', '{}']) {
    assert.equal(await observe(db, origin, (_, options) => {
      assert.equal(options.redirect,'error');
      if (body === null) throw Error();
      return new Response(body);
    }), 'hold');
  }
  assert.deepEqual(seen,[false,false,true]);
});

test('a mail credential cannot invoke the decision endpoint', async () => {
  const deliver = mail({query() { throw Error('unexpected SQL'); }}, token);
  assert.equal(await deliver({action:'claim'}, 'Bearer wrong'), null);
  assert.equal(await deliver({action:'approve'}, 'Bearer '+token), null);
  assert.throws(() => service({deliver, request:()=>{}}));
});

function mailbox() {
  const props = new Map(Object.entries({MAIL_TOKEN:token, ADMIN_EMAIL:'admin@example.invalid',
    DELIVERY_ENDPOINT:'https://delivery.invalid/delivery', REVIEW_ORIGIN:origin}));
  const messages = [];
  const model = {quota:0, failAck:false, ambiguous:false, messages, props};
  const item = {incident, id:randomUUID(), claim:randomUUID(), event:'hold',created:new Date().toISOString()};
  model.item = item;
  const runtime = {
    Session:{getEffectiveUser:()=>({getEmail:()=> 'admin@example.invalid'})},
    PropertiesService:{getScriptProperties:()=>({getProperty:k=>props.get(k),
      setProperty:(k,v)=>props.set(k,v), deleteProperty:k=>props.delete(k)})},
    LockService:{getScriptLock:()=>({tryLock:()=>true, releaseLock(){}})},
    MailApp:{getRemainingDailyQuota:()=>model.quota,sendEmail(...args){
      messages.push(args);
      if (model.ambiguous) throw Error('unknown');
    }},
    UrlFetchApp:{fetch(url, opts){
      assert.equal(opts.followRedirects,false);
      assert.equal(opts.headers.Authorization,'Bearer '+token);
      const body = JSON.parse(opts.payload);
      if (body.action==='ack' && model.failAck) throw Error('lost reply');
      if (body.action==='ack') model.item = null;
      return {getResponseCode:()=>200, getContentText:()=>JSON.stringify({item:model.item, acknowledged:true})};
    }},
  };
  runInNewContext(readFileSync(join(__dirname,'notify.gs'),'utf8'),runtime);
  model.send = runtime.notifyAdministrator;
  return model;
}

test('quota outage, recovery, lost acknowledgement and duplicate poll produce one alert', () => {
  const m = mailbox();
  assert.throws(m.send,/quota/);
  assert.equal(m.messages.length,0);
  m.quota = 1;
  m.failAck = true;
  assert.throws(m.send,/lost reply/);
  m.failAck = false;
  m.send();
  m.send();
  assert.equal(m.messages.length,1);
  assert(m.messages[0][2].includes(origin+'/#'+incident));
  assert(!JSON.stringify(m.messages).includes(token));
});

test('ambiguous provider result stops blind retries and wrong recipient is rejected', () => {
  const m = mailbox();
  m.quota = 1;
  m.ambiguous = true;
  assert.throws(m.send,/unknown/);
  assert.throws(m.send,/ambiguous/);
  m.props.set('ADMIN_EMAIL','other@example.invalid');
  assert.throws(m.send,/binding/);
  assert.equal(m.messages.length,1);
});

test('a missing controller reply discards the connection and never retries the operation', async () => {
  const releases = [];
  let calls = 0;
  const db = require('./connection.cjs').bounded({connect:async () => ({
    query:async () => {
      if (++calls === 1) throw Error('Query read timeout');
      return {rows:[{epoch:null}]};
    },
    release:discard => releases.push(discard),
  })});
  await assert.rejects(db.query('decision'), /timeout/);
  assert.equal(calls,1);
  assert.equal(await observe(db,origin),'inactive');
  assert.deepEqual(releases,[true,false]);
});

test('emergency challenge and acceptance carry separate password proofs and require six digits', async () => {
  const calls = [];
  const actor = randomUUID();
  const request = review({query(sql,args) {
    calls.push(args);
    return {rows:[{result:{outcome:'blocked'}}]};
  }}, {actor,salt:token});
  const base = {password:randomUUID(), incident};
  const submission = {...base, action:'accept_loss', ref:randomUUID()};
  assert.equal(await request(submission),null);
  assert.equal(await request({...submission, code:'12'}),null);
  assert.equal(await request({...submission, code:'123456', ref:token}),null);
  await request({...base, action:'challenge_loss', ref:token});
  await request({...submission, code:'012345'});
  assert.deepEqual(calls.map(a => a[2]), ['challenge_loss','accept_loss']);
  const key = await derive(base.password,token);
  for (const args of calls) assert.equal(args[5],createHmac('sha256',key).update(args.slice(0,5).join('|')).digest('hex'));
});

test('only an incident-bound, bounded exposure goes into the verified risk email', () => {
  const m = mailbox();
  m.quota = 1;
  m.item.event = 'risk';
  const risk = {incident,checkpoint:'a'.repeat(64),lossUs:60_000_000,earliestUs:'1800000000000000',latestUs:'1800000060000000'};
  for (const bad of [{incident:randomUUID()},{lossUs:60_000_001},{latestUs:'1'},{checkpoint:'no'}]) {
    m.item.risk = {...risk,...bad};
    assert.throws(m.send,/Invalid risk/);
  }
  assert.equal(m.messages.length,0);
  m.item.risk = risk;
  m.send();
  m.send();
  assert.equal(m.messages.length,1);
  const [recipient,subject,body] = m.messages[0];
  assert.equal(recipient,'admin@example.invalid');
  assert.match(subject,/Possible data loss/);
  assert.match(body,/60 seconds/);
  assert.match(body,/two-factor/);
  assert(body.includes(risk.checkpoint) && body.includes(incident));
});

test('a replacement needs independent proof and never claims a final receipt', () => {
  const nodes = new Map();
  function element() {
    return {children: [], append(...more) {this.children.push(...more);}, focus() {}};
  }
  function getElementById(id) {
    if (!nodes.has(id)) nodes.set(id,element());
    return nodes.get(id);
  }
  const context = {location: {hash:'#'+incident}, window:{addEventListener() {}},
    document:{getElementById, createElement:element}, clearTimeout() {}, setTimeout() {}};
  runInNewContext(readFileSync(join(__dirname,'app.js'),'utf8'),context);
  const proof = {mode:'rebuild', destination:'atlas', ack:false, target:'a'.repeat(64),
    ledger:'b'.repeat(64), activation:'c'.repeat(64)};
  const show = patch => context.show({evidence:{...proof,...patch}});
  show({ready:false});
  assert.equal(getElementById('prepare').disabled,true);
  assert.throws(() => show({ready:true,certified:false}));
  assert.throws(() => show({ready:true,certified:true,ledger:''}));
  assert.throws(() => show({ready:true,certified:true,ack:true}));
  show({ready:true,certified:true});
  assert.equal(getElementById('prepare').disabled,false);
  assert.equal(getElementById('loss').hidden,true);
  assert.equal(getElementById('title').textContent,'Return to rebuilt Atlas');
  assert.doesNotMatch(JSON.stringify(getElementById('checks')), /Final acknowledgement/);
});
