import { useState, type ReactNode } from 'react';

import { useSpriteFrame, type SpriteClock } from '@/components/sprites/sprite-view';
import type { SpriteCharacter } from '@/src/sprites/character';
import type { ClipId } from '@/src/sprites/clips';
import type { Keyframe } from '@/src/sprites/rig';
import { clipSegment, routine, type Routine } from '@/src/sprites/routine';
import { describeShown } from '@/src/sprites/showcase';

import { STANDALONE_CLIP_IDS } from '../catalogue';
import { Button, Row } from './controls';
import { drawPose } from './player-raster';
import { SpriteArtwork } from './player-sprite-view';

type Playing = Routine & { id: number; clip: ClipId };

const playing = (id: number, clip: ClipId, from: Keyframe | null): Playing =>
  ({ id, clip, ...routine(from, [clipSegment(clip)]) });

/** A clip on its own, nothing in hand: the next one starts from the frame on screen through the routine's bridge. */
export function ClipStage({ character, clock, size, children }: {
  character: SpriteCharacter; clock: SpriteClock; size: number; children: ReactNode;
}) {
  const [now, setNow] = useState(() => playing(0, STANDALONE_CLIP_IDS[0], null));
  const index = useSpriteFrame(now.frames.length, now.loopFrom, now.still, String(now.id), clock);
  const frame = now.frames[index];
  const look = { hairStyle: character.hairStyle, accessory: character.accessory, floor: false };
  return (
    <>
      <div className="stage">
        <SpriteArtwork character={character} frame={drawPose(frame.pose, frame.fx, look)} size={size} />
        <p data-testid="shown">
          {describeShown({
            clip: now.clip, bridge: index < now.starts[0], transit: frame.transit ?? null, repeat: 1,
            frame: index, frames: now.frames.length,
          })}
        </p>
        {children}
      </div>
      <Row title="Clip">
        {STANDALONE_CLIP_IDS.map((clip) => (
          <Button id={`clip-${clip}`} key={clip} onPress={() => setNow(playing(now.id + 1, clip, frame))} pressed={clip === now.clip}>
            {clip}
          </Button>
        ))}
      </Row>
    </>
  );
}
