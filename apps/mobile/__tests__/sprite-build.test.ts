import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const mobile = resolve(__dirname, '..');
const digest = (contents: Buffer) => createHash('sha256').update(contents).digest('hex');

// Standalone catalog with Lying Face Pull and the original mobile exports.
const reference = {
  'barbell-back-squat.preview.json': '9681209b614468c27de616fb5485a868de2122d0477fc49e879074a558da402c',
  'index.html': '08f8c799d1fd6f4ee10f3ddbef9a752a772b81b367607f7be09ff7b850f33a5b',
  'manifest.json': 'de4afcade419d9808e0ea25f549479d5cf39a42e64de2070cbf6aab091e58d14',
  'sprites.svg': 'db176599bb0e1ca7c8f6ef9cfb62f88df34c94941b035f929669b1726aed6fbd',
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
    expect(Object.keys(hashes).filter((file) => file.endsWith('.preview.json'))).toEqual([
      'barbell-back-squat.preview.json', 'lying-face-pull.preview.json',
    ]);
    const shipped = join(mobile, 'src/sprites');
    for (const asset of readdirSync(shipped).filter((file) => file.endsWith('.json'))) {
      expect({ [asset]: hashes[asset] }).toEqual({ [asset]: digest(readFileSync(join(shipped, asset))) });
    }
    expect(build('second')).toEqual(hashes);
  } finally {
    rmSync(output, { recursive: true, force: true });
  }
});
