import type { SeatedAnimation } from './animations';
import arnold from './dumbbell-arnold-press.preview.json';
import type { CardMood } from './lift-clips';
import preacher from './preacher-curl.preview.json';
import legCurl from './seated-leg-curl-machine.preview.json';
import legExtension from './seated-leg-extension-machine.preview.json';

export type SeatedClip = 'rep' | 'idle' | 'pr' | 'above' | 'usual' | 'below' | 'way-below';
type SeatedTimeline = { frames: readonly number[]; aftermath: number };
type PathTable = readonly string[][][];

type SeatedArtwork = {
  viewBox: string;
  heads: typeof preacher.heads;
  hats: typeof preacher.hats;
  paths: PathTable;
  frames: readonly { body: number; head: number[]; front: number; belt: number; wraps: number }[];
  clips: Record<SeatedClip, SeatedTimeline> & { 'idle-entry'?: SeatedTimeline };
};

export const SEATED_ARTWORK: Readonly<Record<SeatedAnimation, SeatedArtwork>> = {
  'preacher-curl': preacher,
  'seated-leg-curl-machine': legCurl,
  'seated-leg-extension-machine': legExtension,
  'dumbbell-arnold-press': arnold,
};

export const seatedCardClip = (mood: CardMood): SeatedClip =>
  mood === 'first' || mood === 'waiting' ? 'idle' : mood;

export function seatedClipFrames(
  art: SeatedArtwork, clip: SeatedClip,
  { aftermath, idleAfterRep, weightsDown }: { aftermath: boolean; idleAfterRep: boolean; weightsDown: boolean },
) {
  const sequence = art.clips[clip];
  const idle = clip === 'idle' || idleAfterRep;
  const entry = idle && !weightsDown ? art.clips['idle-entry']?.frames ?? [] : [];
  const main = sequence.frames.slice(aftermath ? sequence.aftermath : 0);
  if (idleAfterRep) return {
    frames: [...main, ...entry, ...art.clips.idle.frames],
    loopFrom: main.length + entry.length,
  };
  return {
    frames: [...entry, ...main],
    loopFrom: clip === 'idle' ? entry.length : null,
  };
}
