import type { BoGaAnimation } from '../../../src/sprites/animations';
import { cardClipId, CARD_CLIP_IDS, clipById, isClipId, type ClipId, type TimerClipId } from '../../../src/sprites/clips';
import { COMPLETION_CLIPS } from '../../../src/sprites/completion-clips';
import { IDLE_CLIP_IDS, STANDING_CLIP_ID, STANDING_CLIPS } from '../../../src/sprites/idle-clips';
import { CARD_MOODS } from '../../../src/sprites/lift-clips';
import { BORED_CLIP_ID, GETTING_UP_CLIP_ID, SITTING_CLIP_ID } from '../../../src/sprites/long-idle';
import { SPRITE_REACTION_PICKERS } from '../../../src/sprites/reactions';
import type { Keyframe } from '../../../src/sprites/rig';
import { clipSegment, routine } from '../../../src/sprites/routine';
import { SHOWCASE_LIFTS } from '../../../src/sprites/showcase';

/** Which clips the gallery offers on their own, and which a strip export draws. */

// `satisfies` makes a new timer clip fail the typecheck until it is listed here.
const TIMER_CLIP_IDS = Object.keys(
  { resting: true, ready: true, over: true, asleep: true, round: true } satisfies Record<TimerClipId, true>,
) as TimerClipId[];

const COMPLETION_IDS = Object.keys(COMPLETION_CLIPS) as (keyof typeof COMPLETION_CLIPS)[];

/** The BoGa reactions Settings can assign, on their own. */
const REACTION_IDS = SPRITE_REACTION_PICKERS.flatMap(({ options }) =>
  options.flatMap((option) => (option.library === 'boga' && isClipId(option.value) ? [option.value] : [])));

/** Every clip that is nobody's lift, for the player with nothing in hand. */
export const STANDALONE_CLIP_IDS: readonly ClipId[] = [...new Set<ClipId>(
  [...REACTION_IDS, ...COMPLETION_IDS, ...(Object.keys(STANDING_CLIPS) as ClipId[]), ...TIMER_CLIP_IDS],
)];

export const ALL_CLIP_IDS: readonly ClipId[] = [...CARD_CLIP_IDS, ...STANDALONE_CLIP_IDS];

/**
 * The default export: every lift's rep, the set reactions (on the first lift),
 * every completion reaction and idle clip, and every long-idle stage, once.
 */
export const DEFAULT_CLIP_IDS: readonly ClipId[] = [
  ...SHOWCASE_LIFTS.map((lift) => cardClipId(lift, 'rep')),
  ...CARD_MOODS.filter((mood) => mood !== 'rep' && mood !== 'waiting').map((mood) => cardClipId(SHOWCASE_LIFTS[0], mood)),
  ...COMPLETION_IDS,
  ...IDLE_CLIP_IDS,
  STANDING_CLIP_ID, BORED_CLIP_ID, SITTING_CLIP_ID, 'asleep', GETTING_UP_CLIP_ID,
];

const known = (id: string): ClipId => {
  if (!isClipId(id)) throw new Error(`Unknown clip "${id}". Known: ${ALL_CLIP_IDS.join(', ')}`);
  return id;
};

const liftOf = (id: string): BoGaAnimation | undefined => SHOWCASE_LIFTS.find((lift) => lift === id.split('/')[0]);

export const clipKeyframes = (id: string): readonly Keyframe[] => clipById(known(id)).keyframes;

/**
 * `from..to`: what the routine plays from a frame of `from` (its last, or
 * `from@n`, counted from 1) into `to`, through any bridge, exit or entry, on
 * the lift either id names.
 */
export const transitionKeyframes = (spec: string): readonly Keyframe[] => {
  const match = /^([^@]+?)(?:@(\d+))?\.\.(.+)$/.exec(spec);
  if (!match) throw new Error(`A transition is "from..to" or "from@frame..to", not "${spec}".`);
  const [, from, at, to] = match;
  const lift = liftOf(from) ?? liftOf(to);
  const played = clipSegment(known(from), 1, lift).keyframes;
  const onScreen = played[at === undefined ? played.length - 1 : Number(at) - 1];
  if (!onScreen) throw new Error(`"${from}" has frames 1 to ${played.length}, not ${at}.`);
  return routine(onScreen, [clipSegment(known(to), 1, lift)]).frames;
};
