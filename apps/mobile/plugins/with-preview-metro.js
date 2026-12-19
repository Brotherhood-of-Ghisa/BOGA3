// The Expo launcher accepts arbitrary URLs. This profile instead starts RN
// only after the user chooses a source from the signed application's list.
const { withAppDelegate, withPodfile, withXcodeProject } = require('expo/config-plugins');
const fs = require('node:fs');
const path = require('node:path');

function replace(source, pattern, value) {
  if (!pattern.test(source)) throw Error('Review Preview launcher against the current Expo iOS template.');
  return source.replace(pattern, value);
}

module.exports = function withPreviewMetro(config) {
  config.ios.infoPlist.BogaMetro = config.extra.metro;
  withPodfile(config, mod => {
    mod.modResults.contents = replace(mod.modResults.contents, /^  use_expo_modules!$/m,
      "  use_expo_modules!(exclude: ['expo-dev-client', 'expo-dev-launcher', 'expo-dev-menu'])");
    return mod;
  });
  withXcodeProject(config, mod => {
    const phases = Object.values(mod.modResults.hash.project.objects.PBXShellScriptBuildPhase);
    const phase = phases.find(row => row.shellScript?.includes('export SKIP_BUNDLING=1'));
    if (!phase) throw Error('Missing React Native bundle phase.');
    // Only the bundling script runs in release mode. The app retains Debug
    // networking and Fast Refresh when a Metro URL is explicitly selected.
    phase.shellScript = phase.shellScript.replace('export SKIP_BUNDLING=1', 'export CONFIGURATION=Release');
    return mod;
  });
  return withAppDelegate(config, mod => {
    const delegate = mod.modResults;
    delegate.contents = replace(delegate.contents, /override func bundleURL\(\) -> URL\? \{[^}]*\}/,
      'override func bundleURL() -> URL? { PreviewSource.selectedURL }');
    const file = path.join(path.dirname(delegate.path), 'SceneDelegate.swift');
    fs.copyFileSync(path.join(__dirname, 'PreviewScene.swift'), file);
    return mod;
  });
};
