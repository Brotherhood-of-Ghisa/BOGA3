import { framesByClip, hingeProblems, LARGE_SCALES, sampled } from './helpers/sprite-hinges';

// No hinges in the body at scales 5–8, split from `sprites-hinges.test.ts` so
// the two run side by side. Each clip is checked at one of these scales.

const byClip = framesByClip();

describe.each(LARGE_SCALES)('the body at scale %i', (scale) => {
  it('draws no outline, deep shade or shading line on a seam between body regions, in its share of the clips', () => {
    expect(hingeProblems(byClip, scale)).toEqual([]);
  });
});

it('checks every clip at one of 5–8×', () => {
  const clipOf = (name: string) => name.slice(0, name.lastIndexOf(' frame '));
  const checked = LARGE_SCALES.flatMap(scale => sampled(byClip, scale).map(({ name }) => clipOf(name)));
  expect(checked.sort()).toEqual([...byClip.keys()].sort());
});
