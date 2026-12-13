import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { parseArgs } from 'node:util';

import { MAX_SPRITE_SCALE } from '../../../src/sprites/raster-canvas';
import { ALL_CLIP_IDS, DEFAULT_CLIP_IDS } from './catalogue';
import { exportStrips } from './export';
import { galleryUrls, startGallery } from './server';

export const USAGE = `npm run sprites:gallery -- [options]

Serves the BoGa sprites player on the LAN:
  --port <n>            port (default 4178)

Or writes PNG strips instead, with any of:
  --export              every lift, reaction, idle clip and long-idle stage once
  --all                 every clip
  --clip <id>           one clip, e.g. bench/rep (repeatable)
  --transition <spec>   from..to or from@frame..to, e.g. bench/rep@12..fist-pump (repeatable)
  --scales <list>       default 1,4
  --floor               draw the floor line
  --background <hex>    default #f4f2ee
  --out <dir>           default artifacts/sprites-gallery`;

const parse = (args: string[]) => parseArgs({
  args,
  options: {
    port: { type: 'string', default: '4178' },
    export: { type: 'boolean', default: false },
    all: { type: 'boolean', default: false },
    clip: { type: 'string', multiple: true, default: [] },
    transition: { type: 'string', multiple: true, default: [] },
    scales: { type: 'string', default: '1,4' },
    floor: { type: 'boolean', default: false },
    background: { type: 'string', default: '#f4f2ee' },
    out: { type: 'string', default: join(__dirname, '..', '..', '..', 'artifacts', 'sprites-gallery') },
    help: { type: 'boolean', default: false },
  },
}).values;

const wholeIn = (value: string, min: number, max: number, name: string): number => {
  const number = Number(value);
  if (!Number.isInteger(number) || number < min || number > max) throw new Error(`${name} is a whole number from ${min} to ${max}, not "${value}".`);
  return number;
};

const exportFrom = (values: ReturnType<typeof parse>): string[] => {
  const { clip, transition, floor, background, out } = values;
  if (!/^#[0-9a-f]{6}$/i.test(background)) throw new Error(`--background is #rrggbb, not "${background}".`);
  const scales = values.scales.split(',').map((scale) => wholeIn(scale, 1, MAX_SPRITE_SCALE, '--scales'));
  const set = values.all ? ALL_CLIP_IDS : values.export ? DEFAULT_CLIP_IDS : [];
  return exportStrips({ clips: [...set, ...clip], transitions: transition, scales, floor, background, outDir: out });
};

/** The command: writes strips and returns, or returns the running server. */
export const runGallery = async (args: string[], log: (line: string) => void): Promise<Server | null> => {
  const values = parse(args);
  if (values.help) {
    log(USAGE);
    return null;
  }
  if (values.export || values.all || values.clip.length > 0 || values.transition.length > 0) {
    const paths = exportFrom(values);
    log(`Wrote ${paths.length} strips to ${values.out}`);
    return null;
  }
  const server = await startGallery(wholeIn(values.port, 0, 65535, '--port'));
  log(`BoGa sprites gallery (Ctrl-C to stop):\n  ${galleryUrls((server.address() as AddressInfo).port).join('\n  ')}`);
  return server;
};
