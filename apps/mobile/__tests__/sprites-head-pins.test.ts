import { createHash } from 'crypto';

import { ACCESSORIES, HAIR_STYLES } from '@/src/sprites/character';
import { drawPose } from './helpers/sprite-primitive-pose';
import { REST_ASLEEP, REST_STAND, SIT, type Effects, type Pose } from '@/src/sprites/rig';

// At 1× the head, hair, headwear, face and the effects about the head are hand
// pixel maps, kept as they were drawn when larger scales took shapes. These
// digests pin every hair style, accessory, face and effect at 1×, standing,
// sitting, lying face up and hung face down, so a change to any is deliberate.

const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 16);

const POSES: Readonly<Record<string, Pose>> = { standing: REST_STAND, sitting: SIT, 'face up': REST_ASLEEP, 'face down': { ...SIT, face: 'down' } };
const FACES: readonly Effects[] = [
  {}, { eyes: 'flat' }, { eyes: 'closed' }, { eyes: 'wide' }, { eyes: 'x' },
  { mouth: 'open' }, { mouth: 'grit', red: true }, { mouth: 'smirk' }, { shades: 0 }, { shades: 2 },
];
const ticks = (count: number, fx: Effects) => Array.from({ length: count }, (_, tick) => ({ ...fx, tick }));
const EFFECTS: readonly (Effects & { tick: number })[] = [
  ...ticks(4, { cigar: true }), ...ticks(6, { sweat: true }), ...ticks(4, { ghost: { dy: 1, alpha: 0.8 } }),
  ...ticks(18, { zzz: true }), { tick: 0, qmark: true },
  ...([1, 2] as const).map(size => ({ tick: 0, thought: { size } })),
  ...([undefined, 1, 2, 3, 'barbell'] as const).map(mark => ({ tick: 0, thought: { size: 3, mark } as const })),
];

const pins = () => Object.fromEntries(Object.entries(POSES).flatMap(([name, pose]) => [
  [`${name}: looks and faces`, digest(HAIR_STYLES.flatMap(hairStyle => ACCESSORIES.flatMap(accessory =>
    FACES.map(fx => drawPose(pose, { tick: 0, ...fx }, { hairStyle, accessory, floor: true }))))),
  ],
  [`${name}: effects`, digest(EFFECTS.map(fx => drawPose(pose, fx, { hairStyle: 'ponytail', accessory: 'headband', floor: true })))],
]));

it('keeps the 1× head, face and effects unchanged', () => {
  expect(pins()).toEqual(PINNED);
});

const PINNED = {
  'face down: effects': '3eeaf39471e9d7f0',
  'face down: looks and faces': '410e321605c53d83',
  'face up: effects': 'f1abd6787eab3f4e',
  'face up: looks and faces': 'f2d09816a280bdc3',
  'sitting: effects': 'e5d19d73c933b97d',
  'sitting: looks and faces': '87423cafe49775e7',
  'standing: effects': '877a026b3e04dc53',
  'standing: looks and faces': '74971d87df665d4b',
};
