import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { compileCatalog } from './src/compiler.ts';
import { compileDumbbellPreviews } from './src/dumbbell-previews.ts';
import { compileEquipmentPreviews } from './src/equipment-previews.ts';
import { compileFacePullPreview } from './src/face-pull-preview.ts';
import { compilePlatformCartwheel } from './src/platform-cartwheel.ts';
import { parsePalette } from './src/palette.ts';
import { compileSeatedPreview } from './src/seated-preview.ts';
import { compileSquatPreview } from './src/squat-preview.ts';
import { compileUmarell } from './src/umarell.ts';
import { compileWorkoutArtwork } from './src/workout-artwork.ts';

const clipsDir = new URL('./clips/', import.meta.url);
const seatedDir = new URL('./seated/', import.meta.url);
const args = process.argv.slice(2);
const updateMobile = args[0] === '--update-mobile';
const [target, ...extra] = updateMobile ? args.slice(1) : args;
if (extra.length || target?.startsWith('-')) {
  throw new Error('Usage: npm run sprites:build -- [--update-mobile] [output-directory]');
}
const outputDir = target ? resolve(target) : fileURLToPath(new URL('../../dist/sprites/', import.meta.url));

const palette = await readFile(new URL('./palette.json', import.meta.url), 'utf8')
  .then((content) => parsePalette(JSON.parse(content)))
  .catch((error) => { throw new Error('palette.json: ' + error.message); });
const files = (await readdir(clipsDir)).filter((file) => file.endsWith('.ts')).sort();
const entries = await Promise.all(files.map(async (name) => {
  const file = 'clips/' + name;
  const { default: source } = await import(new URL(encodeURIComponent(name), clipsDir).href)
    .catch((error) => { throw new Error(file + ': ' + error.message); });
  return { file, source };
}));
const { manifest, svg, definitions } = compileCatalog(entries, palette);
const template = await readFile(new URL('./src/player.html', import.meta.url), 'utf8');
const html = template
  .replace('<!-- SPRITE_DEFS -->', () => definitions)
  .replace('<!-- SPRITE_MANIFEST -->', () => JSON.stringify(manifest).replaceAll('<', '\\u003c'));
const squat = compileSquatPreview(palette);
const seatedFiles = (await readdir(seatedDir)).filter(file => file.endsWith('.json')).sort();
const seated = await Promise.all(seatedFiles.map(async (file) => {
  const source = JSON.parse(await readFile(new URL(encodeURIComponent(file), seatedDir), 'utf8'));
  return compileSeatedPreview(file.replace(/\.json$/, '-exercise-sprites'), source, palette);
}));
const mobile = {
  'barbell-back-squat.preview.json': JSON.stringify(squat) + '\n',
  'lying-face-pull.preview.json': JSON.stringify(compileFacePullPreview(palette)) + '\n',
  ...Object.fromEntries([...compileDumbbellPreviews(palette), ...compileEquipmentPreviews(palette), ...seated].map(art =>
    [art.id + '.preview.json', JSON.stringify(art) + '\n'])),
  ...compileWorkoutArtwork(palette, squat),
  'platform-cartwheel.artwork.json': compilePlatformCartwheel(palette),
  'umarell-artwork.json': compileUmarell(),
};
const outputs = {
  'sprites.svg': svg,
  'manifest.json': JSON.stringify(manifest, null, 2) + '\n',
  'index.html': html,
  ...mobile,
};
await mkdir(outputDir, { recursive: true });
await Promise.all(Object.entries(outputs).map(([file, content]) => writeFile(join(outputDir, file), content)));
if (updateMobile) {
  const mobileDir = fileURLToPath(new URL('../../src/sprites/', import.meta.url));
  await Promise.all(Object.entries(mobile).map(([file, content]) => writeFile(join(mobileDir, file), content)));
}
console.log(`Generated ${manifest.clips.length} clips across ${manifest.viewAnglesDeg.length} views in ${outputDir}`);
