// Metro runs this before bundling. Pin the exact bundle, HTTPS origins and
// publishable keys together without publishing private deployment names.
const { createHash } = require('node:crypto');
const digest = '90e9ea3beefa9a633d878b0f4754b1194da2c3eab9985fc0ddc572199b721487';

module.exports = function approvedUpgrade(env) {
  const { IOS_BUNDLE_ID: application, EXPO_PUBLIC_SUPABASE_URL: primary,
    BOGA_STANDBY_URL: standby, EXPO_PUBLIC_SUPABASE_ANON_KEY: primaryKey,
    EXPO_PUBLIC_BOGA_RECOVERY_KEY: standbyKey, BOGA_COACH_ISSUER: issuer,
    BOGA_COACH_PUBLISHABLE_KEY: issuerKey } = env;
  const fields = [application, primary, standby, primaryKey, standbyKey, issuer, issuerKey];
  if (env.EXPO_PUBLIC_BOGA_RECOVERY !== '1' || env.EXPO_PUBLIC_BOGA_RECOVERY_OWNER ||
      createHash('sha256').update(JSON.stringify(fields)).digest('hex') !== digest) {
    throw Error('This release does not match the approved BoGa deployment.');
  }
  return { applications: [application], primary, standby, primaryKey, standbyKey, issuer, issuerKey };
};
