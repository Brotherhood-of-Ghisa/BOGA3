import {
  CARTWHEEL_FRAME_COUNT, CARTWHEEL_LAUNCH, CARTWHEEL_START, CARTWHEEL_TURN, platformCartwheelFrame,
} from '@/src/sprites/platform-cartwheel';
import { REST_STAND } from '@/src/sprites/rig';
import { FLOOR_JUMP_LAST_FRAME, floorJumpFrame, pickFloorJumpVariant } from '@/src/sprites/floor-jump';
import { advancePlatformMotion, reconcilePlatformMotion, startPlatformMotion } from '@/src/sprites/platform-motion';

describe('workout floor jump', () => {
  it('lands on the exact ledge when jumping in either direction', () => {
    for (const variant of [0, 1, 2]) {
      for (const y of [-300, 28, 300]) {
        const jump = { from: { x: 80, y: 0 }, to: { x: 280, y }, variant };
        expect(floorJumpFrame(jump, 0).at).toEqual(jump.from);
        expect(floorJumpFrame(jump, 2).at.y).toBeLessThan(jump.from.y);
        expect(floorJumpFrame(jump, FLOOR_JUMP_LAST_FRAME).at).toEqual(jump.to);
      }
    }
  });

  it('excludes the last move from the next draw', () => {
    expect(pickFloorJumpVariant(null, 0)).toBe(0);
    expect(pickFloorJumpVariant(0, 0)).toBe(1);
    expect(pickFloorJumpVariant(0, 0.99)).toBe(2);
  });
});

describe('exercise-card cartwheels', () => {
  it.each([
    [{ x: 290, y: 234 }, { x: 113, y: 117 }, true],
    [{ x: 113, y: 117 }, { x: 290, y: 234 }, false],
    [{ x: 290, y: 234 }, { x: 113, y: 312 }, true],
    // A 288pt card on a compact phone, anchored at 74% and 26%.
    [{ x: 213.12, y: 234 }, { x: 74.88, y: 312 }, true],
  ])('travels from %j to the measured edge %j', (from, to, mirrored) => {
    const jump = { from, to, variant: 0 };
    const sequence = Array.from({ length: CARTWHEEL_FRAME_COUNT }, (_, i) => platformCartwheelFrame(jump, i));
    const direction = mirrored ? -1 : 1;
    const rolls = sequence.slice(0, CARTWHEEL_LAUNCH + 1);
    expect(rolls.every(frame => frame.at.y === from.y)).toBe(true);
    expect(sequence.every(({ at }, i) => !i || (at.x - sequence[i - 1].at.x) * direction >= 0)).toBe(true);
    for (const pass of [0, 1, 2]) {
      const start = CARTWHEEL_START + pass * CARTWHEEL_TURN;
      const turn = rolls.slice(start, start + CARTWHEEL_TURN);
      const middle = turn[CARTWHEEL_TURN / 2].pose;
      expect(middle.face).toBe('inverted');
      expect(middle.ankle[1]).toBeLessThan(middle.hip[1]);
      expect(middle.far!.ankle![0] - middle.ankle[0]).toBeGreaterThan(12);
      for (const far of [false, true]) {
        const contacts = turn.flatMap(({ pose, at }) => {
          const [x, y] = far ? pose.far!.hand! : pose.hand;
          return y === 29 ? [at.x + direction * (x - 16)] : [];
        });
        expect(contacts.length).toBeGreaterThan(5);
        expect(Math.max(...contacts) - Math.min(...contacts)).toBeCloseTo(0);
      }
      expect((rolls[start + CARTWHEEL_TURN].at.x - rolls[start].at.x) * direction).toBeGreaterThan(25);
    }
    const air = sequence.slice(CARTWHEEL_LAUNCH + 1);
    expect(air.some(({ pose }) => pose.face === 'inverted')).toBe(true);
    expect(Math.min(...air.map(frame => frame.at.y))).toBeLessThan(Math.min(from.y, to.y) - 20);
    expect(sequence.at(-1)).toMatchObject({ at: to, mirrored, pose: REST_STAND });
  });
});

describe('platform movement', () => {
  const down = () => 0;
  const up = () => 0.99;

  it('waits on the gym box and jumps once the first card appears', () => {
    const waiting = startPlatformMotion([]);
    expect(waiting).toMatchObject({ from: 0, to: 0, phase: 'ready' });
    expect(advancePlatformMotion(waiting, down)).toBe(waiting);
    const jump = reconcilePlatformMotion(waiting, ['a']);
    expect(jump).toMatchObject({ from: 0, to: 1, phase: 'jump' });
    const landed = advancePlatformMotion(jump, down);
    expect(landed).toMatchObject({ to: 1, phase: 'reps' });
    expect(advancePlatformMotion(landed, down)).toMatchObject({ from: 1, to: 1, phase: 'jump' });
  });

  it('can go in both directions after reps and heads toward a newly created ledge', () => {
    const middle = {
      ...startPlatformMotion(['a', 'b', 'c']), from: 3, to: 2, goal: null, phase: 'reps' as const,
    };
    expect(advancePlatformMotion(middle, down).to).toBe(1);
    expect(advancePlatformMotion(middle, up).to).toBe(3);

    const added = reconcilePlatformMotion(middle, ['a', 'b', 'c', 'd', 'e']);
    expect(added).toMatchObject({ to: 2, goal: 'e', phase: 'reps' });
    const next = advancePlatformMotion(added, down);
    expect(next).toMatchObject({ from: 2, to: 3, goal: 'e', phase: 'jump' });
    expect(next.variant).not.toBe(middle.variant);
    expect(reconcilePlatformMotion(next, [...next.ids])).toEqual(next);
    expect(reconcilePlatformMotion(next, next.ids)).toBe(next);
  });

  it('finds a valid next landing when a card or a pending destination is removed', () => {
    const start = { ...startPlatformMotion(['a', 'b', 'c']), from: 2, to: 3 };
    const added = reconcilePlatformMotion(start, ['a', 'b', 'c', 'd']);
    const removed = reconcilePlatformMotion(added, ['a', 'b']);
    expect(removed).toMatchObject({ ids: ['a', 'b'], from: 2, to: 1, goal: null, phase: 'jump' });
    const empty = reconcilePlatformMotion(removed, []);
    expect(empty).toMatchObject({ ids: [], from: 0, to: 0, goal: null, phase: 'ready' });
  });
});
