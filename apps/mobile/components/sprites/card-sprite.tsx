import { useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, type StyleProp, type ViewStyle } from 'react-native';
import { useReducedMotion } from 'react-native-reanimated';

import { useExerciseCatalog } from '@/src/exercise-catalog/cache';
import type { SessionViewExerciseCard } from '@/src/session-recorder/session-view-model';
import {
  KETTLEBELL_SWING_ANIMATION, isBoGaAnimation, isSpriteAnimation, type BoGaAnimation, type ExerciseSpriteAnimation, type SpriteAnimation,
} from '@/src/sprites/animations';
import type { SpriteCharacter } from '@/src/sprites/character';
import { allSetsDone, cardOutcome, type CardSpriteInput } from '@/src/sprites/mood';
import { spriteReaction } from '@/src/sprites/reactions';

import { BoGaRoutinePlayer } from './boga-routine-player';
import { ExerciseRepSprite } from './exercise-rep-sprite';
import { KettlebellSwingSprite } from './kettlebell-swing-sprite';
import { WorkoutReactionSprite } from './reaction-sprite';
import { bogaClip, useLongIdle } from './sprite-set-playback';
import { useSpriteSettings } from './use-sprite-settings';

/** Each definition's lift, for exercises given an animation this app lists ([[sprites.settings]]). */
export function useDefinitionLifts(): ReadonlyMap<string, SpriteAnimation> {
  const { exercises } = useExerciseCatalog();
  return useMemo(() => {
    const lifts = new Map<string, SpriteAnimation>();
    for (const exercise of exercises) {
      if (isSpriteAnimation(exercise.spriteAnimation)) lifts.set(exercise.id, exercise.spriteAnimation);
    }
    return lifts;
  }, [exercises]);
}

/** Which cards play an animation ([[sprites.placement]]): none unless the session shows card sprites. */
export function useCardSprites() {
  const settings = useSpriteSettings();
  const lifts = useDefinitionLifts();
  const showCards = settings.sessionMode === 'cards';
  return {
    settings,
    // The card's lift, or null when it plays none.
    liftOf: (card: SessionViewExerciseCard): SpriteAnimation | null =>
      (showCards ? lifts.get(card.exerciseDefinitionId) ?? null : null),
  };
}

export type MoodSpriteFacts = CardSpriteInput;

/** A completed exercise's reps before its reaction ([[sprites.workout-reactions]]). */
export const CARD_COMPLETION_REPS = 3;

// The done sets each card last played, and whether it held a 1RM record then, so a remount never replays them.
const playedByCard = new Map<string, { done: number; record: boolean }>();
export const __resetCardSpritesForTests = (): void => playedByCard.clear();

type MoodSpriteProps = {
  // Which card: a remount of the same card plays nothing it already played.
  id: string;
  facts: MoodSpriteFacts;
  lift: SpriteAnimation;
  // The exercise (definition) id, which orders its idle clips.
  seed: string;
  // The session, whose clock the card's long idle follows ([[sprites.sleep]]).
  sessionId: string;
  character: SpriteCharacter;
  size: number;
  testID: string;
  style?: StyleProp<ViewStyle>;
};

/**
 * A card's sprite: a BoGa lift performs reps at key moments through the
 * routine player; an Exercise Sprites lift demonstrates a rep or plays the
 * named reaction for its mood.
 */
export function MoodSprite(props: MoodSpriteProps) {
  const { lift } = props;
  return isBoGaAnimation(lift) ? <BoGaMoodSprite {...props} lift={lift} /> : <ImportedMoodSprite {...props} lift={lift} />;
}

// What started a cue: a newly done set (`record` when it took the card's 1RM record), the exercise's last set, or a tap.
type CardCue = { id: number; reps: number; kind: 'set' | 'complete' | 'tap'; record?: boolean };

/**
 * A card's cues: one rep for each newly done set, and the completion's reps
 * when the last set is done, from changes to its done count since this card
 * last played (none on its first mount); a tap plays one rep unless a cue is
 * playing. Each wakes the session's sprites; a tap always does, even when it
 * plays nothing. Reduce Motion plays nothing.
 */
function useCardCues(id: string, sessionId: string, { doneCount, oneRepMaxRecord, totalCount }: MoodSpriteFacts, reduced: boolean) {
  const nextId = useRef(0);
  const [cue, setCue] = useState<CardCue | undefined>(undefined);
  const { stage, wake, cueEnded } = useLongIdle(sessionId, true);
  useEffect(() => {
    const played = playedByCard.get(id);
    playedByCard.set(id, { done: doneCount, record: oneRepMaxRecord });
    if (played === undefined || doneCount <= played.done || reduced) return;
    const completes = totalCount > 0 && doneCount >= totalCount;
    const record = oneRepMaxRecord && !played.record;
    wake();
    setCue({ id: ++nextId.current, reps: completes ? CARD_COMPLETION_REPS : 1, kind: completes ? 'complete' : 'set', record });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doneCount, id, oneRepMaxRecord, reduced, totalCount]);
  const tap = () => {
    wake();
    if (!cue && !reduced) setCue({ id: ++nextId.current, reps: 1, kind: 'tap' });
  };
  const end = (ended: number, onEquipment: boolean) => {
    if (cue?.id === ended) cueEnded(onEquipment);
    setCue(current => (current?.id === ended ? undefined : current));
  };
  return { cue, tap, end, rest: stage };
}

/**
 * A BoGa card ([[sprites.placement]], [[sprites.workout-reactions]]): it waits through the
 * session's long idle ([[sprites.sleep]]); each newly done set plays one rep,
 * the exercise's last set three and then the card's reaction; a 1RM record's
 * Celebration follows the rep of the set that took it. A tap while idling plays one rep; a tap
 * during a cue changes nothing.
 */
function BoGaMoodSprite({ id, facts, lift, seed, sessionId, character, size, testID, style }: MoodSpriteProps & { lift: BoGaAnimation }) {
  const { reactions, routine } = useSpriteSettings();
  const reduced = useReducedMotion();
  const { cue, tap, end, rest } = useCardCues(id, sessionId, facts, reduced);
  const outcome = cardOutcome(facts);
  const reaction = outcome ? bogaClip(spriteReaction(reactions, lift, outcome)) : null;
  // The completion's reaction, or Celebration after the set that took the record; a tap plays the rep alone.
  const reacts = cue?.kind === 'complete' || (cue?.record === true && outcome === 'celebration');
  const routineCue = cue && { id: cue.id, reps: cue.reps, reaction: reacts ? reaction : null };
  return (
    <Pressable
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      onPress={tap}
      style={style}
      testID={`${testID}-replay`}>
      <BoGaRoutinePlayer
        character={character} cue={routineCue} key={lift} lift={lift} onCueEnd={end}
        onEquipmentSec={routine.onEquipmentSec} rest={rest} seed={seed} size={size} testID={testID}
      />
    </Pressable>
  );
}

/** An Exercise Sprites lift demonstrates a rep or plays the named reaction for its mood; a rep replays on each set done or tap. */
function ImportedMoodSprite({ facts, lift, character, size, testID, style }: MoodSpriteProps & { lift: ExerciseSpriteAnimation }) {
  const { reactions } = useSpriteSettings();
  const reduced = useReducedMotion();
  const outcome = cardOutcome(facts);
  const reaction = outcome ? spriteReaction(reactions, lift, outcome) : null;
  const idle = spriteReaction(reactions, lift, 'idle');
  // A set done mid-exercise plays its rep, unless it took the record and has a Celebration to play instead.
  const rep = facts.doneCount > 0 && !allSetsDone(facts) && !reaction;
  const cue = `${facts.doneCount}:${outcome ?? 'none'}`;
  const [replay, setReplay] = useState<{ count: number; cue: string | null }>({ count: 0, cue: null });
  const [finishedRep, setFinishedRep] = useState<string | null>(null);
  if (replay.cue !== null && replay.cue !== cue) setReplay({ ...replay, cue: null });
  if (finishedRep !== null && !rep) setFinishedRep(null);
  const repKey = `${cue}:${replay.count}`;
  const playingRep = rep && finishedRep !== repKey;
  const clip = playingRep ? null : reaction ?? idle;
  const onRepEnd = playingRep && idle && !reduced ? () => setFinishedRep(repKey) : undefined;
  const artwork = { character, size, testID };
  return (
    <Pressable
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      onPress={() => setReplay(({ count }) => ({ count: count + 1, cue }))}
      style={style}
      testID={`${testID}-replay`}>
      {clip
        ? <WorkoutReactionSprite {...artwork} animation={lift} clip={clip} key={`${repKey}:${clip}`} />
        : <ImportedCardSprite {...artwork} animation={lift} onEnd={onRepEnd} rep={playingRep} replayed={replay.cue === cue} key={repKey} />}
    </Pressable>
  );
}

function ImportedCardSprite({ animation, onEnd, rep, replayed, ...artwork }: {
  animation: ExerciseSpriteAnimation; onEnd?: () => void; rep: boolean; replayed: boolean; character: SpriteCharacter; size: number; testID: string;
}) {
  return animation === KETTLEBELL_SWING_ANIMATION
    ? <KettlebellSwingSprite {...artwork} onEnd={onEnd} repeat={replayed ? undefined : 1} standing={!rep && !replayed} />
    : <ExerciseRepSprite {...artwork} animation={animation} onEnd={onEnd} still={!rep} />;
}

/**
 * A session card's sprite ([[sprites.placement]]), at the session size: it
 * overhangs the header by an eighth of its size above and below, so a larger
 * sprite grows the header rather than covering the first set row.
 */
export function CardSprite({ card, lift, character, sessionId, size }: {
  card: SessionViewExerciseCard;
  lift: SpriteAnimation;
  character: SpriteCharacter;
  sessionId: string;
  size: number;
}) {
  return (
    <MoodSprite
      character={character}
      facts={card}
      id={card.id}
      lift={lift}
      seed={card.exerciseDefinitionId}
      sessionId={sessionId}
      size={size}
      style={{ marginVertical: -size / 8 }}
      testID={`session-view-exercise-${card.id}-sprite`}
    />
  );
}
