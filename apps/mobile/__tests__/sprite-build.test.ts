import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { KETTLEBELL_SWING_ANIMATION, SPRITE_LIBRARIES } from '@/src/sprites/animations';

import paletteFile from '../scripts/sprites/palette.json';
import { equipmentLayers } from '../scripts/sprites/src/exercise-lifts.ts';
import { parsePalette } from '../scripts/sprites/src/palette.ts';
import { toPixelPaths } from '../scripts/sprites/src/pixels.ts';
import { characterInk } from '../scripts/sprites/src/squat-preview.ts';

const mobile = resolve(__dirname, '..');
const digest = (contents: Buffer) => createHash('sha256').update(contents).digest('hex');

// Standalone catalog and the unchanged squat and phone exports.
const reference = {
  'barbell-back-squat.preview.json': '9681209b614468c27de616fb5485a868de2122d0477fc49e879074a558da402c',
  'index.html': '51245c2e700585b52bf378722d82c41bc219cba050853adfbf86a026d89a4dc2',
  'manifest.json': '0be5283b3c67a357e942681f1864fbb80a5f304a96994f0ac8e77a107b7e4f87',
  'sprites.svg': '5680871d303d3d5cfae3e5be29fde0bcbda143d2c1257a0ac158b9012fec5b70',
  'scrolling-phone.reaction.json': 'db099e95fa073f85138e014d2ddc78f1d7eaac5da5fdf35e982262ce7de844d0',
};

const mobileViews = {
  'barbell-deadlift': ['deadlift-barbell', 30],
  'dumbbell-bench-press-exercise-sprites': ['flat-dumbbell-bench', 0],
  'dumbbell-preacher-curl-exercise-sprites': ['preacher-dumbbell', 30],
  'smith-incline-bench-press-60-exercise-sprites': ['smith-incline-bench', 30],
  'pull-up': ['pull-up-bar', 90],
  'triceps-pushdown-v-bar-exercise-sprites': ['v-bar-cable', 0],
  'lu-raise': ['lu-raise-dumbbells', 90],
  plank: ['forearm-plank', 0],
  'side-plank': ['side-plank', 0],
  'landmine-press': ['landmine-barbell', 30],
} as const;

it('regenerates the standalone catalog and shipped BoGa artwork byte for byte on two clean builds', () => {
  const output = mkdtempSync(join(tmpdir(), 'boga-sprite-build-'));
  try {
    const build = (dir: string) => {
      const target = join(output, dir);
      mkdirSync(target);
      execFileSync(process.execPath, [join(mobile, 'scripts/sprites/build.mjs'), target], { cwd: output });
      return Object.fromEntries(readdirSync(target).map((file) => [file, digest(readFileSync(join(target, file)))]));
    };
    const hashes = build('first');
    expect(hashes).toMatchObject(reference);
    const selectable = SPRITE_LIBRARIES[1].animations;
    expect(Object.keys(hashes).filter(file => file.endsWith('.preview.json')).sort()).toEqual(
      selectable.map(id => `${id}.preview.json`).sort(),
    );
    for (const id of selectable.filter(id => id !== KETTLEBELL_SWING_ANIMATION)) {
      const asset = JSON.parse(readFileSync(join(output, 'first', id + '.preview.json'), 'utf8'));
      expect(asset.id).toBe(id);
      const [{ atMs, ...start }] = asset.frames;
      expect(atMs).toBe(0);
      expect(asset.frames.at(-1)).toMatchObject(start);
      expect(asset.frames.some((frame: typeof start) =>
        JSON.stringify(frame.body) !== JSON.stringify(start.body) || JSON.stringify(frame.front) !== JSON.stringify(start.front),
      )).toBe(true);
    }
    const palette = parsePalette(paletteFile);
    const preview = (id: string) => JSON.parse(readFileSync(join(output, 'first', id + '.preview.json'), 'utf8'));
    const sideHead = preview('barbell-back-squat').heads.short;
    for (const [id, [equipment, angle]] of Object.entries(mobileViews)) {
      const asset = preview(id);
      const layers = equipmentLayers(equipment, 0, angle);
      expect(asset.viewAngle).toBe(angle);
      expect(asset.frames[0].body).toEqual(toPixelPaths(layers.back, shape =>
        shape.garment === 'shoe' ? palette[shape.role] : characterInk(palette, shape)));
      if (angle > 0 || id === 'side-plank') expect(asset.adornments.heads.short).not.toEqual(sideHead);
      if (id === 'plank' || id === 'side-plank') {
        expect(asset.frames[0].headTilt).toBe(90);
        expect(asset.frames[0].head).toEqual([layers.head.x - 69, layers.head.y - 83]);
      }
    }
    const shipped = join(mobile, 'src/sprites');
    for (const asset of readdirSync(shipped).filter((file) => file.endsWith('.json'))) {
      expect({ [asset]: hashes[asset] }).toEqual({ [asset]: digest(readFileSync(join(shipped, asset))) });
    }
    expect(build('second')).toEqual(hashes);
  } finally {
    rmSync(output, { recursive: true, force: true });
  }
});
