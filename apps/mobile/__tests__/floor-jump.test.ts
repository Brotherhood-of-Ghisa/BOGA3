import { CARTWHEEL_FRAME_COUNT, platformCartwheelFrame } from '@/src/sprites/platform-cartwheel';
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
    [{ x: 290, y: 234 }, { x: 113, y: 117 }, false],
    [{ x: 113, y: 117 }, { x: 290, y: 234 }, true],
    [{ x: 290, y: 234 }, { x: 113, y: 312 }, false],
  ])('travels from %j to the measured edge %j', (from, to, mirrored) => {
    const jump = { from, to, variant: 0 };
    const sequence = Array.from({ length: CARTWHEEL_FRAME_COUNT }, (_, i) => platformCartwheelFrame(jump, i));
    const inversions = sequence.filter(({ angle }, i) => {
      const inverted = (angle: number) => Math.cos(angle) < -0.9;
      return i > 0 && inverted(angle) && !inverted(sequence[i - 1].angle);
    });

    expect(inversions).toHaveLength(4);
    for (const { at, angle, pose } of inversions.slice(0, 3)) {
      const contact = ([x, y]: readonly number[]) => Math.sin(angle) * (x - 16) + Math.cos(angle) * (y - 16);
      expect(at.y + Math.max(contact(pose.hand), contact(pose.far!.hand!)) + 1).toBeCloseTo(from.y);
    }
    expect(Math.abs(inversions[3].at.x - to.x)).toBeLessThan(Math.abs(inversions[2].at.x - to.x));
    const last = sequence.at(-1)!;
    expect(last.mirrored).toBe(mirrored);
    expect(last.at.x).toBeCloseTo(to.x);
    expect(last.at.y + 14).toBeCloseTo(to.y);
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
