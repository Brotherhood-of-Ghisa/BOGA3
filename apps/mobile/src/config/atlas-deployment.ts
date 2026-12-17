import upgrade from './atlas-upgrade.json';
import hosts from './atlas-hosts.json';
import { DEV_BUNDLE_ID } from '@/src/utils/isDevMode';

// Build admission is separate from routing. Adding a destination is a source
// change, never an instruction from the network, a QR code or a public flag.
export const ATLAS_DEPLOYMENT = {
  applications: [DEV_BUNDLE_ID] as readonly string[],
  fixed: `http://${hosts.lan}:48931`,
  primary: new RegExp('^https://' + hosts.public.replaceAll('.', '\\.') + ':8443/mobile/[a-z0-9_-]{40}$'),
  standby: `https://${hosts.standby}`,
  reservedHosts: [hosts.lan, hosts.public, hosts.standby],
  synthetic: true,
  email: 'atlas-owner@example.com',
} as const;

// A separate, source-reviewed destination is required to reuse an existing
// installation's data. No pilot URL or environment flag alone can enable it.
export type UpgradeTarget = {
  applications: readonly string[];
  primary: string;
  standby: string;
  primaryKey: string;
  standbyKey: string;
  issuer: string;
  issuerKey: string;
};

export const ATLAS_UPGRADE: UpgradeTarget | null = upgrade.deployment;
