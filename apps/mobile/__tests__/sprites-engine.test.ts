import { isBoGaAnimation, isSpriteAnimation, SPRITE_LIBRARIES } from '@/src/sprites/animations';
import {
  ACCESSORIES, CHARACTER_SWATCHES, DEFAULT_SPRITE_CHARACTER, HAIR_STYLES, isSpriteCharacter, swatchName,
} from '@/src/sprites/character';
import { BENCH_FLEX, BENCH_GRIP, BENCH_PINNED, BENCH_RACK, BENCH_SEATED } from '@/src/sprites/clips-bench';
import { CURL_DOWN, CURL_FLAT, CURL_TOP } from '@/src/sprites/clips-curl';
import { DL_FLAT, DL_LOCKOUT, DL_SETUP } from '@/src/sprites/clips-deadlift';
import { PU_FLAT, PU_HANG, PU_LOOK, PU_READING, PU_SELFIE, PU_TOP, PU_UNDER } from '@/src/sprites/clips-pullup';
import { PD_FLAT, PD_LOCKOUT, PD_STAND, PD_TOP } from '@/src/sprites/clips-pushdown';
import { CARD_CLIP_IDS, cardClipId, clipById, clipFrames, SPRITE_FPS, type ClipId } from '@/src/sprites/clips';
import { idleLoop, IDLE_FRAMES } from '@/src/sprites/idle';
import { CARD_MOODS } from '@/src/sprites/lift-clips';
import { buildRamp, buildRamps, hexToHsl, hslToHex, hueToward, mixHex } from '@/src/sprites/palette';
import { drawPose, PULLUP_BAR, shadeGrid, SPRITE_GRID, toRuns, type Cell, type SpriteLook } from '@/src/sprites/raster';
import rack from '@/src/sprites/back-squat-rack.reaction.json';
import squat from '@/src/sprites/barbell-back-squat.preview.json';
import { REACTION_ARTWORK } from '@/src/sprites/reaction-artwork';
import { DEFAULT_SPRITE_REACTIONS, spriteReaction } from '@/src/sprites/reactions';
import { BOTTOM, mixPose, PINNED, STAND, Timeline, withoutPlate } from '@/src/sprites/rig';

const LOOK: SpriteLook = { hairStyle: 'short', accessory: 'headband', floor: true };
const ALL_CLIPS: ClipId[] = [...CARD_CLIP_IDS, 'resting', 'ready', 'over', 'asleep', 'round'];
const SEATED_LIFTS = ['preacher-curl', 'seated-leg-curl-machine', 'seated-leg-extension-machine', 'dumbbell-arnold-press'] as const;
const LIFTS = SPRITE_LIBRARIES[0].animations;

const materials = (frame: ReturnType<typeof drawPose>) => new Set(frame.pixels.map((run) => run.m));

describe('sprite palette', () => {
  it('round-trips a colour through HSL', () => {
    for (const hex of ['#4f7cff', '#e8b48a', '#2b2230', '#ffffff', '#000000', '#808080']) {
      expect(hslToHex(hexToHsl(hex))).toBe(hex);
    }
  });

  it('turns a hue the short way round, by at most the amount', () => {
    expect(hueToward(350, 10, 5)).toBe(355);
    expect(hueToward(10, 350, 5)).toBe(5);
    expect(hueToward(100, 105, 20)).toBe(105);
  });

  it('builds a ramp: a lighter warm highlight, the base, darker cool shadows', () => {
    const [highlight, base, shadow, deep] = buildRamp('#4f7cff');
    expect(base).toBe('#4f7cff');
    const l = (hex: string) => hexToHsl(hex).l;
    expect(l(highlight)).toBeGreaterThan(l(base));
    expect(l(shadow)).toBeLessThan(l(base));
    expect(l(deep)).toBeLessThan(l(shadow));
    // Blue's highlight leans toward yellow; its shadow toward violet.
    expect(hexToHsl(highlight).h).toBeLessThan(hexToHsl(base).h);
    expect(hexToHsl(shadow).h).toBeGreaterThan(hexToHsl(base).h);
  });

  it('mixes two colours and flushes the skin for a red face', () => {
    expect(mixHex('#000000', '#ffffff', 0.5)).toBe('#808080');
    const ramps = buildRamps(DEFAULT_SPRITE_CHARACTER);
    expect(ramps.skin[1]).toBe(DEFAULT_SPRITE_CHARACTER.skin);
    expect(ramps.flush[1]).toBe(mixHex(DEFAULT_SPRITE_CHARACTER.skin, '#d8463c', 0.5));
    expect(ramps.plate).toHaveLength(4);
  });
});

describe('sprite character and animations', () => {
  it('accepts a swatch or custom `#rrggbb` colour and listed styles, with no extra keys', () => {
    expect(isSpriteCharacter(DEFAULT_SPRITE_CHARACTER)).toBe(true);
    expect(isSpriteCharacter({ ...DEFAULT_SPRITE_CHARACTER, hair: '#123456' })).toBe(true);
    expect(isSpriteCharacter({ ...DEFAULT_SPRITE_CHARACTER, hair: '#12345' })).toBe(false);
    expect(isSpriteCharacter({ ...DEFAULT_SPRITE_CHARACTER, hair: 'red' })).toBe(false);
    expect(isSpriteCharacter({ ...DEFAULT_SPRITE_CHARACTER, hairStyle: 'mohawk' })).toBe(false);
    expect(isSpriteCharacter({ ...DEFAULT_SPRITE_CHARACTER, accessory: 'cape' })).toBe(false);
    expect(isSpriteCharacter({ ...DEFAULT_SPRITE_CHARACTER, extra: true })).toBe(false);
    expect(isSpriteCharacter(null)).toBe(false);
    expect(isSpriteCharacter([])).toBe(false);
    // Every default is one of its part's swatches.
    for (const part of ['hair', 'skin', 'top', 'bottoms', 'acc'] as const) {
      expect(CHARACTER_SWATCHES[part].map((swatch) => swatch.hex)).toContain(DEFAULT_SPRITE_CHARACTER[part]);
    }
  });

  it('names a swatch, or Custom for a colour off the list', () => {
    expect(swatchName('hair', '#2b2230')).toBe('Black');
    expect(swatchName('hair', '#123456')).toBe('Custom');
  });

  it('knows only the animations it lists', () => {
    for (const lift of LIFTS) expect(isSpriteAnimation(lift)).toBe(true);
    expect(isSpriteAnimation('barbell-back-squat')).toBe(true);
    expect(isBoGaAnimation('barbell-back-squat')).toBe(false);
    expect(isBoGaAnimation('squat')).toBe(true);
    expect(isSpriteAnimation('lunge')).toBe(false);
    expect(isSpriteAnimation('phone-scroll')).toBe(false);
    expect(isSpriteAnimation(null)).toBe(false);
    expect(isSpriteAnimation(undefined)).toBe(false);
  });
});

describe('sprite rig', () => {
  it('tweens joints and keeps a plate only one pose has', () => {
    const half = mixPose(STAND, BOTTOM, 0.5);
    expect(half.hip).toEqual([(STAND.hip[0] + BOTTOM.hip[0]) / 2, (STAND.hip[1] + BOTTOM.hip[1]) / 2]);
    expect(mixPose(STAND, withoutPlate(BOTTOM), 0.5).plate).toEqual(STAND.plate);
    expect(mixPose(withoutPlate(STAND), withoutPlate(BOTTOM), 0.5).plate).toBeUndefined();
    // A cable handle tweens like a joint, and stays put when only one side has it.
    expect(mixPose({ ...STAND, handle: [10, 10] }, { ...BOTTOM, handle: [20, 20] }, 0.5).handle).toEqual([15, 15]);
    expect(mixPose(STAND, { ...BOTTOM, handle: [20, 20] }, 0.5).handle).toEqual([20, 20]);
    expect(mixPose(STAND, BOTTOM, 0.5).handle).toBeUndefined();
  });

  it('holds and tweens frames, numbering each tick', () => {
    const frames = new Timeline().hold(STAND, 2, { red: true }).to(BOTTOM, 3, (index) => ({ shake: index })).frames;
    expect(frames).toHaveLength(5);
    expect(frames.map((frame) => frame.fx.tick)).toEqual([0, 1, 2, 3, 4]);
    expect(frames[1].fx.red).toBe(true);
    expect(frames[4].pose).toEqual(mixPose(STAND, BOTTOM, 1));
    expect(frames[3].fx.shake).toBe(1);
    // The head turns over at the halfway point.
    expect(mixPose(STAND, { ...BOTTOM, face: 'up' }, 0.4).face).toBeUndefined();
    expect(mixPose(STAND, { ...BOTTOM, face: 'up' }, 0.5).face).toBe('up');
    expect(mixPose({ ...STAND, face: 'up' }, BOTTOM, 0.6).face).toBeUndefined();
    // Scenery set on the timeline reaches every frame; a frame's own effects win.
    const scenery = new Timeline({ scene: 'bench', eyes: 'flat' }).hold(STAND, 1).to(BOTTOM, 1, { eyes: 'x' }).frames;
    expect(scenery.map((frame) => [frame.fx.scene, frame.fx.eyes])).toEqual([['bench', 'flat'], ['bench', 'x']]);
    // A timeline that starts with a tween starts from the pose itself.
    expect(new Timeline().to(STAND, 1).frames[0].pose.hip).toEqual(STAND.hip);
  });
});

describe('sprite raster', () => {
  it('merges a row of one colour into a run', () => {
    const cell = (m: Cell['m']): Cell => ({ m, l: 1, fixed: true });
    const grid = Array.from({ length: SPRITE_GRID }, () => Array<Cell | null>(SPRITE_GRID).fill(null));
    grid[3][2] = cell('top');
    grid[3][3] = cell('top');
    grid[3][4] = cell('skin');
    expect(toRuns(grid)).toEqual([
      { x: 2, y: 3, w: 2, m: 'top', l: 1 },
      { x: 4, y: 3, w: 1, m: 'skin', l: 1 },
    ]);
  });

  it('lights a body cell from above and outlines it in its own deep shade', () => {
    const grid = Array.from({ length: SPRITE_GRID }, () => Array<Cell | null>(SPRITE_GRID).fill(null));
    grid[5][5] = { m: 'top', l: 1, fixed: false };
    grid[6][5] = { m: 'top', l: 1, fixed: false };
    grid[7][5] = { m: 'top', l: 1, fixed: false };
    grid[7][6] = { m: 'top', l: 1, fixed: false };
    grid[6][6] = { m: 'top', l: 1, fixed: false };
    grid[5][6] = { m: 'top', l: 1, fixed: false };
    const shaded = shadeGrid(grid);
    expect(shaded[5][5]?.l).toBe(0);
    expect(shaded[7][5]?.l).toBe(2);
    // Inside: same material above, below and to the right.
    expect(shaded[6][5]?.l).toBe(1);
    expect(shaded[4][5]).toEqual({ m: 'top', l: 3, fixed: true });
    expect(shaded[0][0]).toBeNull();
  });

  it('draws every pose inside the grid with the body and plate materials', () => {
    const frame = drawPose(STAND, { tick: 0 }, LOOK);
    expect(materials(frame)).toEqual(new Set(['floor', 'bottoms', 'skin', 'shoe', 'top', 'plate', 'bar', 'hair', 'acc']));
    for (const run of frame.pixels) {
      expect(run.x).toBeGreaterThanOrEqual(0);
      expect(run.x + run.w).toBeLessThanOrEqual(SPRITE_GRID);
    }
    for (const pixel of frame.overlay) {
      expect(pixel.alpha).toBeGreaterThan(0);
      expect(pixel.x).toBeLessThan(SPRITE_GRID);
    }
  });

  it('dresses the character by its look', () => {
    const plain = drawPose(STAND, { tick: 0 }, { hairStyle: 'bald', accessory: 'none', floor: false });
    expect(materials(plain).has('hair')).toBe(false);
    expect(materials(plain).has('acc')).toBe(false);
    expect(materials(plain).has('floor')).toBe(false);
    for (const accessory of ACCESSORIES.filter((entry) => entry !== 'none')) {
      expect(materials(drawPose(STAND, { tick: 0 }, { hairStyle: 'bald', accessory, floor: false })).has('acc')).toBe(true);
    }
    const hairPixels = (frame: ReturnType<typeof drawPose>) => frame.pixels.filter((run) => run.m === 'hair').reduce((sum, run) => sum + run.w, 0);
    const sizes = HAIR_STYLES.map((hairStyle) => hairPixels(drawPose(STAND, { tick: 0 }, { hairStyle, accessory: 'none', floor: false })));
    expect(new Set(sizes).size).toBe(HAIR_STYLES.length);
  });

  it('draws effects as overlay pixels: gold plates, red face, props', () => {
    expect(materials(drawPose(STAND, { tick: 0, gold: true }, LOOK)).has('gold')).toBe(true);
    expect(materials(drawPose(STAND, { tick: 0, red: true }, LOOK)).has('flush')).toBe(true);
    expect(materials(drawPose(STAND, { tick: 0, phone: true }, LOOK)).has('phone')).toBe(true);
    expect(materials(drawPose(STAND, { tick: 0, paper: 2 }, LOOK)).has('paper')).toBe(true);
    const flash = drawPose(STAND, { tick: 0, flash: true }, LOOK);
    expect(flash.overlay.length).toBeGreaterThanOrEqual(SPRITE_GRID * SPRITE_GRID);
    const effects = drawPose(PINNED, {
      tick: 3, cigar: true, sweat: true, sparkle: true, qmark: true, fly: 3, chalk: true, zzz: true,
      shades: 2, mouth: 'grit', ghost: { dy: -4, alpha: 0.5 },
    }, LOOK);
    expect(effects.overlay.length).toBeGreaterThan(40);
    for (const eyes of ['x', 'flat', 'closed', 'wide', 'dot'] as const) {
      expect(drawPose(STAND, { tick: 0, eyes }, LOOK).overlay.length).toBeGreaterThan(0);
    }
    const shaken = drawPose(STAND, { tick: 0, shake: 1 }, LOOK);
    expect(shaken.pixels).not.toEqual(drawPose(STAND, { tick: 0 }, LOOK).pixels);
  });
});

describe('sprite clips', () => {
  it('returns the selected clip or None for each outcome and animation library', () => {
    const saved = {
      boga: { celebration: 'victory-selfie', toughDay: 'seeing-ghosts', idle: 'resting' },
      'exercise-sprites': { celebration: 'medal', toughDay: null, idle: 'mirror-check' },
    } as const;
    expect(spriteReaction(saved, 'bench', 'celebration')).toBe('victory-selfie');
    expect(spriteReaction(saved, 'preacher-curl', 'toughDay')).toBe('seeing-ghosts');
    // BoGa's idle clips rotate by themselves: a stored choice is ignored.
    expect(spriteReaction(saved, 'bench', 'idle')).toBeNull();
    expect(spriteReaction(saved, 'barbell-back-squat', 'celebration')).toBe('medal');
    expect(spriteReaction(saved, 'barbell-back-squat', 'toughDay')).toBeNull();
    expect(spriteReaction(saved, 'barbell-back-squat', 'idle')).toBe('mirror-check');
    expect(spriteReaction(DEFAULT_SPRITE_REACTIONS, 'bench', 'celebration')).toBeNull();
  });

  it.each(['fist-pump', 'slump', 'sunglasses', 'victory-selfie', 'seeing-ghosts', 'wipeout'] as const)(
    '%s starts in bare standing and plays once within the logger deadline', (id) => {
      const { keyframes, tail, loop } = clipById(id);
      expect(keyframes[0].pose).toEqual(withoutPlate(STAND));
      expect(keyframes.every(({ fx, pose }) => !fx.scene && !pose.plate && !pose.handle)).toBe(true);
      expect(keyframes.at(-1)).not.toEqual(keyframes[0]);
      expect(keyframes.length / SPRITE_FPS).toBeLessThan(2);
      expect(tail).toHaveLength(0);
      expect(loop).toBe(false);
    },
  );

  it('matches the squat endpoint and frames the imported completion artwork consistently', () => {
    const { medal } = REACTION_ARTWORK;
    expect(rack.frames[0]).toMatchObject({
      body: squat.frames.at(-1)?.body,
      head: squat.frames.at(-1)?.head,
      front: squat.frames.at(-1)?.front,
    });
    expect(rack.frames.at(-1)?.head).toEqual(REACTION_ARTWORK.celebration.frames[0].head);
    expect(rack.viewBox).toBe(squat.viewBox);
    expect([REACTION_ARTWORK.medal, REACTION_ARTWORK.celebration, REACTION_ARTWORK.defeat]
      .every(({ viewBox }) => viewBox === squat.viewBox)).toBe(true);
    expect(medal.loop).toBe(false);
    expect(medal.frames[medal.still].head).not.toEqual(medal.frames[0].head);
    expect(medal.frames[medal.still].front).not.toEqual(medal.frames[0].front);
    expect(medal.frames.at(-1)).toEqual(medal.frames[0]);
  });

  it('loops the imported idles and exports the Mirror check nod with a flex still', () => {
    const phone = REACTION_ARTWORK['scrolling-phone'];
    const mirror = REACTION_ARTWORK['mirror-check'];
    expect(phone.loop).toBe(true);
    expect(mirror.loop).toBe(true);
    expect(phone.frames[phone.still]).toBeDefined();
    expect(mirror.frames[mirror.still].headTilt).toBeGreaterThan(0);
    expect(Math.max(...mirror.frames.map(({ headTilt }) => headTilt))).toBeGreaterThan(20);
    expect(mirror.frames[0].body.map(([fill]) => fill)).toContain('bottomsBase');
  });

  it.each(ALL_CLIPS)('%s draws every frame at 32×32', (id) => {
    const clip = clipById(id);
    expect(clipById(id)).toBe(clip);
    const frames = clipFrames(id, LOOK);
    expect(clipFrames(id, LOOK)).toBe(frames);
    expect(frames).toHaveLength(clip.keyframes.length + clip.tail.length);
    expect(clip.still).toBeLessThan(frames.length);
    expect(frames.every((frame) => frame.pixels.length > 0)).toBe(true);
  });

  it('plays card clips once, then loops a tail so they never freeze; waiting loops; timer clips loop', () => {
    expect([...CARD_CLIP_IDS].sort()).toEqual(LIFTS.flatMap((lift) => CARD_MOODS.map((mood) => `${lift}/${mood}`)).sort());
    for (const id of CARD_CLIP_IDS) {
      const clip = clipById(id);
      const mood = id.split('/')[1];
      expect(clip.loop).toBe(mood === 'waiting');
      expect(clip.still).toBe(clip.keyframes.length - 1);
      if (mood === 'waiting') expect(clip.tail).toEqual([]);
      else if (mood === 'rep') expect(clip.tail).toEqual(clipById(cardClipId(id.split('/')[0] as typeof LIFTS[number], 'waiting')).keyframes);
      else expect(clip.tail).toHaveLength(IDLE_FRAMES);
    }
    for (const id of ['resting', 'ready', 'over', 'asleep'] as const) expect(clipById(id)).toMatchObject({ loop: true, tail: [] });
    // A round's rep plays once per round.
    expect(clipById('round')).toMatchObject({ loop: false, tail: [] });
  });

  it.each(LIFTS)('%s keeps the PR\'s smoke and sparkles ticking, and the flattened fly circling, after the clip', (lift) => {
    const pr = clipById(cardClipId(lift, 'pr'));
    const last = pr.keyframes[pr.keyframes.length - 1];
    expect(pr.tail[0].fx).toMatchObject({ gold: true, cigar: true, sparkle: true, tick: last.fx.tick + 1 });
    expect(new Set(pr.tail.map((frame) => frame.fx.tick)).size).toBe(IDLE_FRAMES);
    const flat = clipById(cardClipId(lift, 'way-below'));
    const flies = flat.tail.map((frame) => frame.fx.fly);
    expect(flies[1]).toBe((flies[0] as number) + 1);
    expect(flat.tail.every((frame) => frame.fx.eyes === 'x')).toBe(true);
  });

  it.each(LIFTS)('%s ends the PR on gold plates with a cigar, and way-below flattened', (lift) => {
    const pr = clipById(cardClipId(lift, 'pr')).keyframes;
    expect(pr[pr.length - 1].fx).toMatchObject({ gold: true, cigar: true });
    const flattened = clipById(cardClipId(lift, 'way-below')).keyframes;
    expect(flattened[flattened.length - 1].fx.eyes).toBe('x');
    expect(flattened[flattened.length - 1].fx.ghost).toBeDefined();
  });

  it('flattens each lift its own way: under the squat, behind the deadlift, under the bench', () => {
    const last = (id: ClipId) => clipById(id).keyframes.at(-1)!.pose;
    expect(last('squat/way-below')).toEqual(PINNED);
    expect(last('deadlift/way-below')).toEqual(DL_FLAT);
    // Flat out face up, the bar rolled clear of the feet.
    expect(DL_FLAT.face).toBe('up');
    expect(DL_FLAT.plate![0] - DL_FLAT.plate![2]).toBeGreaterThan(DL_FLAT.toe[0]);
    expect(last('bench/way-below')).toEqual(BENCH_PINNED);
    // Dropped off the bar, pulled over by the stack, toppled back with the curl bar on the chest.
    expect(last('pullup/way-below')).toEqual(PU_FLAT);
    expect(last('pushdown/way-below')).toEqual(PD_FLAT);
    expect(last('curl/way-below')).toEqual(CURL_FLAT);
    expect(CURL_FLAT.plate!.slice(0, 2)).toEqual(CURL_FLAT.hand);
    for (const flat of [PU_FLAT, PD_FLAT, CURL_FLAT]) expect(flat.face).toBe('up');
  });

  it('pulls the chin over the bar from a dead hang, hands on the bar, standing clear of it otherwise', () => {
    const [barStart, , barY] = PULLUP_BAR;
    const rep = clipById('pullup/rep').keyframes;
    expect(rep[0].pose).toEqual(PU_HANG);
    expect(rep.some((frame) => frame.pose === PU_TOP)).toBe(true);
    expect(rep.every((frame) => frame.pose.hand[1] === barY && frame.pose.hand[0] > barStart)).toBe(true);
    expect(PU_HANG.head[1] - 2.5).toBeGreaterThan(barY);
    expect(PU_TOP.head[1] + 2.5).toBeLessThanOrEqual(barY + 0.5);
    // On the floor the face (its nose 3 px ahead of the head) stays short of the bar's end.
    for (const pose of [PU_UNDER, PU_LOOK, PU_READING, PU_SELFIE]) expect(pose.head[0] + 3).toBeLessThan(barStart);
    // The record is held up there.
    expect(clipById('pullup/pr').keyframes.at(-1)!.pose).toEqual(PU_TOP);
  });

  it('curls the bar from the thighs to the shoulders, elbows at the sides', () => {
    const rep = clipById('curl/rep').keyframes;
    expect(rep[0].pose).toEqual(CURL_DOWN);
    expect(rep.some((frame) => frame.pose === CURL_TOP)).toBe(true);
    expect(CURL_TOP.plate![1]).toBeLessThan(CURL_DOWN.plate![1] - 6);
    expect(CURL_TOP.elb[1]).toBe(CURL_DOWN.elb[1]);
    for (const pose of [CURL_DOWN, CURL_TOP]) expect(pose.plate!.slice(0, 2)).toEqual(pose.hand);
  });

  it('keeps the preacher curl grip on the bar, elbow on the pad and feet on the floor through a full rep', () => {
    const rep = clipById('preacher-curl/rep').keyframes;
    const start = rep[0].pose;
    expect(rep.at(-1)?.pose).toEqual(start);
    expect(Math.min(...rep.map(({ pose }) => pose.hand[1]))).toBeLessThan(start.hand[1] - 8);
    for (const { pose, fx } of rep) {
      expect(fx.scene).toBe('preacher');
      expect(pose.elb).toEqual(start.elb);
      expect(pose.toe).toEqual(start.toe);
      expect(pose.plate?.slice(0, 2)).toEqual(pose.hand);
    }
    expect([...materials(clipFrames('preacher-curl/rep', LOOK)[0])]).toEqual(expect.arrayContaining(['bench', 'bar', 'plate']));
  });

  it.each([
    ['seated-leg-curl-machine', 'leg-curl', -1],
    ['seated-leg-extension-machine', 'leg-extension', 1],
  ] as const)('sits at a fixed pivot and travels in the right direction for %s', (lift, scene, direction) => {
    const id = cardClipId(lift, 'rep');
    const { keyframes } = clipById(id);
    const start = keyframes[0].pose;
    const peak = keyframes[8].pose;
    expect(keyframes.at(-1)?.pose).toEqual(start);
    expect((peak.ankle[0] - start.ankle[0]) * direction).toBeGreaterThan(5);
    expect(peak.ankle[1] - start.ankle[1] > 0).toBe(direction < 0);
    for (const { pose, fx } of keyframes) {
      expect(pose.hip).toEqual(start.hip);
      expect(pose.knee).toEqual(start.knee);
      expect(fx.scene).toBe(scene);
    }
    const rollerPixels = (frame: ReturnType<typeof drawPose>) => frame.pixels.filter((run) => run.m === 'bench' && run.x > 17 && run.l !== 3);
    const frames = clipFrames(id, LOOK);
    expect(rollerPixels(frames[0])).not.toEqual(rollerPixels(frames[8]));
  });

  it('presses both Arnold dumbbells above the head and sets them down before a selfie', () => {
    const id = 'dumbbell-arnold-press/rep';
    const { keyframes } = clipById(id);
    const start = keyframes[0].pose;
    const peak = keyframes[8].pose;
    expect(peak.hand[1]).toBeLessThan(peak.head[1]);
    expect(peak.elb[1]).toBeLessThan(start.elb[1]);
    expect(keyframes.at(-1)?.pose).toEqual(start);
    expect(keyframes.every(({ pose }) => pose.toe[0] === start.toe[0] && pose.toe[1] === start.toe[1])).toBe(true);
    const bells = clipFrames(id, LOOK)[8].pixels.filter((run) => run.m === 'plate' && run.y < 7 && run.l !== 3);
    expect(bells.some(({ x }) => x < peak.hand[0] - 2)).toBe(true);
    expect(bells.some(({ x }) => x >= peak.hand[0] - 1)).toBe(true);
    const above = clipById('dumbbell-arnold-press/above');
    const selfie = above.keyframes.find(({ fx }) => fx.phone);
    expect(selfie?.fx.dumbbellsDown).toBe(true);
    expect(above.tail.every(({ fx }) => fx.dumbbellsDown)).toBe(true);
  });

  it('presses the cable handle down, the stack rising with it, and lets it swing back when released', () => {
    const rep = clipById('pushdown/rep').keyframes;
    expect(rep[0].pose).toEqual(PD_TOP);
    expect(rep.some((frame) => frame.pose === PD_LOCKOUT)).toBe(true);
    for (const pose of [PD_TOP, PD_LOCKOUT]) expect(pose.handle).toEqual(pose.hand);
    expect(PD_STAND.handle).not.toEqual(PD_STAND.hand);
    // The stack's top plate (at x 26) rises as the handle comes down.
    const stackTop = (pose: typeof PD_TOP) => Math.min(...drawPose(pose, { tick: 0, scene: 'cable' }, LOOK).pixels
      .filter((run) => run.m === 'plate' && run.x <= 26 && 26 < run.x + run.w).map((run) => run.y));
    expect(stackTop(PD_LOCKOUT)).toBeLessThan(stackTop(PD_TOP));
    expect(stackTop(PD_STAND)).toBe(stackTop(PD_TOP));
    // The cable is a thin line drawn over the scene, and only with a handle.
    const cable = (pose: typeof PD_TOP) => drawPose(pose, { tick: 0 }, LOOK).overlay.filter((pixel) => pixel.colour === '#9aa0ae').length;
    expect(cable(PD_TOP)).toBeGreaterThan(4);
    expect(cable(STAND)).toBe(0);
    // A record's handle turns gold.
    expect(materials(drawPose(PD_STAND, { tick: 0, gold: true }, LOOK)).has('gold')).toBe(true);
  });

  it('pulls a deadlift rep from the floor to lockout and back', () => {
    const rep = clipById('deadlift/rep').keyframes;
    expect(rep[0].pose).toEqual(DL_SETUP);
    expect(rep.some((frame) => frame.pose === DL_LOCKOUT)).toBe(true);
    expect(rep.at(-1)!.pose).toEqual(DL_SETUP);
    // The bar starts on the floor and rises to the hips.
    expect(DL_SETUP.plate![1]).toBeGreaterThan(DL_LOCKOUT.plate![1]);
  });

  it('turns a face-up head a quarter: the nose points up and the hair lies past the crown', () => {
    const at = (frame: ReturnType<typeof drawPose>, x: number, y: number) =>
      frame.pixels.find((run) => run.y === y && run.x <= x && x < run.x + run.w)?.m;
    const head = { ...STAND, head: [15, 15] as const };
    const upright = drawPose(head, { tick: 0 }, { ...LOOK, accessory: 'none' });
    const turned = drawPose({ ...head, face: 'up' }, { tick: 0 }, { ...LOOK, accessory: 'none' });
    expect(at(upright, 18, 15)).toBe('skin');
    expect(at(turned, 15, 12)).toBe('skin');
    expect(at(upright, 15, 12)).toBe('hair');
    expect(at(turned, 12, 15)).toBe('hair');
    // The eye turns with the face.
    expect(upright.overlay[0]).toMatchObject({ x: 16, y: 14 });
    expect(turned.overlay[0]).toMatchObject({ x: 14, y: 14 });
  });

  it('never leaves the bench bar in the air: each clip ends with it on the rack, in the hands or on the chest', () => {
    for (const mood of CARD_MOODS) {
      const pose = clipById(cardClipId('bench', mood)).keyframes.at(-1)!.pose;
      const onRack = pose.plate?.[0] === BENCH_RACK.plate![0] && pose.plate?.[1] === BENCH_RACK.plate![1];
      const inHands = pose.plate?.[0] === pose.hand[0] && pose.plate?.[1] === pose.hand[1];
      expect({ mood, held: onRack || inHands }).toEqual({ mood, held: true });
    }
    // The rack holds it where the grip takes it.
    expect(BENCH_GRIP.plate).toEqual(BENCH_RACK.plate);
    expect(BENCH_GRIP.hand).toEqual(BENCH_RACK.plate!.slice(0, 2));
  });

  it('celebrates on the bench by sitting up: a gold flex for a record, a selfie above the usual', () => {
    const last = (id: ClipId) => clipById(id).keyframes.at(-1)!;
    expect(last('bench/pr').pose).toEqual(BENCH_FLEX);
    expect(last('bench/pr').fx).toMatchObject({ gold: true, cigar: true, shades: 0 });
    expect(last('bench/above').pose).toEqual(BENCH_SEATED);
    expect(BENCH_SEATED.face).toBeUndefined();
    expect(clipById('bench/above').keyframes.some((frame) => frame.fx.phone && frame.fx.flash)).toBe(true);
  });

  it('draws the equipment pads under bench press and the seated lifts throughout their clips', () => {
    const benchMaterial = (id: ClipId) => clipFrames(id, LOOK).map((frame) => materials(frame).has('bench'));
    const paddedLifts = new Set<string>([
      'bench', 'dumbbell-bench-press', 'dumbbell-preacher-curl', 'smith-incline-bench-press-60', ...SEATED_LIFTS,
    ]);
    for (const mood of CARD_MOODS) {
      for (const lift of LIFTS) {
        expect(benchMaterial(cardClipId(lift, mood)).every((hasPad) => hasPad === paddedLifts.has(lift))).toBe(true);
      }
    }
    expect(benchMaterial('resting').some(Boolean)).toBe(false);
    // The rack's upright stands past the head in every bench frame, and nowhere else.
    const upright = (id: ClipId) => clipFrames(id, LOOK)[0].pixels.some((run) => run.m === 'bar' && run.y === 20 && run.x <= 2 && 2 < run.x + run.w);
    expect(upright('bench/waiting')).toBe(true);
    expect(upright('squat/waiting')).toBe(false);
  });

  it('draws the pull-up bar under every pull-up frame and the cable stack under every pushdown frame, nowhere else', () => {
    // A drawn cell, not the outline (ramp step 3) a neighbour casts.
    const at = (id: ClipId, x: number, y: number, material: string) => clipFrames(id, LOOK)
      .map((frame) => frame.pixels.some((run) => run.m === material && run.l !== 3 && run.y === y && run.x <= x && x < run.x + run.w));
    // The pull-up bar's post at x 28, and the cable frame's upright at x 29.
    const post = (id: ClipId) => at(id, 28, 20, 'bar');
    const upright = (id: ClipId) => at(id, 29, 15, 'bar');
    for (const mood of CARD_MOODS) {
      expect(post(cardClipId('pullup', mood)).every(Boolean)).toBe(true);
      expect(upright(cardClipId('pushdown', mood)).every(Boolean)).toBe(true);
      for (const lift of ['squat', 'deadlift', 'bench', 'curl'] as const) {
        expect(post(cardClipId(lift, mood)).some(Boolean)).toBe(false);
        expect(upright(cardClipId(lift, mood)).some(Boolean)).toBe(false);
      }
    }
    expect(upright('pullup/waiting').some(Boolean)).toBe(false);
    expect(post('resting').some(Boolean)).toBe(false);
    // A record gilds the pull-up bar.
    const bar = (id: ClipId, index: number) => at(id, 22, PULLUP_BAR[2], 'gold')[index];
    expect(bar('pullup/pr', clipById('pullup/pr').keyframes.length - 1)).toBe(true);
    expect(bar('pullup/rep', 0)).toBe(false);
  });
});

describe('the idle loop', () => {
  const standing = { pose: STAND, fx: { tick: 40, flash: true, mouth: 'smirk' as const } };
  const lying = { pose: { ...PINNED, face: 'up' as const }, fx: { tick: 9 } };

  it('holds the last pose for five seconds, its ticks running on and its flash gone', () => {
    const loop = idleLoop(standing, 'above');
    expect(loop).toHaveLength(IDLE_FRAMES);
    expect(loop.map((frame) => frame.fx.tick)).toEqual(Array.from({ length: IDLE_FRAMES }, (_, index) => 41 + index));
    expect(loop.every((frame) => frame.fx.flash === false)).toBe(true);
    expect(loop[0].pose).toBe(STAND);
  });

  it('blinks, and breathes a pixel only while standing', () => {
    const loop = idleLoop(standing, 'above');
    expect(loop.filter((frame) => frame.fx.eyes === 'closed')).toHaveLength(4);
    const sunk = loop[20].pose;
    expect(sunk.head[1]).toBe(STAND.head[1] + 1);
    expect(sunk.hip).toEqual(STAND.hip);
    expect(sunk.plate?.[1]).toBe((STAND.plate?.[1] ?? 0) + 1);
    expect(idleLoop(lying, 'usual').every((frame) => frame.pose === lying.pose)).toBe(true);
  });

  it('keeps a bar on the floor still while the lifter breathes', () => {
    const floorPlate = { pose: { ...STAND, plate: [18, 26, 3.5] as const }, fx: { tick: 0 } };
    expect(idleLoop(floorPlate, 'first')[20].pose.plate).toEqual([18, 26, 3.5]);
  });

  it('yawns for your usual and pants below it; x eyes never blink', () => {
    const usual = idleLoop(standing, 'usual');
    expect(usual[10].fx).toMatchObject({ eyes: 'closed', mouth: 'open' });
    expect(usual[0].fx.mouth).toBe('smirk');
    const below = idleLoop(standing, 'below');
    expect(below[0].fx.mouth).toBe('open');
    expect(below[3].fx.mouth).toBe('smirk');
    const knockedOut = idleLoop({ pose: PINNED, fx: { tick: 0, eyes: 'x', ghost: { dy: -16, alpha: 0.2 } } }, 'way-below');
    expect(knockedOut.every((frame) => frame.fx.eyes === 'x')).toBe(true);
    expect(new Set(knockedOut.map((frame) => frame.fx.ghost?.dy)).size).toBeGreaterThan(1);
  });
});

it.each([
  ['dumbbell-bench-press', 'dumbbell-bench'],
  ['dumbbell-preacher-curl', 'dumbbell-preacher'],
  ['smith-incline-bench-press-60', 'smith-incline'],
  ['triceps-pushdown-v-bar', 'v-bar-cable'],
] as const)('plays a full BoGa %s rep with all eight moods in the exercise scene', (lift, scene) => {
  for (const mood of CARD_MOODS) {
    const { keyframes } = clipById(cardClipId(lift, mood));
    expect(keyframes.every(({ fx }) => fx.scene === scene)).toBe(true);
  }
  const { keyframes } = clipById(cardClipId(lift, 'rep'));
  const start = keyframes[0].pose;
  expect(keyframes.at(-1)?.pose).toEqual(start);
  expect(keyframes.some(({ pose }) => pose.hand[1] !== start.hand[1])).toBe(true);
  const frames = clipFrames(cardClipId(lift, 'rep'), LOOK);
  expect(frames.some(frame => JSON.stringify(frame.pixels) !== JSON.stringify(frames[0].pixels))).toBe(true);
  if (scene === 'smith-incline') expect(keyframes.every(({ pose }) => pose.plate?.[0] === pose.hand[0])).toBe(true);
});

it('keeps the Smith bar on its guide during a strained rep', () => {
  const frame = clipById('smith-incline-bench-press-60/below').keyframes.find(({ fx }) => fx.shake)!;
  expect(drawPose(frame.pose, frame.fx, LOOK).pixels).toEqual(
    drawPose(frame.pose, { ...frame.fx, shake: 0 }, LOOK).pixels,
  );
});
