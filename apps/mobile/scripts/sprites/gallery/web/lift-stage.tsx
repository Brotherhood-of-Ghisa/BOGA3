import { useState, type ReactNode } from 'react';

import { BoGaRoutinePlayer, type BoGaShown } from '@/components/sprites/boga-routine-player';
import type { SpriteClock } from '@/components/sprites/sprite-view';
import type { SpriteAnimation } from '@/src/sprites/animations';
import type { SpriteCharacter } from '@/src/sprites/character';
import {
  describeShown, INITIAL_SHOWCASE, SHOWCASE_DEFAULT_REPS, SHOWCASE_GROUPS, SHOWCASE_MAX_REPS, triggerShowcase,
  type ShowcaseState,
} from '@/src/sprites/showcase';

import { Button, Row } from './controls';

type StageProps = { character: SpriteCharacter; clock: SpriteClock; size: number; children: ReactNode };

/**
 * The app's Animation showcase for one lift: its routine player, and every
 * state it can be sent into from the frame on screen. `children` sit under the frame.
 */
export function LiftStage({ lift, character, clock, size, children }: StageProps & { lift: SpriteAnimation }) {
  const [request, setRequest] = useState(INITIAL_SHOWCASE);
  const [reps, setReps] = useState(SHOWCASE_DEFAULT_REPS);
  const [shown, setShown] = useState<BoGaShown | null>(null);
  const trigger = (state: ShowcaseState) => setRequest((previous) => triggerShowcase(previous, lift, state, reps));
  return (
    <>
      <div className="stage">
        <BoGaRoutinePlayer
          character={character} clock={clock} cue={request.cue} lift={lift} onShown={setShown} rest={request.rest}
          seed={`showcase:${lift}`} size={size}
        />
        <p data-testid="shown">{shown ? describeShown(shown) : ' '}</p>
        {children}
      </div>
      <Row title="Reps">
        <input
          aria-label="Reps" data-testid="reps" max={SHOWCASE_MAX_REPS} min={1} type="number" value={reps}
          onChange={(event) => setReps(Math.min(SHOWCASE_MAX_REPS, Math.max(1, Math.round(Number(event.target.value)) || 1)))}
        />
        <Button id="play-reps" onPress={() => trigger({ kind: 'reps' })}>Play reps</Button>
      </Row>
      {SHOWCASE_GROUPS.map(({ key, title, options }) => (
        <Row key={key} title={title}>
          {options.map(({ value, label, state }) => (
            <Button id={`state-${value}`} key={value} onPress={() => trigger(state)}>{label}</Button>
          ))}
        </Row>
      ))}
    </>
  );
}
