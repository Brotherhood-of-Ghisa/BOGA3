// Which suites `npm test` (BOGA_JEST_SPRITES=skip) and `npm run test:sprites` (only) run (spec 02).
const SPRITES = '/__tests__/sprites?-[^/]*\\.test\\.tsx?$';

const loadConfig = (value: string | undefined, args: string[]): Record<string, unknown> => {
  const previous = { env: process.env.BOGA_JEST_SPRITES, argv: process.argv };
  if (value === undefined) delete process.env.BOGA_JEST_SPRITES;
  else process.env.BOGA_JEST_SPRITES = value;
  process.argv = ['node', 'jest', ...args];
  try {
    let config: Record<string, unknown> = {};
    jest.isolateModules(() => {
      config = require('../jest.config.js');
    });
    return config;
  } finally {
    if (previous.env === undefined) delete process.env.BOGA_JEST_SPRITES;
    else process.env.BOGA_JEST_SPRITES = previous.env;
    process.argv = previous.argv;
  }
};
const skips = (value: string | undefined, args: string[]) =>
  (loadConfig(value, args).testPathIgnorePatterns as string[]).includes(SPRITES);

describe('jest.config sprite suites', () => {
  it.each([[[]], [['--maxWorkers=2']], [['--maxWorkers', '2']], [['-w', '2', '--ci', '--silent']], [['--json', '--outputFile', 'out.json']]])(
    'skips them on a whole npm test run: %j', (args) => {
    expect(skips('skip', args)).toBe(true);
  });

  it.each([[['showcase']], [['--testPathPatterns=sprites-ground']], [['-t', 'paints']], [['--changedSince=origin/main']],
    [['--watch']], [['-o']], [['--maxWorkers=2', '__tests__/sprites-ground.test.ts']], [['--testRegex=x']]])(
    'runs them like plain jest once anything narrows the run: %j', (args) => {
    expect(skips('skip', args)).toBe(false);
  });

  it('runs them in the coverage run and a plain jest, which set nothing', () => {
    expect(skips(undefined, [])).toBe(false);
  });

  it('runs only them for the sprites lane', () => {
    const config = loadConfig('only', []);
    expect(config.testRegex).toBe(SPRITES);
    expect(config).not.toHaveProperty('testMatch');
    expect(config.testPathIgnorePatterns).not.toContain(SPRITES);
  });

  it('rejects any other value', () => {
    expect(() => loadConfig('none', [])).toThrow('BOGA_JEST_SPRITES must be "skip" or "only"');
  });
});
