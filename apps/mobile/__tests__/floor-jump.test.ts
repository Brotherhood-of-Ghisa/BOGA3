import { FLOOR_JUMP_LAST_FRAME, floorEquipment, floorJumpFrame, pickFloorJumpVariant } from '@/src/sprites/floor-jump';
import { advancePlatformMotion, reconcilePlatformMotion, startPlatformMotion } from '@/src/sprites/platform-motion';

describe('workout floor jump', () => {
  it('lands on the exact ledge when jumping in either direction', () => {
    for (const variant of [0, 1, 2]) {
      for (const y of [-28, 28]) {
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

  it.each([
    ['Lat Pulldown', null, 'cable'],
    ['Cable Bench Press', 'bench', 'cable'],
    ['Barbell Bench Press', null, 'bench'],
    ['Pull-up', null, 'pullup'],
    ['Dumbbell Row', 'pullup', 'weights'],
    ['Coach favourite', 'pushdown', 'cable'],
    ['Mystery lift', null, 'weights'],
  ])('decorates %s with %s as its optional sprite assignment', (name, animation, equipment) => {
    expect(floorEquipment(name, animation)).toBe(equipment);
  });
});

describe('platform movement', () => {
  const down = () => 0;
  const up = () => 0.99;

  it('hops on the ground when empty and moves to the first ledge after an add', () => {
    const ground = startPlatformMotion([]);
    const hop = advancePlatformMotion(ground, down);
    expect(hop).toMatchObject({ from: 0, to: 0, step: 1, phase: 'jump' });
    const added = reconcilePlatformMotion(hop, ['a']);
    const jump = advancePlatformMotion(added, down);
    expect(jump).toMatchObject({ from: 0, to: 1, phase: 'jump' });
    expect(advancePlatformMotion(jump, down)).toMatchObject({ to: 1, phase: 'reps' });
  });

  it('can go in both directions after reps and heads toward a newly created ledge', () => {
    const start = startPlatformMotion(['a', 'b', 'c']);
    const top = advancePlatformMotion(start, down);
    const jumpDown = advancePlatformMotion(top, up);
    const middle = advancePlatformMotion(jumpDown, down);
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
    const start = startPlatformMotion(['a', 'b', 'c']);
    const added = reconcilePlatformMotion(start, ['a', 'b', 'c', 'd']);
    const removed = reconcilePlatformMotion(added, ['a', 'b']);
    expect(removed).toMatchObject({ ids: ['a', 'b'], from: 2, to: 1, goal: null, phase: 'jump' });
    const empty = reconcilePlatformMotion(removed, []);
    expect(empty).toMatchObject({ ids: [], from: 0, to: 0, goal: null, phase: 'jump' });
  });
});
