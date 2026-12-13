import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { DEFAULT_SPRITE_CHARACTER } from '../../../src/sprites/character';
import { buildRamps } from '../../../src/sprites/palette';
import { drawPose } from '../../../src/sprites/raster';
import type { Keyframe } from '../../../src/sprites/rig';
import { clipKeyframes, transitionKeyframes } from './catalogue';
import { encodePng } from './png';
import { stripImage } from './strip';

export type StripRequest = {
  clips: readonly string[];
  transitions: readonly string[];
  scales: readonly number[];
  floor: boolean;
  background: string;
  outDir: string;
};

/** `bench/rep@12..fist-pump` → `bench-rep-12-to-fist-pump`. */
export const stripName = (spec: string): string => spec.replace('..', '-to-').replace(/[/@]/g, '-');

/** Writes one `<name>@<scale>x.png` per clip or transition and scale; returns the paths. */
export const exportStrips = ({ clips, transitions, scales, floor, background, outDir }: StripRequest): string[] => {
  const character = DEFAULT_SPRITE_CHARACTER;
  const ramps = buildRamps(character);
  const look = { hairStyle: character.hairStyle, accessory: character.accessory, floor };
  // Everything is resolved before anything is written, so a typo writes nothing.
  const wanted: [string, readonly Keyframe[]][] = [
    ...clips.map((id): [string, readonly Keyframe[]] => [stripName(id), clipKeyframes(id)]),
    ...transitions.map((spec): [string, readonly Keyframe[]] => [stripName(spec), transitionKeyframes(spec)]),
  ];
  mkdirSync(outDir, { recursive: true });
  return wanted.flatMap(([name, keyframes]) => scales.map((scale) => {
    const frames = keyframes.map(({ pose, fx }) => drawPose(pose, fx, look, scale));
    const path = join(outDir, `${name}@${scale}x.png`);
    writeFileSync(path, encodePng(stripImage(frames, ramps, background)));
    return path;
  }));
};
