import { useEffect, useLayoutEffect, useState } from 'react';

import rack from '@/src/sprites/back-squat-rack.reaction.json';
import type { SpriteCharacter } from '@/src/sprites/character';
import { REACTION_ARTWORK, type ImportedReaction } from '@/src/sprites/reaction-artwork';

import { ImportedSpriteArtwork } from './exercise-rep-sprite';
import { useSpriteFrame } from './sprite-view';
import { useSpriteActive } from './use-sprite-active';

export type SquatBar = { position: number; setPosition: (position: number) => void };

const RACKED = rack.frames.length - 1;

export function ReactionSprite({ afterSquat, bar, character, clip, onEnd, paused, preview, size, testID }: {
  afterSquat?: boolean;
  bar?: SquatBar;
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
  const [rackStart] = useState(bar?.position ?? 0);
  const lead = afterSquat && (!bar || rackStart < RACKED) ? rack.frames.length - rackStart : 0;
  const count = lead + frames.length;
  const index = useSpriteFrame(count, loop || preview ? lead : null, lead + still, clip, !active);
  useEffect(() => {
    if (active && index === count - 1) onEnd?.();
  }, [active, count, index, onEnd]);
  const racking = index < lead;
  const position = racking ? rackStart + index : RACKED;
  const setBarPosition = bar?.setPosition;
  useLayoutEffect(() => {
    if (active) setBarPosition?.(position);
  }, [active, position, setBarPosition]);
  const frame = racking ? rack.frames[position] : frames[index - lead];
  return (
    <ImportedSpriteArtwork
      character={character} frame={frame} mirror={!racking && clip === 'mirror-check'}
      size={size} testID={testID} viewBox={racking ? rack.viewBox : viewBox}
    />
  );
}

export function PickUpBarSprite({ bar, character, onEnd, paused, size }: {
  bar: SquatBar; character: SpriteCharacter; onEnd: () => void; paused: boolean; size: number;
}) {
  const active = useSpriteActive() && !paused;
  const [rackStart] = useState(bar.position);
  const index = useSpriteFrame(rackStart + 1, null, rackStart, 'pick-up-bar', !active);
  const position = rackStart - index;
  const { setPosition } = bar;
  useLayoutEffect(() => {
    if (active) setPosition(position);
  }, [active, position, setPosition]);
  useEffect(() => {
    if (active && position === 0) onEnd();
  }, [active, position, onEnd]);
  return <ImportedSpriteArtwork character={character} frame={rack.frames[position]} size={size} testID="workout-mini-pick-up-bar" viewBox={rack.viewBox} />;
}
