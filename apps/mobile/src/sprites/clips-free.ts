import { flattenedFx, grinding, type LiftClips } from './lift-clips';
import { REST_ASLEEP, REST_STAND, Timeline, type Effects, type Point, type Pose } from './rig';

// Reuse one motion path for the rep and its variations in the showcase.
// Equipment follows the hands, including when a bridge interrupts a rep.
function movement(start: Pose, middle: Pose, peak: Pose, prop?: Effects['prop'], beats = 5): LiftClips {
  const begin = () => new Timeline({ prop }).hold(start, 2);
  const lift = (steps: number) => begin().to(middle, steps).to(peak, steps);
  const lower = (t: Timeline) => t.to(middle, beats).to(start, beats).hold(start, 2).frames;
  return {
    waiting: () => begin().hold(start, 10).hold(start, 2, { eyes: 'closed' }).hold(start, 8).frames,
    rep: () => lower(lift(beats).hold(peak, 2)),
    first: () => lower(begin().hold(start, 6, { qmark: true }).to(middle, beats).to(peak, beats)),
    pr: () => lift(beats).hold(peak, 1, { flash: true }).hold(peak, 18, { gold: true, sparkle: true, cigar: true, shades: 0 }).frames,
    above: () => lower(lift(beats).hold(peak, 6, { sparkle: true, mouth: 'smirk' })),
    usual: () => lower(lift(beats + 1).hold(peak, 3, { eyes: 'flat' })),
    below: () => lower(begin().to(middle, beats).hold(middle, 6, grinding).to(peak, beats + 2, { sweat: true })),
    'way-below': () => begin().to(middle, beats).hold(middle, 8, grinding).to(start, beats).hold(start, 28, flattenedFx({ x: 5, y: 8 })).frames,
  };
}

const hinge: Pose = {
  head: [22, 13], neck: [18, 15], hip: [10, 20], knee: [16, 23], ankle: [14, 29], toe: [17, 29],
  elb: [16, 19.5], hand: [13, 23],
};
const swing: Pose = { ...REST_STAND, neck: [16, 11], head: [18, 6.5], elb: [19.5, 15], hand: [23, 18.5] };
const curl = (hand: Point, far: Point): Pose => ({
  ...REST_STAND, elb: [15, 15], hand, far: { elb: [11, 15], hand: far },
});
const raise = (angle: number): Pose => {
  const arm = (side: number) => {
    const joint = (length: number): Point => [15 + side * (2 + length * Math.sin(angle)), 11 + length * Math.cos(angle)];
    return { elb: joint(4.5), hand: joint(9) };
  };
  return { ...REST_STAND, neck: [15, 11], ...arm(1), far: arm(-1) };
};
const prone: Pose = {
  head: [25, 17], neck: [21, 18], hip: [13, 21], knee: [8, 24], ankle: [3, 27], toe: [4, 29],
  elb: [21, 28], hand: [26, 28], face: 'down', support: 1,
};
const side: Pose = { ...prone, elb: [16, 17], hand: [13, 20], far: { elb: [21, 28], hand: [26, 28] } };
const brace = (p: Pose) => movement(p, { ...p, hip: [13, 21.5] }, { ...p, hip: [13, 22], neck: [21, 18.5] }, undefined, 7);
const rope = (elb: Point, hand: Point): Pose => ({ ...REST_ASLEEP, head: [7, 26], neck: [11, 27], hip: [19, 27], elb, hand });
const press = (elb: Point, hand: Point): Pose => ({ ...REST_STAND, elb, hand });

// The anchored end is in front of the lifter. The hand moves up and
// forward on one circle, including interpolated samples between key poses.
export const LANDMINE_PIVOT: Point = [30, 29];
const radius = Math.hypot(12, 18);
export const landmineGrip = (x: number): Point => {
  const reach = Math.min(radius, Math.max(0, LANDMINE_PIVOT[0] - x));
  return [LANDMINE_PIVOT[0] - reach, LANDMINE_PIVOT[1] - Math.sqrt(radius ** 2 - reach ** 2)];
};
const landmine = (elbow: Point, x: number): Pose => ({ ...press(elbow, landmineGrip(x)), support: 1 });

export const FREE_LIFTS = {
  'kettlebell-swing': movement(hinge, swing, press([19, 10], [24, 10]), 'bell', 4),
  'dumbbell-biceps-curl': movement(curl([17, 19], [11, 19]), curl([20, 15], [15, 15]), curl([17, 11], [12, 11]), 'dumbbells'),
  'lu-raise': movement(raise(0.18), raise(Math.PI / 2), raise(2.88), 'plates', 7),
  'lying-face-pull': movement(rope([13, 22], [15, 18]), rope([14, 23], [11, 20]), rope([15, 25], [10, 24]), 'rope'),
  'landmine-press': movement(landmine([14.5, 15], 17), landmine([16, 13.5], 20), landmine([19, 10], 23.5), 'landmine'),
  plank: brace(prone),
  'side-plank': brace(side),
};
