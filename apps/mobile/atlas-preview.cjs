// Local EAS builds receive these six public fields from the private release
// inventory. Never accept a routing response or a QR code as configuration.
const { createHash } = require('node:crypto');
const approved = '8c68c7344088c8a9002fb835e0d153c9d9e0b1a7a302a63e306ce8729c942629';

module.exports = function preview(env) {
  const fields = JSON.parse(env.BOGA_PREVIEW_PAIR || 'null');
  const batch = env.BOGA_PREVIEW_BATCH;
  if (env.APP_ENV !== 'atlas-preview' || env.IOS_BUNDLE_ID !== 'com.phano.boga3.dev' ||
      env.APP_NAME !== 'Boga3 Preview' || env.EXPO_PUBLIC_BOGA_ATLAS !== 'preview' ||
      (env.EAS_BUILD_PROFILE && env.EAS_BUILD_PROFILE !== (env.BOGA_METRO_HYBRID === '1' ? 'preview-metro' : 'preview-atlas')) ||
      (env.EAS_BUILD_PLATFORM && env.EAS_BUILD_PLATFORM !== 'ios') ||
      env.EXPO_PUBLIC_SUPABASE_URL !== 'https://preview.invalid' ||
      env.EXPO_PUBLIC_SUPABASE_ANON_KEY !== 'injected-by-preview-config' ||
      env.EXPO_PUBLIC_BOGA_RECOVERY || env.EXPO_PUBLIC_BOGA_RECOVERY_KEY || env.EXPO_PUBLIC_BOGA_RECOVERY_OWNER ||
      env.EXPO_PUBLIC_USE_RN_FETCH || env.BOGA_COACH_ISSUER || env.BOGA_COACH_PUBLISHABLE_KEY || env.EXPO_PUBLIC_BOGA_AGENT_CONNECT_URL ||
      typeof batch !== 'string' || !/^[a-f0-9]{32}$/.test(batch) ||
      createHash('sha256').update(JSON.stringify(fields)).digest('hex') !== approved) {
    throw Error('Unapproved Boga3 Preview release configuration.');
  }
  const [primary, standby, primaryKey, standbyKey, authOrigin, authKey] = fields;
  return { primary, standby, primaryKey, standbyKey, authOrigin, authKey, batch };
};
