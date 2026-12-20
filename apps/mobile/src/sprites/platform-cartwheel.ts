import type { FloorJump } from './floor-jump';
import { farPoint, lerp, mixPose, REST_STAND, type FarJoint, type Point, type Pose } from './rig';

export const CARTWHEEL_SIZE = 32;
export const CARTWHEEL_TURN = 36;
export const CARTWHEEL_START = 8;
export const CARTWHEEL_LAUNCH = CARTWHEEL_START + CARTWHEEL_TURN * 3;
const AIR = 20;
const RECOVER = 9;
export const CARTWHEEL_FRAME_COUNT = CARTWHEEL_LAUNCH + AIR + RECOVER + 1;

// In a rightward turn the lead foot, two hands and landing foot touch
// the ledge at x=21,32,40,51 in world units. Move the body past each
// planted contact. A leftward turn mirrors the whole sequence.
const ready: Pose = {
  head: [16, 6], neck: [16, 11], hip: [16, 18],
  elb: [20, 7], hand: [22, 3], knee: [19, 23], ankle: [21, 29], toe: [23, 29],
  far: { elb: [12, 7], hand: [10, 3], knee: [13, 23], ankle: [11, 29], toe: [9, 29] },
};

const entry: { tick: number; travel: number; pose: Pose }[] = [
  { tick: 0, travel: 0, pose: ready },
  { tick: 5, travel: 2, pose: {
    head: [21, 9], neck: [18, 12], hip: [14, 19],
    elb: [23, 11], hand: [27, 9], knee: [19, 23], ankle: [19, 29], toe: [21, 29],
    far: { elb: [18, 7], hand: [16, 3], knee: [11, 24], ankle: [9, 29], toe: [7, 29] },
  } },
  { tick: 9, travel: 6, pose: {
    head: [24, 17], neck: [19, 16], hip: [12, 19], face: 'down',
    elb: [23, 19], hand: [26, 23], knee: [15, 24], ankle: [15, 29], toe: [17, 29],
    far: { elb: [23, 13], hand: [27, 12], knee: [8, 21], ankle: [4, 24], toe: [3, 25] },
  } },
  { tick: 12, travel: 10, pose: {
    head: [23, 22], neck: [19, 20], hip: [12, 18], face: 'down',
    elb: [21, 24], hand: [22, 29], knee: [12, 23], ankle: [11, 29], toe: [13, 29],
    far: { elb: [24, 20], hand: [28, 23], knee: [7, 16], ankle: [3, 13], toe: [2, 12] },
  } },
  { tick: 15, travel: 15, pose: {
    head: [18, 24], neck: [16, 20], hip: [12, 13], face: 'inverted',
    elb: [16, 25], hand: [17, 29], knee: [7, 16], ankle: [3, 20], toe: [2, 21],
    far: { elb: [21, 24], hand: [25, 29], knee: [13, 8], ankle: [16, 3], toe: [17, 2] },
  } },
  { tick: 18, travel: 20, pose: {
    head: [16, 24], neck: [16, 20], hip: [16, 12], face: 'inverted',
    elb: [14, 25], hand: [12, 29], knee: [11, 9], ankle: [7, 5], toe: [5, 4],
    far: { elb: [18, 25], hand: [20, 29], knee: [21, 9], ankle: [25, 5], toe: [27, 4] },
  } },
];

const reflect = ([x, y]: Point): Point => [32 - x, y];

// The kicking leg lands first. Exchange the near and far limbs so neither
// one crosses through the other as the second hand takes the weight.
function exitPose(pose: Pose): Pose {
  const far = (joint: FarJoint) => reflect(farPoint(pose, joint));
  return {
    head: reflect(pose.head), neck: reflect(pose.neck), hip: reflect(pose.hip),
    face: pose.face === 'down' ? 'up' : pose.face,
    elb: far('elb'), hand: far('hand'), knee: far('knee'), ankle: far('ankle'), toe: far('toe'),
    far: { elb: reflect(pose.elb), hand: reflect(pose.hand), knee: reflect(pose.knee), ankle: reflect(pose.ankle), toe: reflect(pose.toe) },
  };
}

function turnFrame(index: number) {
  const tick = Math.min(index, CARTWHEEL_TURN - index);
  const next = entry.findIndex(point => point.tick >= tick);
  const a = entry[Math.max(0, next - 1)];
  const b = entry[next];
  const t = next === 0 ? 0 : (tick - a.tick) / (b.tick - a.tick);
  const pose = mixPose(a.pose, b.pose, t);
  const travel = lerp(a.travel, b.travel, t);
  return index > CARTWHEEL_TURN / 2 ? { pose: exitPose(pose), travel: 40 - travel } : { pose, travel };
}

const turn = Array.from({ length: CARTWHEEL_TURN }, (_, i) => turnFrame(i));
const landing: Pose = {
  head: [19, 10], neck: [17, 14], hip: [13, 21],
  elb: [21, 16], hand: [25, 14], knee: [19, 24], ankle: [16, 29], toe: [18, 29],
  far: { elb: [12, 15], hand: [8, 14], knee: [12, 24], ankle: [10, 29], toe: [12, 29] },
};

function airborne(t: number) {
  const phase = t * CARTWHEEL_TURN;
  const i = Math.floor(phase);
  const pose = mixPose(turn[i].pose, turn[(i + 1) % CARTWHEEL_TURN].pose, phase - i);
  return t <= 0.8 ? pose : mixPose(pose, landing, (t - 0.8) * 5);
}

export function platformCartwheelFrame({ from, to }: FloorJump, index: number) {
  const distance = to.x - from.x;
  const direction = Math.sign(distance);
  // On compact cards shorten the airborne gap first. The three grounded
  // turns each need 40 points to keep the planted hands still.
  const stride = Math.min(40, Math.abs(distance) / 3) * direction;
  const elapsed = Math.max(0, index - CARTWHEEL_START);
  const pass = Math.floor(elapsed / CARTWHEEL_TURN);
  const frame = turn[elapsed % CARTWHEEL_TURN];
  const flight = Math.max(0, Math.min(1, (index - CARTWHEEL_LAUNCH) / AIR));
  // Give the parabola 25 points of clearance above the higher edge, even
  // when the next card is much taller than the one we leave.
  const arc = (5 + Math.sqrt(25 + Math.abs(to.y - from.y))) ** 2;
  const takeoff = from.x + stride * 3;
  const x = pass < 3 ? from.x + stride * (pass + frame.travel / 40) : lerp(takeoff, to.x, flight);
  const y = lerp(from.y, to.y, flight) - arc * flight * (1 - flight);
  const pose = index < CARTWHEEL_START ? mixPose(REST_STAND, ready, index / CARTWHEEL_START)
    : flight === 1 ? mixPose(landing, REST_STAND, (index - CARTWHEEL_LAUNCH - AIR) / RECOVER)
    : pass < 3 ? frame.pose : airborne(flight);
  return { at: { x, y }, pose, mirrored: direction < 0 };
}
