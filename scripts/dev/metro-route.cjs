const fs = require('node:fs');

function check(state, host, port, target) {
  if (state === null) return; // No Serve configuration yet.
  const name = host + ':' + port;
  if (state.AllowFunnel?.[name]) throw Error('Refusing to change a public Funnel.');
  const handlers = state.Web?.[name]?.Handlers;
  if (!state.TCP?.[port] && !handlers) return;
  if (!handlers || Object.keys(handlers).length !== 1 || handlers['/']?.Proxy !== target) {
    throw Error('Tailscale port ' + port + ' is already assigned to another service.');
  }
}
if (require.main === module) check(JSON.parse(fs.readFileSync(0, 'utf8')), ...process.argv.slice(2));
module.exports = check;
