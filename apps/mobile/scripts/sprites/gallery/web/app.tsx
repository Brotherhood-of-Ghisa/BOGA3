import { useState } from 'react';

import type { SpriteClock } from '@/components/sprites/sprite-view';
import type { SpriteAnimation } from '@/src/sprites/animations';
import { DEFAULT_SPRITE_CHARACTER } from '@/src/sprites/character';
import { MAX_SPRITE_SCALE } from '@/src/sprites/raster-canvas';
import {
  SHOWCASE_LIFTS, SHOWCASE_SPEEDS, showcaseLiftLabel, SPEED_LABELS, type ShowcaseSpeed,
} from '@/src/sprites/showcase';

import { CharacterPanel } from './character-panel';
import { ClipStage } from './clip-stage';
import { Button, Choice, Row } from './controls';
import { DisplayContext } from './display';
import { LiftStage } from './lift-stage';

// 1 to 8, then 1 beside 4 (0), the working pair.
const VIEWS = [
  ...Array.from({ length: MAX_SPRITE_SCALE }, (_, i) => ({ value: i + 1, label: `${i + 1}×` })),
  { value: 0, label: '1× | 4×' },
];
// CSS pixels across: the app's card sizes, then larger ones to look closely.
const SIZES = [32, 48, 64, 128, 256, 512].map((value) => ({ value, label: `${value}` }));
const SPEEDS = SHOWCASE_SPEEDS.map((value) => ({ value, label: SPEED_LABELS[value] }));

export function GalleryApp() {
  const [lift, setLift] = useState<SpriteAnimation | null>(SHOWCASE_LIFTS[0]);
  const [character, setCharacter] = useState(DEFAULT_SPRITE_CHARACTER);
  const [view, setView] = useState(4);
  const [size, setSize] = useState(256);
  const [floor, setFloor] = useState(false);
  const [speed, setSpeed] = useState<ShowcaseSpeed>(1);
  const [steps, setSteps] = useState(0);
  const paused = speed === 0;
  const clock: SpriteClock = { paused, step: steps, speed: paused ? 1 : speed };
  const playback = (
    <>
      <Choice id="speed" label="Speed" options={SPEEDS} value={speed} onChange={setSpeed} />
      <Button disabled={!paused} id="step" onPress={() => setSteps((count) => count + 1)}>Step one frame</Button>
    </>
  );
  const stage = { character, clock, size, children: playback };
  return (
    <DisplayContext.Provider value={{ scales: view === 0 ? [1, 4] : [view], floor }}>
      <h1>BoGa sprites gallery</h1>
      <Row title="Lift">
        {SHOWCASE_LIFTS.map((option) => (
          <Button id={`lift-${option}`} key={option} onPress={() => setLift(option)} pressed={option === lift}>
            {showcaseLiftLabel(option)}
          </Button>
        ))}
        <Button id="lift-none" onPress={() => setLift(null)} pressed={lift === null}>No lift: clips on their own</Button>
      </Row>
      {lift ? <LiftStage key={lift} lift={lift} {...stage} /> : <ClipStage {...stage} />}
      <Choice id="scale" label="Resolution" options={VIEWS} value={view} onChange={setView} />
      <Choice id="size" label="On-screen size" options={SIZES} value={size} onChange={setSize} />
      <Row title="Floor">
        <Button id="floor" onPress={() => setFloor(!floor)} pressed={floor}>Floor line</Button>
      </Row>
      <CharacterPanel character={character} onChange={setCharacter} />
    </DisplayContext.Provider>
  );
}
