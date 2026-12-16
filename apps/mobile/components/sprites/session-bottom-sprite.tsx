import { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet } from 'react-native';
import { useReducedMotion } from 'react-native-reanimated';

import { uiSpace } from '@/components/ui/tokens';
import type { SessionViewExerciseCard } from '@/src/session-recorder/session-view-model';
import { isBoGaAnimation } from '@/src/sprites/animations';
import { lastLoggedSet, type LoggedSet } from '@/src/sprites/last-activity';

import { setOutcome } from '@/src/sprites/mood';

import { useDefinitionLifts } from './card-sprite';
import { BoGaStage, SpriteStage, STANDING_SPRITE_SIZE, useLongIdle, type SpriteCue } from './sprite-set-playback';
import { pressableSprite, WalkLane } from './walk-lane';

/** Every play of the Bottom sprite is this many reps, whatever the set logged ([[sprites.bottom-replay]]). */
export const BOTTOM_SPRITE_REPS = 3;
const SPRITE_ID = 'session-bottom-sprite';

// The log each session's Bottom sprite last played, so a remount never replays it.
const playedLogBySession = new Map<string, string>();
export const __resetBottomSpriteForTests = (): void => playedLogBySession.clear();

export type BottomSpriteSet = {
  exerciseDefinitionId: string;
  // The set is the session's 1RM record set, the one reaction a set earns ([[mood.card-mood]]).
  oneRepMaxRecord: boolean;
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
  const loggedRow = (card: BottomCard) => card.rows.find(row => row.done && row.id === logged?.setId);
  const loggedCard = logged ? cards.find(card => loggedRow(card) !== undefined) : undefined;
  if (logged && loggedCard) {
    return {
      exerciseDefinitionId: loggedCard.exerciseDefinitionId,
      oneRepMaxRecord: loggedRow(loggedCard)?.oneRepMaxRecord ?? false,
      logKey: `${logged.setId}@${logged.atMs}`,
    };
  }
  const lastDone = [...cards].reverse().find(card => card.rows.some(row => row.done));
  const lastRow = lastDone?.rows.findLast(row => row.done);
  return lastDone ? { exerciseDefinitionId: lastDone.exerciseDefinitionId, oneRepMaxRecord: lastRow?.oneRepMaxRecord ?? false, logKey: null } : null;
}

function useBottomSpritePlayback(sessionId: string, cards: readonly BottomCard[]) {
  const lifts = useDefinitionLifts();
  const reduced = useReducedMotion();
  const target = bottomSpriteSet(cards, lastLoggedSet(sessionId));
  const lift = target ? lifts.get(target.exerciseDefinitionId) ?? null : null;
  const { stage, wake, cueEnded } = useLongIdle(sessionId, true);
  const nextId = useRef(0);
  const [cue, setCue] = useState<SpriteCue | undefined>(undefined);
  const outcome = setOutcome(target?.oneRepMaxRecord ?? false);
  const logKey = lift ? target?.logKey ?? null : null;

  // A newer log than the one last played plays once; reduced motion keeps the still frame.
  useEffect(() => {
    if (logKey === null || playedLogBySession.get(sessionId) === logKey) return;
    playedLogBySession.set(sessionId, logKey);
    if (!reduced) setCue({ id: ++nextId.current, reps: BOTTOM_SPRITE_REPS, outcome });
  }, [logKey, reduced, outcome, sessionId]);

  const replay = () => {
    wake();
    if (lift && !reduced) setCue({ id: ++nextId.current, reps: BOTTOM_SPRITE_REPS, outcome });
  };
  const end = (id: number, onEquipment = false) => {
    if (cue?.id === id) cueEnded(onEquipment);
    setCue(current => (current?.id === id ? undefined : current));
  };
  // A set undone mid-play leaves no lift to play it: drop it, so it never replays when the lift returns.
  if (!lift && cue) setCue(undefined);
  return { rest: stage, cue, end, lift, replay, seed: target?.exerciseDefinitionId ?? '' };
}

/**
 * The overview's Bottom sprite ([[sprites.bottom-replay]]): one 64 pt sprite
 * on + Add exercise; a BoGa one walks along it between idles. It plays the last logged set's lift, 3 reps then
 * Celebration if it took the 1RM record, then waits through the long idle
 * ([[sprites.sleep]]); a tap replays it and wakes it. A BoGa lift, or no lift, plays through the routine
 * player, so even standing with nothing in hand bridges into sleep and back;
 * another lift, or none, is another character.
 */
export function SessionBottomSprite({ cards, endInset, sessionId }: {
  cards: readonly BottomCard[];
  // Points at the row's right end beside + Add exercise (its incognito button), which it never walks onto.
  endInset?: number;
  sessionId: string;
}) {
  const { rest, cue, end, lift, replay, seed } = useBottomSpritePlayback(sessionId, cards);
  const stage = { cue, end, rest, seed, testID: SPRITE_ID };
  const press = { onPress: replay, label: REPLAY_LABEL, testID: `${SPRITE_ID}-replay` };
  if (lift === null || isBoGaAnimation(lift)) {
    return (
      <WalkLane endInset={endInset} rest="centre">
        {(walk) => <BoGaStage {...stage} key={lift ?? 'none'} lift={lift} walk={walk} wrap={pressableSprite(press)} />}
      </WalkLane>
    );
  }
  return (
    <Pressable accessibilityLabel={REPLAY_LABEL} accessibilityRole="button" onPress={replay} style={styles.slot} testID={press.testID}>
      <SpriteStage {...stage} key={lift} lift={lift} />
    </Pressable>
  );
}

const REPLAY_LABEL = 'Replay last exercise';

// As on the exercise page: the feet meet the button's top across the scroll's
// `uiSpace.md` gap, and the rig's floor is two sprite pixels above the frame's foot.
const styles = StyleSheet.create({
  slot: { alignSelf: 'center', marginBottom: -uiSpace.md - (STANDING_SPRITE_SIZE * 2) / 32 },
});
