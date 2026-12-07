import { FLOOR_JUMP_LAST_FRAME, floorEquipment, floorJumpFrame, pickFloorJumpVariant, placeFloorJump, placeFloorLanding } from '@/src/sprites/floor-jump';

describe('workout floor jump', () => {
  const viewport = { width: 390, height: 620 };

  it('leaves the previous edge and lands on the new edge for each move', () => {
    for (const variant of [0, 1, 2]) {
      const jump = placeFloorJump(viewport, 190, 310, variant)!;
      expect(jump).toMatchObject({ from: { y: 190 }, to: { y: 310 }, fallback: false });
      expect(floorJumpFrame(jump, 0).at).toEqual(jump.from);
      expect(floorJumpFrame(jump, 2).at.y).toBeLessThan(jump.from.y);
      expect(floorJumpFrame(jump, FLOOR_JUMP_LAST_FRAME).at).toEqual(jump.to);
    }
  });

  it('keeps both floors in view when an edge is offscreen or not yet measured', () => {
    const jump = placeFloorJump(viewport, -35, Number.NaN, 1)!;
    expect(jump.fallback).toBe(true);
    expect(jump.from.y).toBeGreaterThan(32);
    expect(jump.to.y).toBeGreaterThan(jump.from.y);
    expect(jump.to.y).toBeLessThan(viewport.height);
    expect(placeFloorJump({ width: 180, height: 70 }, 0, 0, 1)).toBeNull();
    expect(placeFloorJump(viewport, 70, 82, 1)?.fallback).toBe(false);
  });

  it('excludes the last move from the next draw', () => {
    expect(pickFloorJumpVariant(null, 0)).toBe(0);
    expect(pickFloorJumpVariant(0, 0)).toBe(1);
    expect(pickFloorJumpVariant(0, 0.99)).toBe(2);
  });

  it.each([240, -15, 800])('starts from the parked position when its card is at %s', (y) => {
    const parked = placeFloorLanding(viewport, y, 0)!;
    const jump = placeFloorJump(viewport, y, 390, 2, 0)!;
    expect(jump.from).toEqual(parked.at);
    expect(jump.to).toEqual(placeFloorLanding(viewport, 390, 2)?.at);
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
