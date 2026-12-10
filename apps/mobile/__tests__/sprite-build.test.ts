import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const mobile = resolve(__dirname, '..');
const digest = (contents: Buffer) => createHash('sha256').update(contents).digest('hex');

// Standalone catalog with Kettlebell Swing and unchanged squat and phone exports.
const reference = {
  'barbell-back-squat.preview.json': '9681209b614468c27de616fb5485a868de2122d0477fc49e879074a558da402c',
  'index.html': 'f81df1365fd8b996e7e847171635fb92ca3df56265c5e57b30cdcf577f363c04',
  'manifest.json': '91b65908eaf3f01db0e58b55a564b694a544a1202687240bd77d3bf8398360aa',
  'sprites.svg': '526e48b4b15ec845565dfef99fc97234dd069154bc3a5c28163848a5ba5738cf',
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
      'barbell-back-squat.preview.json', 'kettlebell-swing.preview.json',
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
