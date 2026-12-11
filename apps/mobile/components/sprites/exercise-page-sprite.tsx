import { useCallback, useRef, useState, useSyncExternalStore } from 'react';
import { Pressable, StyleSheet } from 'react-native';
import { useReducedMotion } from 'react-native-reanimated';

import { uiSpace } from '@/components/ui/tokens';
import { BACK_SQUAT_ANIMATION, KETTLEBELL_SWING_ANIMATION, isBoGaAnimation, type SpriteAnimation } from '@/src/sprites/animations';
import type { SpriteCharacter } from '@/src/sprites/character';
import { cardClipId } from '@/src/sprites/clips';
import { lastActivityLoggedMs, recordActivity } from '@/src/sprites/last-activity';
import { oneRmMood, reactionOutcome, sleepAtMs, type RestSleepState } from '@/src/sprites/mood';
import { spriteReaction, type ReactionClip, type SpriteReactions } from '@/src/sprites/reactions';

import { ExerciseRepSprite } from './exercise-rep-sprite';
import { useDefinitionLifts, useRecentForm } from './card-sprite';
import { KettlebellSwingSprite } from './kettlebell-swing-sprite';
import { PickUpBarSprite, WorkoutReactionSprite, type SquatBar } from './reaction-sprite';
import { SpriteView } from './sprite-view';
import { useSpriteActive } from './use-sprite-active';
import { useSpriteSettings } from './use-sprite-settings';

export const PAGE_SPRITE_SIZE = 64;
const NO_IDS: readonly string[] = [];
const SPRITE_ID = 'exercise-page-sprite';
const WAKE_REFRESH_MS = 5000;

type Cue = { id: number; reps: number; result: number | null | 'demo' };

/**
 * The exercise page's lift, or null when the page draws no sprite: sprites
 * set to Off or Mini for the logger, a finished session, or no assigned animation
 * ([[sprites.settings]], [[sprites.placement]]).
 */
export function usePageSpriteLift(exerciseDefinitionId: string | null, activeSession: boolean): SpriteAnimation | null {
  const settings = useSpriteSettings();
  const lifts = useDefinitionLifts();
  if (settings.exerciseMode !== 'default' || !activeSession || exerciseDefinitionId === null) return null;
  return lifts.get(exerciseDefinitionId) ?? null;
}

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

/** The character sleeps by the rule in `sleepAtMs`; confirmed sets play in order. */
export function useExercisePageSpritePlayback(
  lift: SpriteAnimation | null,
  exerciseDefinitionId: string | null,
  sleep: SpriteSleepInput,
  geezer = false,
) {
  const reduced = useReducedMotion();
  const form = useRecentForm((lift || geezer) && exerciseDefinitionId ? [exerciseDefinitionId] : NO_IDS);
  const nextId = useRef(0);
  const [wokeAtMs, setWokeAtMs] = useState<number | null>(null);
  const scope = lift ? `${exerciseDefinitionId}:${lift}` : null;
  const [queue, setQueue] = useState<{ scope: string | null; cues: Cue[] }>({ scope, cues: [] });
  if (queue.scope !== scope) setQueue({ scope, cues: [] });

  // Sets and wakes are kept per session, so leaving the page does not forget them.
  const storedMs = lastActivityLoggedMs(sleep.sessionId);
  const lastActivityMs = storedMs === null || wokeAtMs === null ? storedMs ?? wokeAtMs : Math.max(storedMs, wokeAtMs);
  const asleep = useAsleepAt(sleepAtMs(sleep.rest, lastActivityMs), lift !== null);

  // Every touch on the page wakes the sprite. Touches within WAKE_REFRESH_MS of the last
  // wake skip the update (and the screen's re-render) unless a rest may still need holding
  // off: one running, or one finished since the last wake.
  const wake = () => {
    if (!lift) return;
    const now = Date.now();
    const rest = sleep.rest;
    const restNeedsHoldOff = rest !== null && (rest.status === 'running' || wokeAtMs === null || wokeAtMs <= rest.completedAtMs);
    if (wokeAtMs !== null && now - wokeAtMs < WAKE_REFRESH_MS && !restNeedsHoldOff) return;
    recordActivity(sleep.sessionId, now);
    setWokeAtMs(now);
  };
  const enqueue = (reps: number, result: Cue['result']) => {
    wake();
    if (!scope || reduced) return;
    const cue = { id: ++nextId.current, reps, result };
    setQueue(current => ({ scope, cues: [...current.cues, cue] }));
  };
  const confirm = ({ reps, oneRepMax }: { reps: number | null; oneRepMax: number | null }) => {
    if (!reps) {
      wake();
      return;
    }
    enqueue(reps, oneRepMax);
  };
  const end = (id: number) => setQueue(current =>
    current.cues[0]?.id === id ? { ...current, cues: current.cues.slice(1) } : current
  );

  return {
    confirm,
    wake,
    demo: () => enqueue(1, 'demo'),
    end,
    cue: queue.scope === scope ? queue.cues[0] : undefined,
    asleep,
    recentBestsKg: form && exerciseDefinitionId ? form.get(exerciseDefinitionId) ?? [] : null,
  };
}

function ExerciseSetAnimation({ bar, lift, character, cue, end, reactions, recentBestsKg }: {
  bar?: SquatBar;
  lift: SpriteAnimation;
  character: SpriteCharacter;
  cue: Cue;
  end: (id: number) => void;
  reactions: SpriteReactions;
  recentBestsKg: readonly number[] | null;
}) {
  const [loaded, setLoaded] = useState(!bar?.position);
  const [reaction, setReaction] = useState<ReactionClip | null>(null);
  const finish = () => end(cue.id);
  const finishRepSequence = () => {
    const outcome = cue.result === 'demo' || recentBestsKg === null ? null : reactionOutcome(oneRmMood(cue.result, recentBestsKg));
    const clip = outcome ? spriteReaction(reactions, lift, outcome) : null;
    if (clip) setReaction(clip);
    else finish();
  };
  const artwork = { character, size: PAGE_SPRITE_SIZE, testID: SPRITE_ID };
  if (bar && !loaded) return <PickUpBarSprite {...artwork} bar={bar} onEnd={() => setLoaded(true)} />;
  if (reaction) return <WorkoutReactionSprite {...artwork} animation={lift} bar={bar} clip={reaction} onEnd={finish} />;
  if (lift === KETTLEBELL_SWING_ANIMATION) {
    return <KettlebellSwingSprite {...artwork} onEnd={finishRepSequence} repeat={cue.result === 'demo' ? undefined : cue.reps} />;
  }
  return isBoGaAnimation(lift)
    ? <SpriteView {...artwork} clip={cardClipId(lift, 'rep')} onEnd={finishRepSequence} repeat={cue.reps} />
    : <ExerciseRepSprite {...artwork} animation={lift} onEnd={finishRepSequence} repeat={cue.reps} />;
}

/** The exercise-page sprite idles, sleeps or performs a set above Complete exercise. */
export function ExercisePageSprite({ lift, playback }: {
  lift: SpriteAnimation | null;
  playback: ReturnType<typeof useExercisePageSpritePlayback>;
}) {
  const { character, reactions } = useSpriteSettings();
  const [barPosition, setBarPosition] = useState(0);
  if (lift === null) return null;
  const { asleep, cue, demo, end, recentBestsKg } = playback;
  const idle = spriteReaction(reactions, lift, 'idle');
  const bar = lift === BACK_SQUAT_ANIMATION ? { position: barPosition, setPosition: setBarPosition } : undefined;
  const artwork = { character, size: PAGE_SPRITE_SIZE, testID: SPRITE_ID };
  return (
    <Pressable
      accessibilityLabel={lift === KETTLEBELL_SWING_ANIMATION ? 'Play five demo swings' : 'Play a demo rep'}
      accessibilityRole="button"
      onPress={demo}
      style={styles.slot}
      testID={`${SPRITE_ID}-replay`}>
      {cue ? (
        <ExerciseSetAnimation bar={bar} character={character} cue={cue} end={end} key={cue.id}
          lift={lift} reactions={reactions} recentBestsKg={recentBestsKg} />
      ) : (
        <ExerciseWaitingSprite {...artwork} asleep={asleep} bar={bar} idle={idle} lift={lift} />
      )}
    </Pressable>
  );
}

function ExerciseWaitingSprite({ asleep, bar, idle, lift, ...artwork }: {
  asleep: boolean; bar?: SquatBar; idle: ReactionClip | null; lift: SpriteAnimation;
  character: SpriteCharacter; size: number; testID: string;
}) {
  if (asleep && isBoGaAnimation(lift)) return <SpriteView {...artwork} clip="asleep" />;
  if (idle) return <WorkoutReactionSprite {...artwork} animation={lift} bar={bar} clip={idle} />;
  if (bar && bar.position > 0) return <PickUpBarSprite {...artwork} bar={bar} />;
  if (lift === KETTLEBELL_SWING_ANIMATION) return <KettlebellSwingSprite {...artwork} standing />;
  return isBoGaAnimation(lift)
    ? <SpriteView {...artwork} clip={cardClipId(lift, 'waiting')} />
    : <ExerciseRepSprite {...artwork} animation={lift} still />;
}

// The feet meet the button's top: the page's scroll puts `uiSpace.md` between
// its children, and the rig's floor is two sprite pixels above the frame's foot.
const styles = StyleSheet.create({
  slot: { alignSelf: 'flex-end', marginRight: uiSpace.md, marginBottom: -uiSpace.md - (PAGE_SPRITE_SIZE * 2) / 32 },
});
