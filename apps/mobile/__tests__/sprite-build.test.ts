import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const mobile = resolve(__dirname, '..');
const digest = (contents: Buffer) => createHash('sha256').update(contents).digest('hex');

// Standalone exercise-sprites bb00c1d and the mobile phone export from BoGa 36df7b6f.
const reference = {
  'barbell-back-squat.preview.json': '9681209b614468c27de616fb5485a868de2122d0477fc49e879074a558da402c',
  'index.html': '7f3735b7876e322d133e1910c412b2cfbf6bca1e13af5ce2ee8f2680f250581d',
  'manifest.json': '6e393b28464b8d6066d481615efa5552220260416d5433da73b63bb05b834b76',
  'sprites.svg': '6c0f156ff0bcebb236245dfa9c0b86e79cf7d809e6a3c6c263becb83aaabc018',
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
    expect(Object.keys(hashes).filter((file) => file.endsWith('.preview.json'))).toEqual(['barbell-back-squat.preview.json']);
    const shipped = join(mobile, 'src/sprites');
    for (const asset of readdirSync(shipped).filter((file) => file.endsWith('.json'))) {
      expect({ [asset]: hashes[asset] }).toEqual({ [asset]: digest(readFileSync(join(shipped, asset))) });
    }
    expect(build('second')).toEqual(hashes);
  } finally {
    rmSync(output, { recursive: true, force: true });
  }
});
