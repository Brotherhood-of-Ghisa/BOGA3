/** @jest-environment ./jest.node-environment.js */
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { get, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inflateSync } from 'node:zlib';

import { createElement, type ComponentType } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { bundleGallery } from '../scripts/sprites/gallery/bundle';
import { DEFAULT_CLIP_IDS } from '../scripts/sprites/gallery/catalogue';
import { stripName } from '../scripts/sprites/gallery/export';
import { runGallery } from '../scripts/sprites/gallery/run';
import { galleryUrls, startGallery } from '../scripts/sprites/gallery/server';
import { SPRITE_LIBRARIES } from '@/src/sprites/animations';
import { DEFAULT_SPRITE_CHARACTER, type SpriteCharacter } from '@/src/sprites/character';
import { cardClipId, clipById } from '@/src/sprites/clips';
import { COMPLETION_CLIPS } from '@/src/sprites/completion-clips';
import { IDLE_CLIP_IDS, STANDING_CLIP_ID } from '@/src/sprites/idle-clips';
import { CARD_MOODS } from '@/src/sprites/lift-clips';
import { LONG_IDLE_CLIPS } from '@/src/sprites/long-idle';
import { buildRamps } from '@/src/sprites/palette';
import { drawPose } from '@/src/sprites/raster';
import { reactionPickers } from '@/src/sprites/reactions';
import type { Keyframe } from '@/src/sprites/rig';
import { clipSegment, routine } from '@/src/sprites/routine';
import { SHOWCASE_LIFTS } from '@/src/sprites/showcase';

const lookOf = ({ hairStyle, accessory }: SpriteCharacter, floor: boolean) => ({ hairStyle, accessory, floor });

/** What a canvas should be given to paint a keyframe at a scale: the frame's runs, then its overlay. */
function expected({ pose, fx }: Keyframe, scale: number, character = DEFAULT_SPRITE_CHARACTER, floor = false): string[] {
  const ramps = buildRamps(character);
  const frame = drawPose(pose, fx, lookOf(character, floor), scale);
  return [
    ...frame.pixels.map(({ x, y, w, m, l }) => `${x},${y},${w},${ramps[m][l]},1`),
    ...frame.overlay.map(({ x, y, colour, alpha }) => `${x},${y},1,${colour},${alpha}`),
  ];
}

/** The built player on a headless renderer whose canvases record what is painted on them. */
async function renderGallery() {
  const code = await bundleGallery({
    entry: join(__dirname, '..', 'scripts', 'sprites', 'gallery', 'web', 'app.tsx'),
    platform: 'node', format: 'cjs', external: ['react', 'react/jsx-runtime'],
  });
  const built = { exports: {} as { GalleryApp: ComponentType } };
  new Function('require', 'module', 'exports', code)(require, built, built.exports);
  const canvases = new Map<number, string[]>();
  const createNodeMock = ({ type, props }: { type: unknown; props: unknown }) => {
    if (type !== 'canvas') return null;
    const painted: string[] = [];
    canvases.set((props as { 'data-scale': number })['data-scale'], painted);
    const context = {
      fillStyle: '', globalAlpha: 1,
      clearRect: () => { painted.length = 0; },
      fillRect: (x: number, y: number, w: number) => { painted.push(`${x},${y},${w},${context.fillStyle},${context.globalAlpha}`); },
    };
    return { getContext: () => context };
  };
  let renderer!: ReactTestRenderer;
  act(() => { renderer = create(createElement(built.exports.GalleryApp), { createNodeMock }); });
  const host = (id: string) => renderer.root.find((node) => typeof node.type === 'string' && node.props['data-testid'] === id);
  return {
    painted: (scale: number) => canvases.get(scale),
    press: (id: string) => act(() => { host(id).props.onClick(); }),
    type: (id: string, value: string) => act(() => { host(id).props.onChange({ target: { value } }); }),
    shown: () => host('shown').children.join(''),
    unmount: () => act(() => renderer.unmount()),
  };
}

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

describe('the built player', () => {
  const lift = SHOWCASE_LIFTS[0];

  it('plays a rep into a set reaction from the frame on screen, as the routine does', async () => {
    const gallery = await renderGallery();
    gallery.press('speed-0');
    gallery.press('scale-0');
    gallery.press('play-reps');
    const waiting = clipSegment(cardClipId(lift, 'waiting'), 1, lift).keyframes[0];
    const reps = routine(waiting, [clipSegment(cardClipId(lift, 'rep'), 3, lift)]).frames;
    for (let step = 0; step < 5; step += 1) gallery.press('step');
    expect(gallery.painted(4)).toEqual(expected(reps[5], 4));
    expect(gallery.painted(1)).toEqual(expected(reps[5], 1));

    gallery.press('state-set:pr');
    const reaction = routine(reps[5], [clipSegment(cardClipId(lift, 'pr'), 1, lift)]).frames;
    expect(gallery.shown()).toBe(`bridge → ${lift}/pr · 1/${reaction.length}`);
    // The player moves on as soon as a one-shot reaches its last frame.
    for (const keyframe of reaction.slice(0, -1)) {
      expect(gallery.painted(4)).toEqual(expected(keyframe, 4));
      gallery.press('step');
    }
    gallery.unmount();
  });

  it('runs at the chosen speed, resolution, floor and look', async () => {
    const gallery = await renderGallery();
    const waiting = clipSegment(cardClipId(lift, 'waiting'), 1, lift).keyframes;
    const planned = routine(null, [{ clip: cardClipId(lift, 'waiting'), keyframes: waiting, loop: false, still: 0 }]).frames;
    gallery.press('speed-0.5');
    act(() => { jest.advanceTimersByTime(1000 / 6); });
    expect(gallery.shown()).toContain(` · 2/${planned.length}`);
    gallery.press('speed-0');
    gallery.press('scale-8');
    gallery.press('floor');
    gallery.press('hair-style-ponytail');
    gallery.press('accessory-cap');
    gallery.press('top-#1ee3a0');
    gallery.type('skin-custom', '#336699');
    gallery.type('reps', '2');
    const character = {
      ...DEFAULT_SPRITE_CHARACTER, hairStyle: 'ponytail', accessory: 'cap', top: '#1ee3a0', skin: '#336699',
    } as const;
    expect(gallery.painted(8)).toEqual(expected(planned[1], 8, character, true));
    gallery.press('character-reset');
    expect(gallery.painted(8)).toEqual(expected(planned[1], 8, DEFAULT_SPRITE_CHARACTER, true));
    gallery.unmount();
  });

  it('bridges one standalone clip into the next with nothing in hand', async () => {
    const gallery = await renderGallery();
    gallery.press('speed-0');
    gallery.press('lift-none');
    gallery.press('clip-slump');
    for (let step = 0; step < 4; step += 1) gallery.press('step');
    const slump = routine(clipById('sunglasses').keyframes[0], [clipSegment('slump')]).frames;
    expect(gallery.painted(4)).toEqual(expected(slump[4], 4));
    gallery.press('clip-fist-pump');
    const pump = routine(slump[4], [clipSegment('fist-pump')]).frames;
    for (const keyframe of pump.slice(0, 6)) {
      expect(gallery.painted(4)).toEqual(expected(keyframe, 4));
      gallery.press('step');
    }
    gallery.unmount();
  });
});

/** Reads back a PNG written with 8-bit RGBA and unfiltered rows. */
function decodePng(png: Buffer) {
  expect(png.subarray(1, 4).toString('ascii')).toBe('PNG');
  const data: Buffer[] = [];
  let size = { width: 0, height: 0 };
  for (let at = 8; at < png.length; at += png.readUInt32BE(at) + 12) {
    const type = png.subarray(at + 4, at + 8).toString('ascii');
    const body = png.subarray(at + 8, at + 8 + png.readUInt32BE(at));
    if (type === 'IHDR') size = { width: body.readUInt32BE(0), height: body.readUInt32BE(4) };
    if (type === 'IDAT') data.push(body);
  }
  const rows = inflateSync(Buffer.concat(data));
  const pixel = (x: number, y: number) => {
    const at = y * (size.width * 4 + 1) + 1 + x * 4;
    return [...rows.subarray(at, at + 4)];
  };
  return { ...size, pixel };
}

const rgb = (hex: string) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16));

/** A strip's pixels, painted here from the frames' runs and overlay over the background. */
function composed(keyframes: readonly Keyframe[], scale: number, background: string) {
  const size = 32 * scale;
  const ramps = buildRamps(DEFAULT_SPRITE_CHARACTER);
  const pixels = Array.from({ length: size }, () => Array.from({ length: size * keyframes.length }, () => rgb(background)));
  keyframes.forEach(({ pose, fx }, index) => {
    const frame = drawPose(pose, fx, lookOf(DEFAULT_SPRITE_CHARACTER, false), scale);
    for (const { x, y, w, m, l } of frame.pixels) {
      for (let column = x; column < x + w; column += 1) pixels[y][index * size + column] = rgb(ramps[m][l]);
    }
    for (const { x, y, colour, alpha } of frame.overlay) {
      const under = pixels[y][index * size + x];
      pixels[y][index * size + x] = rgb(colour).map((value, i) => Math.round(value * alpha + under[i] * (1 - alpha)));
    }
  });
  return pixels;
}

describe('the strip export', () => {
  let outDir: string;
  beforeEach(() => { outDir = mkdtempSync(join(tmpdir(), 'sprites-gallery-')); });
  afterEach(() => rmSync(outDir, { recursive: true, force: true }));
  const run = (...args: string[]) => runGallery([...args, '--out', outDir], () => {});

  const checkStrip = (name: string, keyframes: readonly Keyframe[], scale: number, background = '#f4f2ee') => {
    const png = decodePng(readFileSync(join(outDir, name)));
    expect([png.width, png.height]).toEqual([keyframes.length * 32 * scale, 32 * scale]);
    const painted = composed(keyframes, scale, background);
    // One string per row: a mismatch shows the row, and the comparison stays quick at 4×.
    const actual = painted.map((row, y) => row.map((_, x) => png.pixel(x, y).join(' ')).join(','));
    expect(actual).toEqual(painted.map((row) => row.map((colour) => [...colour, 255].join(' ')).join(',')));
  };

  it('writes a clip as one frame after another at each scale, 1x and 4x unless told otherwise', async () => {
    // A sleeping clip, so the overlay (the Zzz) is in the pixels too.
    await run('--clip', 'asleep');
    expect(readdirSync(outDir).sort()).toEqual(['asleep@1x.png', 'asleep@4x.png']);
    const frames = clipById('asleep').keyframes;
    checkStrip('asleep@1x.png', frames, 1);
    checkStrip('asleep@4x.png', frames, 4);
  });

  it('writes what the routine plays between two clips, through a lift\'s exit', async () => {
    await run('--transition', 'bench/rep@12..fist-pump', '--scales', '2', '--background', '#102030');
    const from = clipById('bench/rep').keyframes[11];
    const played = routine(from, [clipSegment('fist-pump', 1, 'bench')]).frames;
    expect(played.some((frame) => frame.transit === 'exit')).toBe(true);
    checkStrip('bench-rep-12-to-fist-pump@2x.png', played, 2, '#102030');
  });

  it('starts a transition from the last frame unless told otherwise', async () => {
    await run('--transition', 'squat/rep..squat/pr', '--scales', '1');
    const from = clipById('squat/rep').keyframes;
    checkStrip('squat-rep-to-squat-pr@1x.png', routine(from[from.length - 1], [clipSegment('squat/pr', 1, 'squat')]).frames, 1);
  });

  it('by default draws every lift, reaction and long-idle stage once', async () => {
    // Read from the registries, so a default that leaves out a registered lift, reaction or stage fails here.
    const lifts = SPRITE_LIBRARIES[0].animations.map((lift) => cardClipId(lift, 'rep'));
    const reactions = reactionPickers('boga').flatMap(({ options }) =>
      options.flatMap((option) => (option.library === 'boga' ? [option.value] : [])));
    const setReactions = CARD_MOODS.filter((mood) => mood !== 'rep' && mood !== 'waiting').map((mood) => cardClipId(SHOWCASE_LIFTS[0], mood));
    // Waiting plays standing and the idle clips; then bored, sitting, asleep and getting up.
    const stages = [STANDING_CLIP_ID, ...IDLE_CLIP_IDS, ...Object.keys(LONG_IDLE_CLIPS), 'asleep'];
    expect(reactions.length).toBeGreaterThan(0);
    expect(DEFAULT_CLIP_IDS).toEqual(expect.arrayContaining([...lifts, ...reactions, ...Object.keys(COMPLETION_CLIPS), ...setReactions, ...stages]));
    expect(new Set(DEFAULT_CLIP_IDS).size).toBe(DEFAULT_CLIP_IDS.length);
    // At 1× only: the clip test above covers the default scales.
    await run('--export', '--scales', '1');
    expect(readdirSync(outDir).sort()).toEqual(DEFAULT_CLIP_IDS.map((id) => `${stripName(id)}@1x.png`).sort());
  });

  it.each([
    [['--clip', 'squat/rep', '--clip', 'nonsense'], 'Unknown clip "nonsense"'],
    [['--clip', 'squat/rep', '--scales', '9'], '--scales is a whole number from 1 to 8'],
    [['--clip', 'squat/rep', '--background', 'red'], '--background is #rrggbb'],
    [['--transition', 'squat/rep'], 'A transition is "from..to"'],
    [['--transition', 'squat/rep@999..slump'], 'has frames 1 to'],
  ])('refuses %j and writes nothing', async (args, message) => {
    await expect(run(...args)).rejects.toThrow(message);
    expect(readdirSync(outDir)).toEqual([]);
  });
});

describe('the server', () => {
  const load = (server: Server, path: string) => new Promise<{ status?: number; body: string }>((resolve, reject) => {
    get({ host: '127.0.0.1', port: (server.address() as AddressInfo).port, path }, (response) => {
      let body = '';
      response.on('data', (part) => { body += part; });
      response.on('end', () => resolve({ status: response.statusCode, body }));
    }).on('error', reject);
  });

  beforeEach(() => jest.useRealTimers());

  it('serves the page and the built player, and nothing else', async () => {
    const server = await startGallery(0, '127.0.0.1');
    try {
      expect((await load(server, '/')).body).toContain('<script src="/gallery.js">');
      const script = await load(server, '/gallery.js');
      expect(script.status).toBe(200);
      expect(script.body).toContain('BoGa sprites gallery');
      expect((await load(server, '/../package.json')).status).toBe(404);
    } finally {
      server.close();
    }
  });

  it('names this machine and each LAN address', () => {
    const address = (family: string, ip: string, internal: boolean) => ({ family, address: ip, internal }) as never;
    expect(galleryUrls(4178, { lo0: [address('IPv4', '127.0.0.1', true)], en0: [address('IPv6', 'fe80::1', false), address('IPv4', '192.168.1.9', false)] }))
      .toEqual(['http://localhost:4178/', 'http://192.168.1.9:4178/']);
  });

  it('prints its addresses when run without an export', async () => {
    const lines: string[] = [];
    const server = await runGallery(['--port', '0'], (line) => lines.push(line));
    server?.close();
    expect(lines.join('\n')).toContain('http://localhost:');
    expect(await runGallery(['--help'], (line) => lines.push(line))).toBeNull();
    expect(lines.at(-1)).toContain('--transition');
  });
});
