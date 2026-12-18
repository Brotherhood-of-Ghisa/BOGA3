// Separate Apps Script time trigger. No gateway, Atlas, or review credentials.
function notifyAdministrator() {
  const mutex = LockService.getScriptLock();
  if (!mutex.tryLock(1000)) return;
  try {
    const props = PropertiesService.getScriptProperties();
    const recipient = Session.getEffectiveUser().getEmail();
    const endpoint = props.getProperty('DELIVERY_ENDPOINT');
    const review = props.getProperty('REVIEW_ORIGIN');
    const token = props.getProperty('MAIL_TOKEN');
    if (!recipient || recipient !== props.getProperty('ADMIN_EMAIL') ||
        !/^https:\/\/[a-z0-9.-]+\/delivery$/.test(endpoint) ||
        !/^https:\/\/[a-z0-9.-]+$/.test(review) || !/^[a-f0-9]{64}$/.test(token)) throw Error('Check mail binding');
    function post(input) {
      const res = UrlFetchApp.fetch(endpoint, {method: 'post', contentType: 'application/json',
        payload: JSON.stringify(input), headers: {Authorization: 'Bearer ' + token},
        followRedirects: false, muteHttpExceptions: true});
      if (res.getResponseCode() !== 200) throw Error('Delivery service unavailable');
      return JSON.parse(res.getContentText());
    }
    const item = post({action: 'claim'}).item;
    if (!item) return;
    const subjects = {risk: 'Possible data loss · emergency review', hold: 'Writer change on hold', contact: 'Atlas reachable again · still on hold',
      resolved: 'Administrator approved a writer change'};
    if (!Object.prototype.hasOwnProperty.call(subjects, item.event) ||
        ![item.incident, item.id, item.claim].every(x => /^[a-f0-9-]{36}$/.test(x))) throw Error('Invalid event');
    let warning = '';
    if (item.event === 'risk') {
      const r = item.risk;
      if (!r || r.incident !== item.incident || !/^[a-f0-9]{64}$/.test(r.checkpoint) ||
          !Number.isSafeInteger(r.lossUs) || r.lossUs <= 0 || r.lossUs > 60000000 ||
          ![r.earliestUs, r.latestUs].every(x => Number.isSafeInteger(Number(x))) ||
          Number(r.latestUs) - Number(r.earliestUs) !== r.lossUs) throw Error('Invalid risk notice');
      warning = 'Atlas has no final receipt. Frankfurt remains on hold. Up to ' + r.lossUs / 1000000 +
        ' seconds of committed changes may be missing, including workouts, Coach edits and delivery records.\n' +
        'Earliest verified cutoff ' + new Date(Number(r.earliestUs) / 1000).toISOString() +
        '\nLatest possible commit ' + new Date(Number(r.latestUs) / 1000).toISOString() +
        '\nCheckpoint ' + r.checkpoint + '\nExplicit acceptance and fresh two-factor authentication are required.\n';
    }
    const key = 'mail.' + item.id;
    const state = props.getProperty(key);
    if (state && state !== 'accepted') throw Error('Verify ambiguous send in Sent before retrying');
    if (!state) {
      if (MailApp.getRemainingDailyQuota() < 1) throw Error('Mail quota exhausted');
      props.setProperty(key, 'sending');
      MailApp.sendEmail(recipient, 'BoGa · ' + subjects[item.event],
        warning + 'Recorded at ' + new Date(item.created).toISOString() + '\n' +
        'Check current status before acting. Opening this link changes nothing.\n' +
        review + '/#' + item.incident + '\nEvent ' + item.id);
      props.setProperty(key, 'accepted');
    }
    if (!post({action: 'ack', id: item.id, claim: item.claim}).acknowledged) throw Error('Receipt pending');
    props.deleteProperty(key);
  } finally { mutex.releaseLock(); }
}
