/** Shared pixel maps for Exercise Sprites and the live character. */
export const hair = {
  short: ['.#hHHhh#.', '#hHHhhh#.', '#hhhHhh#.', '#hhhSLL#.', '#hSsL#L##'],
  ponytail: ['.#hHHhh#.', '#hHHhhh#.', '#hhhHhh#.', '#hhhSLL#.', '#hSsL#L##'],
  buzz: ['.#hhHhh#.', '#hSSLLh#.', '#sSSLLL#.', '#sSSSLL#.', '#sSsL#L##'],
  bald: ['.#sSLLs#.', '#sSSLLL#.', '#sSSLLL#.', '#sSSSLL#.', '#sSsL#L##'],
} as const;

export const headwear = {
  headband: ['.........', '.........', '.........', '.bbbBBB..'],
  cap: ['..#####..', '.#BBbbb#.', '#BBBBbbb#', '.#BBBBBBB#'],
} as const;

export const turnedHeads = {
  30: [
    '..#####..',
    '.#hHHhh#.',
    '#hhHHhh#.',
    '#bbBBBB#.',
    '#hSSLLL#.',
    '#hS#L#L##',
    '.#sSSSLL#',
    '..#SSSS#.',
    '...####..',
  ],
  60: [
    '..#####..',
    '.#hHHHh#.',
    '#hhHHhh#.',
    '#bBBBBB#.',
    '#hSSLLL#.',
    '#h#SL#L##',
    '.#sSSSLL#',
    '..#sSSS#.',
    '...####..',
  ],
  90: [
    '..#####..',
    '.#hHHHh#.',
    '#hhHHHhh#',
    '#bBBBBBb#',
    '#sSLLLSs#',
    '#s#SLS#s#',
    '.#sSLSS#.',
    '.#sSSSs#.',
    '..#####..',
  ],
} as const;

export function portraitRows(style: keyof typeof hair, angle: 0 | keyof typeof turnedHeads) {
  const rows = hair[style];
  const turned = angle === 0 ? undefined : turnedHeads[angle];
  const sideburn = style === 'buzz' || style === 'bald' ? 's' : 'h';
  return turned
    ? [turned[0], ...rows.slice(0, 3), ...turned.slice(4).map(row => row.replaceAll('h', sideburn))]
    : ['..#####..', ...rows, '.#sSSSLL#', '..#SSSS#.', '...####..'];
}
