import { join } from 'node:path';

import { build, type BuildOptions, type Plugin } from 'esbuild';

const MOBILE_ROOT = join(__dirname, '..', '..', '..');
export const GALLERY_ENTRY = join(__dirname, 'web', 'main.tsx');

const shim = (file: string) => join(__dirname, 'web', 'shims', file);

// What the app's sprite components import from the phone.
const SHIMS = {
  'react-native': shim('react-native.tsx'),
  'react-native-svg': shim('react-native-svg.ts'),
  'react-native-reanimated': shim('reanimated.ts'),
  'expo-router/react-navigation': shim('navigation.ts'),
};

// The routine player is the app's own. Only what it draws with is swapped, so
// that a frame keeps its pose and the gallery paints it at any scale.
const PLAYER_SEAMS: Readonly<Record<string, string>> = {
  './unified-artwork': join(__dirname, 'web', 'player-sprite-view.tsx'),
  '@/src/sprites/unified-art': join(__dirname, 'web', 'player-raster.ts'),
};

const playerSeams: Plugin = {
  name: 'player-seams',
  setup(esbuild) {
    esbuild.onResolve({ filter: /(\/unified-artwork|\/sprites\/unified-art)$/ }, ({ path, importer }) =>
      (importer.endsWith('boga-routine-player.tsx') && Object.hasOwn(PLAYER_SEAMS, path) ? { path: PLAYER_SEAMS[path] } : undefined));
  },
};

/** The gallery as one script, from the sources on disk now. */
export const bundleGallery = async (
  options: Pick<BuildOptions, 'platform' | 'format' | 'external'> & { entry?: string } = {},
): Promise<string> => {
  const { entry = GALLERY_ENTRY, platform = 'browser', format = 'iife', external } = options;
  const result = await build({
    absWorkingDir: MOBILE_ROOT,
    entryPoints: [entry],
    bundle: true,
    write: false,
    platform,
    format,
    external,
    jsx: 'automatic',
    tsconfig: join(MOBILE_ROOT, 'tsconfig.json'),
    define: { 'process.env.NODE_ENV': '"production"' },
    alias: SHIMS,
    plugins: [playerSeams],
    logLevel: 'silent',
  });
  return result.outputFiles[0].text;
};
