import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { KETTLEBELL_SWING_ANIMATION, SPRITE_LIBRARIES } from '@/src/sprites/animations';

const mobile = resolve(__dirname, '..');
const digest = (contents: Buffer) => createHash('sha256').update(contents).digest('hex');

// Standalone catalog with both imported lifts and unchanged squat and phone exports.
const reference = {
  'barbell-back-squat.preview.json': '9681209b614468c27de616fb5485a868de2122d0477fc49e879074a558da402c',
  'index.html': '28e30d70019bf464d96c06330bb52219586b10a137258c29b365d48c2274bc09',
  'manifest.json': 'd436a2592a739d2c290735726f1da93dd0a0d9420cc3c8506ff2260dc96b87a7',
  'sprites.svg': '79326cf02fde189b730831720a1feef92a1a2713806c76ecb2329103ac50f3f4',
  'scrolling-phone.reaction.json': 'db099e95fa073f85138e014d2ddc78f1d7eaac5da5fdf35e982262ce7de844d0',
};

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
    const shipped = join(mobile, 'src/sprites');
    for (const asset of readdirSync(shipped).filter((file) => file.endsWith('.json'))) {
      expect({ [asset]: hashes[asset] }).toEqual({ [asset]: digest(readFileSync(join(shipped, asset))) });
    }
    expect(build('second')).toEqual(hashes);
  } finally {
    rmSync(output, { recursive: true, force: true });
  }
});
