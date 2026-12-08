import { useEffect, useMemo } from 'react';

import type { SeatedAnimation } from '@/src/sprites/animations';
import type { SpriteCharacter } from '@/src/sprites/character';
import { SEATED_ARTWORK, seatedClipFrames, type SeatedClip } from '@/src/sprites/seated-artwork';

import { ImportedSpriteArtwork } from './back-squat-sprite';
import { useSpriteFrame } from './sprite-view';
import { useSpriteActive } from './use-sprite-active';

export function SeatedSprite({
  animation, character, clip, size, aftermath = false, idleAfterRep = false, weightsDown = false,
  loop = false, repeat = 1, paused = false, onEnd, testID,
}: {
  animation: SeatedAnimation;
  character: SpriteCharacter;
  clip: SeatedClip;
  size: number;
  aftermath?: boolean;
  idleAfterRep?: boolean;
  weightsDown?: boolean;
  loop?: boolean;
  repeat?: number;
  paused?: boolean;
  onEnd?: () => void;
  testID?: string;
}) {
  const art = SEATED_ARTWORK[animation];
  const { frames, loopFrom } = useMemo(
    () => seatedClipFrames(art, clip, { aftermath, idleAfterRep, weightsDown }),
    [art, clip, aftermath, idleAfterRep, weightsDown],
  );
  const active = useSpriteActive() && !paused;
  // The end of a rep is the same drawing as its start. Share it between reps.
  const stride = frames.length - 1;
  const last = stride * repeat;
  const count = loopFrom === null ? last + 1 : frames.length;
  const still = loopFrom ?? (onEnd || clip !== 'rep' ? last : 0);
  const index = useSpriteFrame(count, loop ? 0 : loopFrom, still, `${animation}:${clip}:${aftermath}`, !active);
  useEffect(() => {
    if (active && clip !== 'idle' && index === last) onEnd?.();
  }, [active, clip, index, last, onEnd]);
  const frameIndex = repeat === 1 || index === last ? Math.min(index, stride) : index % stride;
  const { head, body, front, belt, wraps } = art.frames[frames[frameIndex]];
  return (
    <ImportedSpriteArtwork
      character={character}
      frame={{ head, body: art.paths[body], front: art.paths[front], belt: art.paths[belt], wraps: art.paths[wraps] }}
      headStyles={art.heads}
      headwear={art.hats}
      size={size}
      testID={testID}
      viewBox={art.viewBox}
    />
  );
}
