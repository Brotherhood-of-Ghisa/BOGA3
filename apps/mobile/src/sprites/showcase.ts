import { SPRITE_ANIMATION_LABELS, SPRITE_ANIMATIONS, type SpriteAnimation } from './animations';
import { cardClipId, type ClipId } from './clips';
import { COMPLETION_CLIPS, type CompletionClipId } from './completion-clips';
import { IDLE_CLIP_IDS, type IdleClipId } from './idle-clips';
import type { CardMood } from './lift-clips';
import type { LongIdleStage } from './mood';

/**
 * The animation showcase ([[sprites.showcase]]): pick a lift and
 * trigger any state the routine player can play, from the frame on screen.
 * A state is a rest stage the player settles into, or a cue it performs
 * (reps, a set reaction, a completion reaction, an idle clip) before it
 * settles into Waiting.
 */

export const SHOWCASE_LIFTS: readonly SpriteAnimation[] = SPRITE_ANIMATIONS;

export const showcaseLiftLabel = (lift: SpriteAnimation): string => SPRITE_ANIMATION_LABELS[lift];

export const SHOWCASE_MAX_REPS = 10;
export const SHOWCASE_DEFAULT_REPS = 3;

type SetReaction = Exclude<CardMood, 'waiting' | 'rep'>;

export type ShowcaseState =
  | { kind: 'rest'; stage: LongIdleStage }
  | { kind: 'reps' }
  | { kind: 'set-reaction'; mood: SetReaction }
  | { kind: 'completion'; clip: CompletionClipId }
  | { kind: 'idle'; clip: IdleClipId };

export type ShowcaseOption = { value: string; label: string; state: ShowcaseState };
export type ShowcaseGroup = { key: string; title: string; options: readonly ShowcaseOption[] };

const REST_LABELS: Readonly<Record<LongIdleStage, string>> = {
  waiting: 'Waiting', bored: 'Bored', sitting: 'Sitting', asleep: 'Asleep', 'getting-up': 'Getting up',
};
const SET_REACTION_LABELS: Readonly<Record<SetReaction, string>> = {
  first: 'First', pr: 'PR', above: 'Above usual', usual: 'Usual', below: 'Below usual', 'way-below': 'Way below',
};
const COMPLETION_LABELS: Readonly<Record<CompletionClipId, string>> = {
  'fist-pump': 'Fist pump', slump: 'Slump', sunglasses: 'Sunglasses', 'victory-selfie': 'Victory selfie',
  'seeing-ghosts': 'Seeing ghosts', wipeout: 'Wipeout', medal: 'Medal', celebration: 'Cheer', defeat: 'Defeat',
};
const IDLE_LABELS: Readonly<Record<IdleClipId, string>> = {
  'idle/phone-scroll': 'Phone scroll', 'idle/fidget': 'Fidget', 'idle/thinking': 'Thinking',
  'idle/keepy-uppies': 'Keepy-uppies', 'idle/juggling': 'Juggling', 'idle/dancing': 'Dancing',
  'idle/scratching': 'Scratching', 'idle/mirror-check': 'Mirror check',
};

const optionsOf = <K extends string>(labels: Readonly<Record<K, string>>, keys: readonly K[], state: (key: K) => ShowcaseState, prefix: string) =>
  keys.map((key) => ({ value: prefix ? `${prefix}:${key}` : key, label: labels[key], state: state(key) }));

/** Every state the showcase can trigger, grouped as the screen shows them. */
export const SHOWCASE_GROUPS: readonly ShowcaseGroup[] = [
  {
    key: 'rest', title: 'Rest',
    options: optionsOf(REST_LABELS, Object.keys(REST_LABELS) as LongIdleStage[], (stage) => ({ kind: 'rest', stage }), 'rest'),
  },
  {
    key: 'set-reaction', title: 'Set reaction',
    options: optionsOf(SET_REACTION_LABELS, Object.keys(SET_REACTION_LABELS) as SetReaction[], (mood) => ({ kind: 'set-reaction', mood }), 'set'),
  },
  {
    key: 'completion', title: 'Completion reaction',
    options: optionsOf(COMPLETION_LABELS, Object.keys(COMPLETION_CLIPS) as CompletionClipId[], (clip) => ({ kind: 'completion', clip }), 'completion'),
  },
  {
    key: 'idle', title: 'Idle',
    // Idle clip ids already say `idle/`.
    options: optionsOf(IDLE_LABELS, IDLE_CLIP_IDS, (clip) => ({ kind: 'idle', clip }), ''),
  },
];

/** A cue for the routine player (`BoGaCue`): reps, or with none a reaction alone. */
export type ShowcaseCue = { id: number; reps: number; reaction: ClipId | null };

/** What the player is asked to play: a rest stage, or a cue before Waiting. */
export type ShowcaseRequest = { rest: LongIdleStage; cue?: ShowcaseCue };

export const INITIAL_SHOWCASE: ShowcaseRequest = { rest: 'waiting' };

const reactionClip = (lift: SpriteAnimation, state: Exclude<ShowcaseState, { kind: 'rest' | 'reps' }>): ClipId => {
  if (state.kind === 'set-reaction') return cardClipId(lift, state.mood);
  return state.clip;
};

/**
 * The request after a trigger. A rest stage drops any cue; anything else is a
 * new cue (a fresh id, so the same state triggers again from the frame on
 * screen), after which the character waits.
 */
export function triggerShowcase(previous: ShowcaseRequest, lift: SpriteAnimation, state: ShowcaseState, reps: number): ShowcaseRequest {
  if (state.kind === 'rest') return { rest: state.stage };
  const id = (previous.cue?.id ?? 0) + 1;
  if (state.kind === 'reps') return { rest: 'waiting', cue: { id, reps, reaction: null } };
  return { rest: 'waiting', cue: { id, reps: 0, reaction: reactionClip(lift, state) } };
}

/** What the player shows: the clip, and where in the routine the frame sits. */
export type ShowcaseShown = {
  clip: ClipId; bridge: boolean; transit: 'exit' | 'entry' | null; repeat: number; frame: number; frames: number;
};

/** The inspector's line: `bridge → idle/juggling`, `squat/rep × 3`, then the frame. */
export function describeShown({ clip, bridge, transit, repeat, frame, frames }: ShowcaseShown): string {
  const lead = transit ?? (bridge ? 'bridge' : null);
  const what = `${lead ? `${lead} → ` : ''}${clip}${repeat > 1 ? ` × ${repeat}` : ''}`;
  return `${what} · ${frame + 1}/${frames}`;
}

/** Playback speeds, as a share of 12 fps; 0 is paused, where the showcase steps one frame at a time. */
export const SHOWCASE_SPEEDS = [0, 0.25, 0.5, 1] as const;
export type ShowcaseSpeed = (typeof SHOWCASE_SPEEDS)[number];
export const SPEED_LABELS: Readonly<Record<ShowcaseSpeed, string>> = { 0: 'Paused', 0.25: '¼×', 0.5: '½×', 1: '1×' };
