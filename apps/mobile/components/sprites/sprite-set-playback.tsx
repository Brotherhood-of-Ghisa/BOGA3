import { useCallback, useState, useSyncExternalStore } from 'react';

import {
  BACK_SQUAT_ANIMATION, KETTLEBELL_SWING_ANIMATION, isBoGaAnimation, type BoGaAnimation, type ExerciseSpriteAnimation, type SpriteAnimation,
} from '@/src/sprites/animations';
import type { SpriteCharacter } from '@/src/sprites/character';
import { isClipId } from '@/src/sprites/clips';
import {
  lastActivityLoggedMs, recordActivity, recordCueEnd, recordSpritesShown, steppedOffAtMs, subscribeToSpriteActivity,
} from '@/src/sprites/last-activity';
import { longIdleAt, oneRmMood, reactionOutcome } from '@/src/sprites/mood';
import { spriteReaction, type ReactionClip, type SpriteReactions } from '@/src/sprites/reactions';
import type { WalkRange } from '@/src/sprites/walk-plan';

import { BoGaRoutinePlayer, type BoGaRest, type SpritePress } from './boga-routine-player';
import { ExerciseRepSprite } from './exercise-rep-sprite';
import { KettlebellSwingSprite } from './kettlebell-swing-sprite';
import { PickUpBarSprite, WorkoutReactionSprite, type SquatBar } from './reaction-sprite';
import { useSpriteActive } from './use-sprite-active';
import { useSpriteSettings } from './use-sprite-settings';

/**
 * The pieces a standing sprite shares: the exercise page's logger sprite and
 * the overview's Bottom sprite ([[sprites.placement]]) both perform a set's
 * reps then its recent-form reaction, and wait between sets through the long
 * idle (`useLongIdle`, which the cards and Geezer share too). A BoGa lift
 * plays all of it through one routine player ([[sprites.workout-reactions]]);
 * the Exercise Sprites style swaps clips.
 */

export const STANDING_SPRITE_SIZE = 64;
const WAKE_REFRESH_MS = 5000;

// One set to perform: `reps` reps, then the reaction its estimated 1RM earns
// (`result`), or none for a demo.
export type SpriteCue = { id: number; reps: number; result: number | null | 'demo' };

/**
 * A session's long-idle stage on an exercise surface ([[sprites.sleep]]), from
 * its clock (`src/sprites/last-activity.ts`) and the Idle and Sleep settings.
 * One timeout, re-armed whenever the clock moves, re-renders at the next
 * stage: no per-second tick, and nothing runs while the screen is away. The
 * stage comes from timestamps, so a return shows the right one at once.
 *
 * - `wake()`: a tap or touch, or a cue the surface starts. Touches within
 *   `WAKE_REFRESH_MS` of the last set or wake change nothing, so touching the
 *   page never re-renders it needlessly.
 * - `cueEnded(onEquipment)`: the surface's set finished playing; after
 *   unreacted reps it waits on its equipment for the On equipment setting,
 *   else it is off already.
 *
 * Every surface of a session shares the clock: a set, a wake or a cue's end on
 * one moves all of them. Before any, the clock starts when they first show.
 */
export function useLongIdle(sessionId: string | null, enabled: boolean) {
  const { routine } = useSpriteSettings();
  const { idleMin, sleepMin, onEquipmentSec } = routine;
  useState(() => recordSpritesShown(sessionId));
  const active = useSpriteActive();
  const at = useCallback(
    (nowMs: number) => longIdleAt(steppedOffAtMs(sessionId, onEquipmentSec), nowMs, { idleMin, sleepMin }),
    [idleMin, onEquipmentSec, sessionId, sleepMin],
  );
  const subscribe = useCallback((onChange: () => void) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const arm = () => {
      clearTimeout(timer);
      const next = active && enabled ? at(Date.now()).nextAtMs : null;
      if (next !== null) timer = setTimeout(() => { onChange(); arm(); }, Math.max(0, next - Date.now()));
    };
    const stop = subscribeToSpriteActivity(() => { onChange(); arm(); });
    arm();
    return () => { stop(); clearTimeout(timer); };
  }, [active, at, enabled]);
  const read = (): BoGaRest => (enabled ? at(Date.now()).stage : 'waiting');
  const stage = useSyncExternalStore(subscribe, read, read);
  // A wake moves the session's clock even where this surface shows no
  // sprite: the logger page's touches wake its Geezer.
  const wake = () => {
    const now = Date.now();
    const last = lastActivityLoggedMs(sessionId);
    if (last !== null && now - last < WAKE_REFRESH_MS) return;
    recordActivity(sessionId, now);
  };
  const cueEnded = (onEquipment = false) => recordCueEnd(sessionId, onEquipment);
  return { stage, wake, cueEnded, onEquipmentSec };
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
 * lift (`null`) the character waits standing, or sleeps. Given `walk`, it
 * walks its button between idles; `press` makes it a button that moves with it.
 */
export function BoGaStage({ cue, end, lift, press, recentBestsKg, rest, seed, testID, walk }: {
  cue: SpriteCue | undefined; end: (id: number, onEquipment?: boolean) => void;
  lift: BoGaAnimation | null; recentBestsKg: readonly number[] | null; rest: BoGaRest; seed: string; testID: string;
  press?: SpritePress; walk?: WalkRange | null;
}) {
  const { character, reactions, routine } = useSpriteSettings();
  const routineCue = cue && lift ? { id: cue.id, reps: cue.reps, reaction: bogaClip(setReaction(cue, lift, reactions, recentBestsKg)) } : undefined;
  return (
    <BoGaRoutinePlayer
      character={character} cue={routineCue} lift={lift} onCueEnd={end} onEquipmentSec={routine.onEquipmentSec}
      press={press} rest={rest} seed={seed} size={STANDING_SPRITE_SIZE} testID={testID} walk={walk}
    />
  );
}

/**
 * A 64 pt sprite performing `cue` for `lift`, else in its `rest` stage (BoGa;
 * the Exercise Sprites style idles); the squat bar goes back up between sets.
 * `seed` is the exercise id, which orders BoGa's idle clips.
 */
export function SpriteStage({ cue, end, lift, recentBestsKg, rest, seed, testID }: {
  cue: SpriteCue | undefined;
  end: (id: number) => void;
  lift: SpriteAnimation;
  recentBestsKg: readonly number[] | null;
  rest: BoGaRest;
  seed: string;
  testID: string;
}) {
  const { character, reactions } = useSpriteSettings();
  const [barPosition, setBarPosition] = useState(0);
  if (isBoGaAnimation(lift)) {
    return <BoGaStage cue={cue} end={end} key={lift} lift={lift} recentBestsKg={recentBestsKg} rest={rest} seed={seed} testID={testID} />;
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
