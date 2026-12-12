import { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet } from 'react-native';
import { useReducedMotion } from 'react-native-reanimated';

import { uiSpace } from '@/components/ui/tokens';
import type { SessionViewExerciseCard } from '@/src/session-recorder/session-view-model';
import { isBoGaAnimation, type SpriteAnimation } from '@/src/sprites/animations';
import { lastLoggedSet, type LoggedSet } from '@/src/sprites/last-activity';
import type { RestSleepState } from '@/src/sprites/mood';

import { useDefinitionLifts, useRecentForm } from './card-sprite';
import { BoGaStage, SpriteStage, STANDING_SPRITE_SIZE, useSpriteSleep, type SpriteCue } from './sprite-set-playback';

/** Every play of the Bottom sprite is this many reps, whatever the set logged ([[sprites.bottom-replay]]). */
export const BOTTOM_SPRITE_REPS = 3;
const SPRITE_ID = 'session-bottom-sprite';
const NO_IDS: readonly string[] = [];

// The log each session's Bottom sprite last played, so a remount never replays it.
const playedLogBySession = new Map<string, string>();
export const __resetBottomSpriteForTests = (): void => playedLogBySession.clear();

export type BottomSpriteSet = {
  exerciseDefinitionId: string;
  oneRepMaxKg: number | null;
  // Which log this is; null for a set no log on this run of the app names, which only a tap plays.
  logKey: string | null;
};

type BottomCard = Pick<SessionViewExerciseCard, 'exerciseDefinitionId' | 'rows'>;

/**
 * The set the Bottom sprite replays: the session's last logged set once the
 * overview shows it done, else the last done set in card order (after an app
 * restart, when no log is kept). Null before any set is done.
 */
export function bottomSpriteSet(cards: readonly BottomCard[], logged: LoggedSet | null): BottomSpriteSet | null {
  const holds = (card: BottomCard, setId?: string) =>
    card.rows.some(row => row.done && (setId === undefined || row.id === setId));
  const loggedCard = logged ? cards.find(card => holds(card, logged.setId)) : undefined;
  if (logged && loggedCard) {
    return { exerciseDefinitionId: loggedCard.exerciseDefinitionId, oneRepMaxKg: logged.oneRepMaxKg, logKey: `${logged.setId}@${logged.atMs}` };
  }
  const lastDone = [...cards].reverse().find(card => holds(card));
  return lastDone ? { exerciseDefinitionId: lastDone.exerciseDefinitionId, oneRepMaxKg: null, logKey: null } : null;
}

function useBottomSpritePlayback(sessionId: string, cards: readonly BottomCard[], rest: RestSleepState) {
  const lifts = useDefinitionLifts();
  const reduced = useReducedMotion();
  const target = bottomSpriteSet(cards, lastLoggedSet(sessionId));
  const lift = target ? lifts.get(target.exerciseDefinitionId) ?? null : null;
  const form = useRecentForm(lift && target ? [target.exerciseDefinitionId] : NO_IDS);
  const { asleep, wake } = useSpriteSleep({ rest, sessionId }, true);
  const nextId = useRef(0);
  const [cue, setCue] = useState<SpriteCue | undefined>(undefined);
  const result = target?.oneRepMaxKg ?? null;
  const logKey = lift ? target?.logKey ?? null : null;

  // A newer log than the one last played plays once; reduced motion keeps the still frame.
  useEffect(() => {
    if (logKey === null || playedLogBySession.get(sessionId) === logKey) return;
    playedLogBySession.set(sessionId, logKey);
    if (!reduced) setCue({ id: ++nextId.current, reps: BOTTOM_SPRITE_REPS, result });
  }, [logKey, reduced, result, sessionId]);

  const replay = () => {
    wake();
    if (lift && !reduced) setCue({ id: ++nextId.current, reps: BOTTOM_SPRITE_REPS, result });
  };
  const end = (id: number) => setCue(current => (current?.id === id ? undefined : current));
  const recentBestsKg = form && target ? form.get(target.exerciseDefinitionId) ?? [] : null;
  return { asleep, cue, end, lift, recentBestsKg, replay };
}

/**
 * Which BoGa character plays: the same one from no lift into the first, so
 * that bridges too; another lift is another character.
 */
function useCharacterKey(lift: SpriteAnimation | null): number {
  const [character, setCharacter] = useState<{ lift: SpriteAnimation | null; key: number }>({ lift, key: 0 });
  if (lift === null || lift === character.lift) return character.key;
  const next = { lift, key: character.lift === null ? character.key : character.key + 1 };
  setCharacter(next);
  return next.key;
}

/**
 * The overview's Bottom sprite ([[sprites.bottom-replay]]): one 64 pt sprite
 * standing on + Add exercise. It plays the last logged set's lift, 3 reps then
 * its recent-form reaction, idles, and sleeps by [[sprites.sleep]]; a tap
 * replays it and wakes it. A BoGa lift, or no lift, plays through the routine
 * player, so even standing with nothing in hand bridges into sleep and back.
 */
export function SessionBottomSprite({ cards, rest, sessionId }: {
  cards: readonly BottomCard[];
  rest: RestSleepState;
  sessionId: string;
}) {
  const { asleep, cue, end, lift, recentBestsKg, replay } = useBottomSpritePlayback(sessionId, cards, rest);
  const characterKey = useCharacterKey(lift);
  const stage = { asleep, cue, end, recentBestsKg, testID: SPRITE_ID };
  return (
    <Pressable
      accessibilityLabel="Replay last exercise"
      accessibilityRole="button"
      onPress={replay}
      style={styles.slot}
      testID={`${SPRITE_ID}-replay`}>
      {lift !== null && !isBoGaAnimation(lift)
        ? <SpriteStage {...stage} key={lift} lift={lift} />
        : <BoGaStage {...stage} key={characterKey} lift={lift} />}
    </Pressable>
  );
}

// As on the exercise page: the feet meet the button's top across the scroll's
// `uiSpace.md` gap, and the rig's floor is two sprite pixels above the frame's foot.
const styles = StyleSheet.create({
  slot: { alignSelf: 'center', marginBottom: -uiSpace.md - (STANDING_SPRITE_SIZE * 2) / 32 },
});
