import { useEffect } from 'react';

import artwork from '@/src/sprites/kettlebell-swing.preview.json';
import type { SpriteCharacter } from '@/src/sprites/character';

import { ImportedSpriteArtwork } from './exercise-rep-sprite';
import { useSpriteFrame } from './sprite-view';
import { useSpriteActive } from './use-sprite-active';

const { frames, lead, rep, previewReps, still, viewBox } = artwork;

export function KettlebellSwingSprite({ character, size, repeat = previewReps, loop = false, paused = false,
  standing = false, onEnd, testID }: {
  character: SpriteCharacter;
  size: number;
  repeat?: number;
  loop?: boolean;
  paused?: boolean;
  standing?: boolean;
  onEnd?: () => void;
  testID?: string;
}) {
  const active = useSpriteActive() && !paused && !standing;
  const repEnd = lead + rep * repeat;
  const last = frames.length + repEnd - lead - rep - 1;
  const index = useSpriteFrame(last + 1, loop ? 0 : null, still, 'kettlebell-swing', !active);
  useEffect(() => {
    if (active && !loop && index === last) onEnd?.();
  }, [active, index, last, loop, onEnd]);

  const frame = index < lead ? index
    : index < repEnd ? lead + (index - lead) % rep
      : lead + rep + index - repEnd;
  return <ImportedSpriteArtwork character={character} frame={frames[standing ? 0 : frame]} size={size} testID={testID} viewBox={viewBox} />;
}
