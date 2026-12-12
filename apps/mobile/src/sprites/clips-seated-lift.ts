import { flattenedFx, grinding, type LiftClips } from './lift-clips';
import { easeOut, Timeline, type Effects, type Pose, type SeatedScene } from './rig';

export type SeatedLift = {
  scene: SeatedScene;
  start: Pose;
  midpoint: Pose;
  peak: Pose;
  rack: Pose;
  rest: Pose;
  unloaded?: Effects;
};

/** The seated lifts share rep timing and mood reactions around their own poses. */
export function seatedLiftClips({ scene, start, midpoint, peak, rack, rest, unloaded = {} }: SeatedLift): LiftClips {
  const reading = { ...rest, elb: [13, 17], hand: [16, 14] } satisfies Pose;
  const selfie = { ...rest, elb: [14, 15], hand: [19, 10] } satisfies Pose;
  const slump = { ...rest, head: [15, 13], neck: [13, 17] } satisfies Pose;
  const look = { ...start, head: [start.head[0] + 1, start.head[1]] } satisfies Pose;
  const seated = () => new Timeline({ scene });
  // Use a midpoint on each half of the arc to keep the limb near full length.
  const raise = (clip: Timeline, steps: number) => clip.to(midpoint, steps).to(peak, steps);
  const lower = (clip: Timeline, steps: number) => clip.to(midpoint, steps).to(start, steps);
  const cycle = (clip: Timeline, steps: number) => lower(raise(clip, steps), steps);

  const rep = () => lower(raise(seated().hold(start, 2), 3).hold(peak, 1), 3).hold(start, 2).frames;
  const waiting = () => seated()
    .hold(start, 10, { eyes: 'flat' }).hold(start, 2, { eyes: 'closed' })
    .hold(look, 6).hold(start, 4, { eyes: 'flat' }).frames;
  const first = () => seated()
    .hold(reading, 8, { ...unloaded, paper: 1, qmark: true }).hold(reading, 6, { ...unloaded, paper: 2, qmark: true })
    .to(rack, 4, unloaded).to(start, 3).to(midpoint, 4).hold(midpoint, 2).to(start, 3)
    .hold(start, 8, { mouth: 'smirk' }).frames;
  const pr = () => seated().hold(start, 3).to(midpoint, 5).to(peak, 3, {}, easeOut)
    .hold(peak, 1, { gold: true, flash: true })
    .hold(peak, 5, index => ({ gold: true, shades: 4 - index, sparkle: true }))
    .hold(peak, 22, { gold: true, shades: 0, sparkle: true, mouth: 'smirk', cigar: true }).frames;
  const above = () => cycle(cycle(seated().hold(start, 2), 2), 2).to(rack, 4)
    .to(selfie, 4, { ...unloaded, phone: true }).hold(selfie, 4, { ...unloaded, phone: true, mouth: 'smirk' })
    .hold(selfie, 1, { ...unloaded, phone: true, flash: true })
    .hold(selfie, 7, { ...unloaded, phone: true, mouth: 'smirk' })
    .to(rest, 3, unloaded).hold(rest, 3, { ...unloaded, mouth: 'smirk' }).frames;
  const usual = () => cycle(seated().hold(start, 3, { eyes: 'flat' }), 4)
    .hold(start, 6, { eyes: 'closed', mouth: 'open' }).hold(start, 8, { eyes: 'flat' }).frames;
  const below = () => seated().hold(start, 2).to(midpoint, 5, grinding).hold(midpoint, 9, grinding)
    .to(peak, 8, { red: true, mouth: 'grit', sweat: true })
    .to(midpoint, 3, { red: true, sweat: true }).to(start, 3, { red: true, sweat: true })
    .hold(start, 8, { red: true, eyes: 'flat', sweat: true }).frames;
  const flatten = flattenedFx({ x: 10, y: 8 });
  const wayBelow = () => seated().hold(start, 2).to(midpoint, 4, grinding).hold(midpoint, 9, grinding)
    .to(start, 3, { red: true }).to(rack, 4, { eyes: 'wide', sweat: true })
    .to(slump, 5, { ...unloaded, eyes: 'closed' }).hold(slump, 28, index => ({ ...unloaded, ...flatten(index) })).frames;
  return { rep, waiting, first, pr, above, usual, below, 'way-below': wayBelow };
}
