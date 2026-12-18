'use strict';
const { database, setting } = require('./connection.cjs');

async function observe(db, url, probe = fetch) {
  if (new URL(url).protocol !== 'https:') throw new Error('HTTPS required');
  const {rows: [{epoch}]} = await db.query('select boga_ops.epoch() as epoch');
  if (!epoch) return 'inactive';
  const sampled = new Date();
  let online = false;
  try {
    const res = await probe(url, {redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(6000)});
    online = res.status === 200 && (await res.text()).trim() === '{}';
  } catch { /* Absence of evidence is a failed sample. */ }
  const result = await db.query('select boga_ops.tick($1,$2,$3) as state', [epoch, sampled, online]);
  return result.rows[0].state;
}

if (require.main === module) {
  const db = database('observer');
  const url = setting('ATLAS_HEALTH');
  async function sample() {
    try { console.log(await observe(db, url)); }
    catch { console.error('Live sample unavailable'); }
    setTimeout(sample, 25000);
  }
  sample();
}

module.exports = { observe };
