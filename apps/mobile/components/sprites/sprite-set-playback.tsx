import { useCallback, useState, useSyncExternalStore } from 'react';

import {
  BACK_SQUAT_ANIMATION, KETTLEBELL_SWING_ANIMATION, isBoGaAnimation, type BoGaAnimation, type ExerciseSpriteAnimation, type SpriteAnimation,
} from '@/src/sprites/animations';
import type { SpriteCharacter } from '@/src/sprites/character';
import { isClipId } from '@/src/sprites/clips';
import { lastActivityLoggedMs, recordActivity } from '@/src/sprites/last-activity';
import { oneRmMood, reactionOutcome, sleepAtMs, type RestSleepState } from '@/src/sprites/mood';
import { spriteReaction, type ReactionClip, type SpriteReactions } from '@/src/sprites/reactions';

import { BoGaRoutinePlayer } from './boga-routine-player';
import { ExerciseRepSprite } from './exercise-rep-sprite';
import { KettlebellSwingSprite } from './kettlebell-swing-sprite';
import { PickUpBarSprite, WorkoutReactionSprite, type SquatBar } from './reaction-sprite';
import { useSpriteActive } from './use-sprite-active';
import { useSpriteSettings } from './use-sprite-settings';

/**
 * The pieces a standing sprite shares: the exercise page's logger sprite and
 * the overview's Bottom sprite ([[sprites.placement]]) both sleep by
 * `sleepAtMs`, perform a set's reps then its recent-form reaction, and wait
 * between sets. A BoGa lift plays all of it through one routine player
 * ([[sprites.workout-reactions]]); the Exercise Sprites style swaps clips.
 */

export const STANDING_SPRITE_SIZE = 64;
const WAKE_REFRESH_MS = 5000;

// One set to perform: `reps` reps, then the reaction its estimated 1RM earns
// (`result`), or none for a demo.
export type SpriteCue = { id: number; reps: number; result: number | null | 'demo' };

export type SpriteSleepInput = { rest: RestSleepState; sessionId: string | null };

/**
 * Whether the sprite is asleep at `asleepAtMs` ([[sprites.sleep]]). One
 * timeout, re-armed when the time changes, re-renders at that moment: no
 * per-second tick, and nothing runs while the screen is away. The answer comes
 * from the timestamp, so a return shows the right state at once.
 */
function useAsleepAt(asleepAtMs: number | null, enabled: boolean): boolean {
  const active = useSpriteActive();
  const subscribe = useCallback((onChange: () => void) => {
    if (asleepAtMs === null || !active || !enabled) return () => {};
    const timer = setTimeout(onChange, Math.max(0, asleepAtMs - Date.now()));
    return () => clearTimeout(timer);
  }, [active, asleepAtMs, enabled]);
  const read = () => asleepAtMs !== null && Date.now() >= asleepAtMs;
  return useSyncExternalStore(subscribe, read, read);
}

/**
 * The sprite's sleep and its wake. Sets and wakes are kept per session, so
 * leaving the screen does not forget them. Touches within `WAKE_REFRESH_MS`
 * of the last wake skip the update (and the screen's re-render) unless the
 * first touch after a finished rest still needs to hold off that rest's sleep.
 */
export function useSpriteSleep(sleep: SpriteSleepInput, enabled: boolean) {
  const [wokeAtMs, setWokeAtMs] = useState<number | null>(null);
  const storedMs = lastActivityLoggedMs(sleep.sessionId);
  const lastActivityMs = storedMs === null || wokeAtMs === null ? storedMs ?? wokeAtMs : Math.max(storedMs, wokeAtMs);
  const asleep = useAsleepAt(sleepAtMs(sleep.rest, lastActivityMs), enabled);
  const wake = () => {
    if (!enabled) return;
    const now = Date.now();
    const rest = sleep.rest;
    const restNeedsHoldOff = rest?.status === 'completed' && (wokeAtMs === null || wokeAtMs <= rest.completedAtMs);
    if (wokeAtMs !== null && now - wokeAtMs < WAKE_REFRESH_MS && !restNeedsHoldOff) return;
    recordActivity(sleep.sessionId, now);
    setWokeAtMs(now);
  };
  return { asleep, wake };
}

/** The reaction a set earns: its estimated 1RM against recent form; none for a demo or while form loads. */
function setReaction(cue: SpriteCue, lift: SpriteAnimation, reactions: SpriteReactions, recentBestsKg: readonly number[] | null) {
  const outcome = cue.result === 'demo' || recentBestsKg === null ? null : reactionOutcome(oneRmMood(cue.result, recentBestsKg));
  return outcome ? spriteReaction(reactions, lift, outcome) : null;
}

export const bogaClip = (clip: ReactionClip | null) => (clip !== null && isClipId(clip) ? clip : null);

function SpriteSetAnimation({ bar, lift, character, cue, end, reactions, recentBestsKg, testID }: {
  bar?: SquatBar;
  lift: ExerciseSpriteAnimation;
  character: SpriteCharacter;
  cue: SpriteCue;
  end: (id: number) => void;
  reactions: SpriteReactions;
  recentBestsKg: readonly number[] | null;
  testID: string;
}) {
  const [loaded, setLoaded] = useState(!bar?.position);
  const [reaction, setPlayingReaction] = useState<ReactionClip | null>(null);
  const finish = () => end(cue.id);
  const finishRepSequence = () => {
    const clip = setReaction(cue, lift, reactions, recentBestsKg);
    if (clip) setPlayingReaction(clip);
    else finish();
  };
  const artwork = { character, size: STANDING_SPRITE_SIZE, testID };
  if (bar && !loaded) return <PickUpBarSprite {...artwork} bar={bar} onEnd={() => setLoaded(true)} />;
  if (reaction) return <WorkoutReactionSprite {...artwork} animation={lift} bar={bar} clip={reaction} onEnd={finish} />;
  if (lift === KETTLEBELL_SWING_ANIMATION) {
    return <KettlebellSwingSprite {...artwork} onEnd={finishRepSequence} repeat={cue.result === 'demo' ? undefined : cue.reps} />;
  }
  return <ExerciseRepSprite {...artwork} animation={lift} onEnd={finishRepSequence} repeat={cue.reps} />;
}

function SpriteWaiting({ bar, idle, lift, ...artwork }: {
  bar?: SquatBar; idle: ReactionClip | null; lift: ExerciseSpriteAnimation;
  character: SpriteCharacter; size: number; testID: string;
}) {
  if (idle) return <WorkoutReactionSprite {...artwork} animation={lift} bar={bar} clip={idle} />;
  if (bar && bar.position > 0) return <PickUpBarSprite {...artwork} bar={bar} />;
  if (lift === KETTLEBELL_SWING_ANIMATION) return <KettlebellSwingSprite {...artwork} standing />;
  return <ExerciseRepSprite {...artwork} animation={lift} still />;
}

/**
 * A BoGa lift's set, wait and sleep, bridged by the routine player; with no
 * lift (`null`) the character waits standing, or sleeps.
 */
export function BoGaStage({ asleep, cue, end, lift, recentBestsKg, seed, testID }: {
  asleep: boolean; cue: SpriteCue | undefined; end: (id: number) => void;
  lift: BoGaAnimation | null; recentBestsKg: readonly number[] | null; seed: string; testID: string;
}) {
  const { character, reactions } = useSpriteSettings();
  const routineCue = cue && lift ? { id: cue.id, reps: cue.reps, reaction: bogaClip(setReaction(cue, lift, reactions, recentBestsKg)) } : undefined;
  return (
    <BoGaRoutinePlayer
      character={character} cue={routineCue} lift={lift}
      onCueEnd={end} rest={asleep ? 'asleep' : 'waiting'} seed={seed} size={STANDING_SPRITE_SIZE} testID={testID}
    />
  );
}

/**
 * A 64 pt sprite performing `cue` for `lift`, else idling or asleep; the squat
 * bar goes back up between sets. `seed` is the exercise id, which orders BoGa's
 * idle clips.
 */
export function SpriteStage({ asleep, cue, end, lift, recentBestsKg, seed, testID }: {
  asleep: boolean;
  cue: SpriteCue | undefined;
  end: (id: number) => void;
  lift: SpriteAnimation;
  recentBestsKg: readonly number[] | null;
  seed: string;
  testID: string;
}) {
  const { character, reactions } = useSpriteSettings();
  const [barPosition, setBarPosition] = useState(0);
  if (isBoGaAnimation(lift)) {
    return <BoGaStage asleep={asleep} cue={cue} end={end} key={lift} lift={lift} recentBestsKg={recentBestsKg} seed={seed} testID={testID} />;
  }
  const bar = lift === BACK_SQUAT_ANIMATION ? { position: barPosition, setPosition: setBarPosition } : undefined;
  if (cue) {
    return (
      <SpriteSetAnimation bar={bar} character={character} cue={cue} end={end} key={cue.id}
        lift={lift} reactions={reactions} recentBestsKg={recentBestsKg} testID={testID} />
    );
  }
  const idle = spriteReaction(reactions, lift, 'idle');
  return <SpriteWaiting bar={bar} character={character} idle={idle} lift={lift} size={STANDING_SPRITE_SIZE} testID={testID} />;
}
