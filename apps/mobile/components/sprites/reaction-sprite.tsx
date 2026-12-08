import { useEffect } from 'react';

import type { SpriteCharacter } from '@/src/sprites/character';
import { REACTION_ARTWORK, type ImportedReaction } from '@/src/sprites/reaction-artwork';

import { ImportedSpriteArtwork } from './back-squat-sprite';
import { useSpriteFrame } from './sprite-view';
import { useSpriteActive } from './use-sprite-active';

export function ReactionSprite({ character, clip, onEnd, paused, preview, size, testID }: {
  character: SpriteCharacter;
  clip: ImportedReaction;
  onEnd?: () => void;
  paused?: boolean;
  preview?: boolean;
  size: number;
  testID: string;
}) {
  const { frames, loop, still, viewBox } = REACTION_ARTWORK[clip];
  const active = useSpriteActive() && !paused;
  const index = useSpriteFrame(frames.length, loop || preview ? 0 : null, still, clip, !active);
  useEffect(() => {
    if (active && index === frames.length - 1) onEnd?.();
  }, [active, frames.length, index, onEnd]);
  return <ImportedSpriteArtwork character={character} frame={frames[index]} size={size} testID={testID} viewBox={viewBox} />;
}
