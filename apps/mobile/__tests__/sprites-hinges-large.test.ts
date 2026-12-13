import { framesByClip, hingeProblems } from './helpers/sprite-hinges';

// No hinges in the body at scales 5–8, split from `sprites-hinges.test.ts` so
// the two run side by side.

const byClip = framesByClip();

describe.each([5, 6, 7, 8])('the body at scale %i', (scale) => {
  it('draws no outline, deep shade or shading line on a seam between body regions, in any clip', () => {
    expect(hingeProblems(byClip, scale)).toEqual([]);
  });
});
