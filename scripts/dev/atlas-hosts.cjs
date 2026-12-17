// Keep the operator's public hostnames out of the public source repository.
// Bundle only these three validated host fields, never the recovery file.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
module.exports = function readHosts() {
  const file = path.join(os.homedir(), '.config/boga/atlas-test/hosts.json');
  const stat = fs.lstatSync(file);
  if (!stat.isFile() || stat.uid !== process.getuid() || (stat.mode & 0o077)) throw Error('Private hosts file required');
  const hosts = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (Object.keys(hosts).sort().join(',') !== 'lan,public,standby'
    || !Object.values(hosts).every(value => typeof value === 'string')
    || !/^192\.168\.\d{1,3}\.\d{1,3}$/.test(hosts.lan) || hosts.lan.split('.').some(n => +n > 255 || String(+n) !== n)
    || !/^[a-z0-9-]+\.[a-z0-9-]+\.ts\.net$/.test(hosts.public)
    || !/^[a-z0-9]{20}\.supabase\.co$/.test(hosts.standby)) throw Error('Invalid Atlas hosts');
  return hosts;
};
module.exports.install = () => {
  const hosts = module.exports();
  const file = path.resolve(__dirname, '../../apps/mobile/src/config/atlas-hosts.private.json');
  const tmp = file + '.' + process.pid;
  fs.writeFileSync(tmp, JSON.stringify(hosts), { mode: 0o600, flag: 'wx' });
  fs.renameSync(tmp, file);
  return hosts;
};
if (require.main === module) console.log('http://' + module.exports.install().lan + ':48931');
