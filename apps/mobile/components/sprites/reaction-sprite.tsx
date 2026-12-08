import { useEffect } from 'react';

import rack from '@/src/sprites/back-squat-rack.reaction.json';
import type { SpriteCharacter } from '@/src/sprites/character';
import { REACTION_ARTWORK, type ImportedReaction } from '@/src/sprites/reaction-artwork';

import { ImportedSpriteArtwork } from './back-squat-sprite';
import { useSpriteFrame } from './sprite-view';
import { useSpriteActive } from './use-sprite-active';

export function ReactionSprite({ afterSquat, character, clip, onEnd, paused, preview, size, testID }: {
  afterSquat?: boolean;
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
  const lead = afterSquat ? rack.frames.length : 0;
  const count = lead + frames.length;
  const index = useSpriteFrame(count, loop || preview ? lead : null, lead + still, clip, !active);
  useEffect(() => {
    if (active && index === count - 1) onEnd?.();
  }, [active, count, index, onEnd]);
  const frame = index < lead ? rack.frames[index] : frames[index - lead];
  return <ImportedSpriteArtwork character={character} frame={frame} size={size} testID={testID} viewBox={viewBox} />;
}
