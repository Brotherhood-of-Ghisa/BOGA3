/* eslint-disable import/first */
jest.mock('@/src/exercise-catalog/cache', () => ({ useExerciseCatalog: () => ({ exercises: [] }) }));

import { createHash } from 'crypto';

import { act, fireEvent, screen } from '@testing-library/react-native';
import { AppState } from 'react-native';
import * as Reanimated from 'react-native-reanimated';

import { AnimationRow } from '@/components/sprites/animation-picker';
import { CardSprite } from '@/components/sprites/card-sprite';
import { ReactionSprite } from '@/components/sprites/reaction-sprite';
import { ActiveTimerSprite } from '@/components/sprites/timer-sprite';
import { UmarellSprite } from '@/components/sprites/umarell-sprite';
import {
  __resetAccountLocalPreferencesForTests, ensureAccountLocalPreferencesLoaded, setAccountLocalPreferenceAccount,
} from '@/src/preferences/account-local';
import type { SessionViewExerciseCard } from '@/src/session-recorder/session-view-model';
import { SPRITE_LIBRARIES, type SpriteAnimation } from '@/src/sprites/animations';
import { DEFAULT_SPRITE_CHARACTER } from '@/src/sprites/character';
import { clipFrames, SPRITE_FPS, type TimerClipId } from '@/src/sprites/clips';
import { timerClip, type TimerSpriteInput } from '@/src/sprites/mood';
import { REACTION_ARTWORK, type ImportedReaction } from '@/src/sprites/reaction-artwork';
import { UMARELL_OPTIONS } from '@/src/sprites/umarell';
import { renderWithTheme } from './helpers/theme';

// What the BoGa routine leaves alone ([[sprites.settings]], [[sprites.placement]],
// [[sprites.sleep]]): the animation picker's previews (both libraries), the
// Exercise Sprites artwork on a card and as a reaction, Umarell, and the rest
// timer's sprite and its clip rule draw what they drew before the routine.
// Each digest was taken on the commit before the routine's first change and
// matches this code, except where a new picker entry or a deliberate redraw has moved it (the
// timer's asleep pose, the feet on the ground, the body drawn as one shape);
// Platform's frames are pinned in sprites-clip-pins.

const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 16);
const hidden = { includeHiddenElements: true };
// Frames each rendered sprite is followed through, a few at a time.
const STEPS = 12;
const STEP_FRAMES = 3;

type Rendered = { type: string; props: Record<string, unknown>; children: (Rendered | string)[] | null };

/** The sprite drawing in a rendered tree: its SVG nodes and what they draw, without the layout around them. */
const drawing = (node: unknown): unknown[] => {
  if (node === null || typeof node !== 'object') return [];
  if (Array.isArray(node)) return node.flatMap(drawing);
  const { type, props, children } = node as Rendered;
  const own = type.startsWith('RNSVG') ? [[type, Object.fromEntries(Object.entries(props).filter(([key]) => key !== 'testID'))]] : [];
  return [...own, ...(children ?? []).flatMap(drawing)];
};

/** The drawing's digest after each of STEPS steps of STEP_FRAMES frames. */
const played = (tree: () => unknown) => digest(Array.from({ length: STEPS }, () => {
  act(() => { jest.advanceTimersByTime((STEP_FRAMES * 1000) / SPRITE_FPS); });
  const drawn = drawing(tree());
  // A sprite is on screen: the digest is of its pixels, not of an empty slot.
  expect(drawn.length).toBeGreaterThan(1);
  return digest(drawn);
}));

const EXERCISE_SPRITES = SPRITE_LIBRARIES[1].animations as readonly SpriteAnimation[];
const card = (doneCount: number): SessionViewExerciseCard => ({
  id: 'se-1', name: 'Exercise', doneCount, totalCount: 3, rows: [], record: [],
  exerciseDefinitionId: 'def-1', oneRepMaxRecord: false, sessionBestE1rmKg: null, recordOneRepMaxKg: null,
});

beforeEach(async () => {
  __resetAccountLocalPreferencesForTests();
  setAccountLocalPreferenceAccount('A', true);
  await ensureAccountLocalPreferencesLoaded();
  jest.useFakeTimers({ now: 10_000_000 });
  jest.spyOn(Reanimated, 'useReducedMotion').mockReturnValue(false);
  jest.replaceProperty(AppState, 'currentState', 'active');
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

it('keeps the timer\'s clips and the rule that picks them', () => {
  const looks = [
    { hairStyle: 'short', accessory: 'none', floor: true },
    { hairStyle: DEFAULT_SPRITE_CHARACTER.hairStyle, accessory: DEFAULT_SPRITE_CHARACTER.accessory, floor: false },
  ] as const;
  const clips: TimerClipId[] = ['resting', 'ready', 'over', 'asleep', 'round'];
  const inputs: TimerSpriteInput[] = [
    ...[0, 5, 10, 11, 90].map((remainingSec): TimerSpriteInput => ({ mode: 'rest', status: 'running', remainingSec, overSec: 0, durationSec: 90 })),
    ...[0, 89, 90, 600].map((overSec): TimerSpriteInput => ({ mode: 'rest', status: 'completed', remainingSec: 0, overSec, durationSec: 90 })),
    ...(['preparing', 'running', 'paused'] as const).map((status): TimerSpriteInput => ({ mode: 'repeating', status, round: 3 })),
  ];
  expect({
    frames: digest(clips.map(clip => looks.map(look => clipFrames(clip, look)))),
    choices: digest(inputs.map(timerClip)),
  }).toEqual(PINNED.timer);
});

it('draws the rest timer\'s sprite as before, running, over and repeating', () => {
  const views = [
    { mode: 'rest', status: 'running', remainingSec: 60, durationSec: 90 },
    { mode: 'rest', status: 'running', remainingSec: 8, durationSec: 90 },
    { mode: 'rest', status: 'completed', remainingSec: 0, durationSec: 90 },
    { mode: 'repeating', status: 'running', round: 2 },
  ];
  const drawn = views.map((view) => {
    const shown = renderWithTheme(<ActiveTimerSprite character={DEFAULT_SPRITE_CHARACTER} size={64} testID="timer" view={view as never} />);
    const frames = played(() => shown.toJSON());
    shown.unmount();
    return frames;
  });
  expect(digest(drawn)).toBe(PINNED.timerSprite);
});

it('shows the animation picker\'s previews as before, for both libraries', () => {
  const shown = renderWithTheme(<AnimationRow onChange={() => {}} value={null} />);
  fireEvent.press(screen.getByTestId('exercise-editor-animation'));
  expect(screen.getByTestId('exercise-editor-animation-squat-preview', hidden)).toBeTruthy();
  expect(played(() => shown.toJSON())).toBe(PINNED.picker);
});

it('draws Umarell\'s three designs as before', () => {
  const drawn = UMARELL_OPTIONS.map(({ value }) => {
    const shown = renderWithTheme(<UmarellSprite size={64} testID="umarell" variant={value} />);
    const frames = played(() => shown.toJSON());
    shown.unmount();
    return frames;
  });
  expect(digest(drawn)).toBe(PINNED.umarell);
});

it('plays the Exercise Sprites reactions as before', () => {
  const drawn = (Object.keys(REACTION_ARTWORK) as ImportedReaction[]).map((clip) => {
    const shown = renderWithTheme(<ReactionSprite character={DEFAULT_SPRITE_CHARACTER} clip={clip} preview size={64} testID="reaction" />);
    const frames = played(() => shown.toJSON());
    shown.unmount();
    return frames;
  });
  expect(digest(drawn)).toBe(PINNED.reactions);
});

it('plays an Exercise Sprites lift on a session card as before, waiting and for a done set', () => {
  const drawn = EXERCISE_SPRITES.map((lift) => {
    const sprite = (done: number) => (
      <CardSprite card={card(done)} character={DEFAULT_SPRITE_CHARACTER} lift={lift} sessionId="s" size={48} />
    );
    const shown = renderWithTheme(sprite(0));
    const waiting = played(() => shown.toJSON());
    shown.rerender(sprite(1));
    const set = played(() => shown.toJSON());
    shown.unmount();
    return [waiting, set];
  });
  expect(digest(drawn)).toBe(PINNED.exerciseSpritesCards);
});

const PINNED = {
  timer: { frames: 'c620049918a169d6', choices: 'ff51019f44120a0d' },
  timerSprite: '5bd91257f6bd45d5',
  picker: '03089ed4b36128b5',
  umarell: 'c5cfe44ee8764a5f',
  reactions: 'a97ec8b191bca16d',
  exerciseSpritesCards: 'e59294ab9611ee39',
};
