const { getDefaultConfig } = require('expo/metro-config');
const path = require('node:path');

const config = getDefaultConfig(__dirname);
if (process.env.EXPO_PUBLIC_BOGA_ATLAS === '1') {
  config.resolver.blockList.push(/[/\\]\.env(?:\..*)?$/);
  const file = path.join(__dirname, 'src/config/atlas-hosts.private.json');
  const next = config.resolver.resolveRequest;
  config.resolver.resolveRequest = (context, name, platform) => {
    if (name === './atlas-hosts.json' && context.originModulePath === path.join(__dirname, 'src/config/atlas-deployment.ts')) {
      return { type: 'sourceFile', filePath: file };
    }
    return (next ?? context.resolveRequest)(context, name, platform);
  };
}
if (process.env.EXPO_PUBLIC_BOGA_ATLAS === 'upgrade') {
  const fs = require('node:fs');
  const deployment = require('./atlas-upgrade.cjs')(process.env);
  const file = path.join(__dirname, 'src/config/atlas-upgrade.private.json');
  const tmp = file + '.' + process.pid;
  fs.writeFileSync(tmp, JSON.stringify({ deployment }), { flag: 'wx', mode: 0o600 });
  fs.renameSync(tmp, file);
  const next = config.resolver.resolveRequest;
  config.resolver.resolveRequest = (context, name, platform) => {
    if (name === './atlas-upgrade.json' && context.originModulePath === path.join(__dirname, 'src/config/atlas-deployment.ts')) {
      return { type: 'sourceFile', filePath: file };
    }
    return (next ?? context.resolveRequest)(context, name, platform);
  };
}
module.exports = config;
if (process.env.EXPO_PUBLIC_BOGA_METRO_BACKEND) {
  config.resolver.blockList.push(/[/\\]\.env(?:\..*)?$/);
  require('./preview-metro.cjs').attach(config, process.env);
}
