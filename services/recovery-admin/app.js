'use strict';
const el = id => document.getElementById(id);
const incident = location.hash.slice(1);
let credential = '';
let ticket;
let report;
let timeout;
let busy = false;

function clearState() {
  credential = '';
  ticket = report = undefined;
  clearTimeout(timeout);
  el('login').reset();
  el('confirm').reset();
  el('confirm').hidden = el('report').hidden = true;
  for (const id of ['times', 'checks', 'identity']) el(id).replaceChildren();
}

function message(title, text) {
  el('title').textContent = title;
  el('title').focus();
  el('notice').textContent = text;
}

function finish(title, text) {
  clearState();
  el('login').hidden = false;
  message(title, text);
}

function date(value) {
  return value ? new Date(value).toISOString().replace('T', ' ').slice(0, 19) + ' UTC' : 'Unknown';
}

function row(group, title, value, style = '') {
  const box = document.createElement('div');
  const dt = document.createElement('dt');
  const dd = document.createElement('dd');
  dt.textContent = title;
  dd.textContent = value;
  dd.className = style;
  box.append(dt, dd);
  el(group).append(box);
}

function show(data) {
  report = data;
  const e = data.evidence;
  const emergency = e.mode === 'emergency';
  const rebuild = e.mode === 'rebuild';
  const forward = e.destination === 'frankfurt';
  const action = forward ? 'promote Frankfurt' : 'return to Atlas';
  el('login').hidden = true;
  el('actions').hidden = el('report').hidden = false;
  if (emergency) {
    const seconds = e.risk.lossUs / 1e6;
    if (!forward || !(seconds > 0 && seconds <= 60)) throw Error();
    message('Emergency activation', 'Atlas has no final receipt. Up to ' + seconds +
      ' seconds of committed changes may be missing, including workouts, Coach edits or delivery records. ' +
      (e.ready ? 'Review the exact copy before accepting this risk.' : 'Activation is blocked. Keep both sites on hold.'));
    row('times', 'Earliest verified cutoff', date(Number(e.risk.earliestUs) / 1000));
    row('times', 'Latest possible commit', date(Number(e.risk.latestUs) / 1000));
    el('risk-text').textContent = 'I accept possible loss of up to ' + seconds +
      ' seconds of changes for this incident and checkpoint ' + e.checkpoint.slice(0, 12) + '…';
  } else if (rebuild) {
    if (forward || e.ack || (e.ready && (!e.certified ||
      ![e.target, e.ledger, e.activation].every(id => /^[a-f0-9]{64}$/.test(id))))) throw Error();
    message('Return to rebuilt Atlas', e.ready
      ? 'Frankfurt and the replacement match. The original Atlas stays isolated. Review the recovery record before returning.'
      : 'Both sites must stay on hold until the replacement and recovery record are verified.');
    row('checks', 'Independent rebuild check', e.certified ? 'Passed' : 'Unverified', e.certified ? 'ok' : 'fail');
    row('identity', 'Replacement', e.target || 'Pending');
    row('identity', 'Recovery record', e.ledger || 'Pending');
    row('identity', 'Original activation', e.activation || 'Pending');
  } else message(forward ? 'Frankfurt promotion' : 'Return to Atlas', e.ready
    ? 'Both sites are held. The final copy matches. Unsynced phone edits may still be missing.'
    : 'Approval blocked. Treat unverified permission as active. Changes since the last copy may be missing. The gap is unknown.');
  row('times', 'Atlas contact before hold', date(e.lastContact));
  row('times', 'Atlas lease expiry', date(e.leaseEnd));
  row('times', rebuild ? 'Last pre-loss snapshot' : 'Atlas snapshot', date(e.sourceAt));
  row('times', 'Frankfurt copy verified', date(e.verifiedAt));
  row('times', emergency ? 'Independent isolation check' : 'Fenced copies compared', date(e.proofAt));
  if (emergency) {
    row('checks', 'Atlas isolated across restore', e.isolation ? 'Passed' : 'Unverified', e.isolation ? 'ok' : 'fail');
    row('checks', 'Risk notice', e.notified ? 'Sent' : 'Pending', e.notified ? 'ok' : 'fail');
  }
  for (const [key, name] of Object.entries({
    online: 'Fresh Atlas contact', fenced: 'Lease and hold limits', accounts: 'Five accounts and guards',
    workers: 'Workers idle', integrity: 'Matching data and counters', ack: 'Final acknowledgement',
  })) {
    if ((emergency && ['ack', 'online'].includes(key)) || (rebuild && key === 'ack')) continue;
    row('checks', name, e[key] ? 'Passed' : 'Unverified', e[key] ? 'ok' : 'fail');
  }
  for (const key of ['id', 'epoch', 'checkpoint', 'snapshot', 'receipt']) row('identity', key, e[key]);
  el('loss').hidden = !emergency;
  el('accept-loss').required = emergency;
  el('accept-loss').checked = false;
  el('prepare').textContent = emergency ? 'Review possible data loss' : 'Review decision';
  el('prepare').disabled = !e.ready;
  el('approve').textContent = emergency ? 'Accept loss risk and activate Frankfurt' : 'Approve and ' + action;
  el('direction').textContent = 'Confirm decision for epoch ' + e.epoch;
  expireAfter(60000);
}

function expireAfter(ms) {
  clearTimeout(timeout);
  timeout = setTimeout(() => finish('Review expired', 'Refresh the evidence to continue.'), ms);
}

async function submit(action, ref = '', code = '') {
  if (busy) return;
  busy = true;
  clearTimeout(timeout);
  try {
    const response = await fetch('/decision', {method: 'POST', redirect: 'error', headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({incident, password: credential, action, ref, code}), signal: AbortSignal.timeout(15000)});
    const result = await response.json();
    if (!response.ok) throw Error();
    switch (result.outcome) {
      case 'reviewed': return show(result);
      case 'issued':
        expireAfter(Math.max(0, Date.parse(result.expires) - Date.now()));
        ticket = result.nonce;
        el('actions').hidden = true;
        el('confirm').hidden = false;
        el('deadline').textContent = 'Submit a fresh code by ' + date(result.expires) + '. All checks run again.';
        el('code').focus();
        return;
      case 'approved': return finish('Decision recorded', 'Check live routing and client sync before restarting workers.');
      case 'closed': return finish('Incident closed', 'This incident no longer accepts decisions.');
      case 'held': return finish('Waiting', 'No writer change was approved. Review again when the evidence is ready.');
      default: return finish('Decision blocked', 'Sign in again to check current conditions.');
    }
  } catch {
    finish('Status unconfirmed', 'Review the incident again before taking any action.');
  } finally { busy = false; }
}

el('login').onsubmit = event => {
  event.preventDefault();
  if (busy) return;
  credential = el('password').value;
  el('login').reset();
  submit('review');
};
el('wait').onclick = () => submit('wait');
el('prepare').onclick = () => submit(report.evidence.mode === 'emergency' ? 'challenge_loss' : 'challenge', report.review);
el('confirm').onsubmit = event => {
  event.preventDefault();
  const emergency = report.evidence.mode === 'emergency';
  if (emergency && !el('accept-loss').checked) return;
  submit(emergency ? 'accept_loss' : 'approve', ticket, el('code').value);
  el('confirm').reset();
};
window.addEventListener('hashchange', () => location.reload());
window.addEventListener('pagehide', clearState);
window.addEventListener('pageshow', event => { if (event.persisted) location.reload(); });
if (!/^[a-f0-9-]{36}$/.test(incident)) {
  el('login').hidden = true;
  message('Incident link required', 'Open the link from the incident email.');
}
