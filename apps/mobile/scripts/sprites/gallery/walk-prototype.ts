/**
 * Prototype gallery: the Bottom and exercise-page sprites walking along their
 * buttons, idles layered on the walk, and equipment sinking into / rising out
 * of the floor (large) or vanishing in a puff (small). Writes one HTML page.
 *
 *   npx tsx scripts/sprites/gallery/walk-prototype.ts [--out <file>]
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { parseArgs } from 'node:util';

import type { BoGaAnimation } from '../../../src/sprites/animations';
import { DEFAULT_SPRITE_CHARACTER } from '../../../src/sprites/character';
import { cardClipId, clipById, type ClipId } from '../../../src/sprites/clips';
import { entryFrames, exitFrames, LIFT_EXITS, shiftPose, type LiftExit } from '../../../src/sprites/exits';
import { buildRamps } from '../../../src/sprites/palette';
import { drawPose } from '../../../src/sprites/raster';
import { REST_STAND, Timeline, withoutPlate, type Effects, type Keyframe, type Pose } from '../../../src/sprites/rig';
import { BOUNCY, JOG, PACE, PLAIN, POWER, SHUFFLE, SNEAK, STROLL, STRUT, walkBetween, walkPose, type Gait, type WalkFrame } from '../../../src/sprites/walk';
import { frameRects } from './paint';
import { encodePng } from './png';

const SCALE = 2;
const PT_PER_UNIT = 2; // a 64 pt sprite is 32 units across
const BUTTON_PT = 358; // a 390 pt phone less its 16 pt margins
const BUTTON_UNITS = BUTTON_PT / PT_PER_UNIT;
const LOGGER_FRAME_LEFT = (BUTTON_PT - 12 - 64) / PT_PER_UNIT; // right-aligned, 12 pt in
const SESSION_FRAME_LEFT = (BUTTON_PT - 64) / 2 / PT_PER_UNIT; // centred

const character = DEFAULT_SPRITE_CHARACTER;
const ramps = buildRamps(character);
const look = { hairStyle: character.hairStyle, accessory: character.accessory, floor: false };

// ---- frames → PNG, deduplicated ----

const images: string[] = [];
const imageIndex = new Map<string, number>();

const transparentPng = (keyframe: Keyframe): string => {
  const frame = drawPose(keyframe.pose, keyframe.fx, look, SCALE);
  const size = frame.grid ?? 32;
  const rgba = new Uint8Array(size * size * 4);
  for (const { x, y, w, colour, alpha } of frameRects(frame, ramps)) {
    const rgb = [1, 3, 5].map((at) => parseInt(colour.slice(at, at + 2), 16));
    for (let column = x; column < x + w; column += 1) {
      const at = (y * size + column) * 4;
      const under = rgba[at + 3] / 255;
      const out = alpha + under * (1 - alpha);
      rgb.forEach((value, i) => { rgba[at + i] = out ? Math.round((value * alpha + rgba[at + i] * under * (1 - alpha)) / out) : 0; });
      rgba[at + 3] = Math.round(out * 255);
    }
  }
  return `data:image/png;base64,${encodePng({ width: size, height: size, rgba }).toString('base64')}`;
};

const imageOf = (keyframe: Keyframe): number => {
  const key = JSON.stringify([keyframe.pose, { ...keyframe.fx, tick: keyframe.fx.balls || keyframe.fx.zzz ? keyframe.fx.tick : 0 }]);
  const known = imageIndex.get(key);
  if (known !== undefined) return known;
  images.push(transparentPng(keyframe));
  imageIndex.set(key, images.length - 1);
  return images.length - 1;
};

// ---- building a scenario ----

type Track = { name: string; note: string; surface: 'session' | 'logger' | 'tile'; anchor: number; frames: WalkFrame[] };

const kf = (pose: Pose, fx: Effects = {}): Keyframe => ({ pose, fx: { ...fx, tick: 0 } });
const at = (along: number, left = false) => (keyframe: Keyframe): WalkFrame => ({ keyframe, along, left });
const hold = (keyframe: Keyframe, count: number, along: number, left = false) => Array.from({ length: count }, () => at(along, left)(keyframe));
const clip = (id: ClipId, from = 0, to?: number) => clipById(id).keyframes.slice(from, to);
const last = (frames: WalkFrame[]) => frames[frames.length - 1];

/** An idle's looping middle as the walk's upper body. */
const looping = (id: ClipId, from: number, to: number) => {
  const frames = clip(id, from, to);
  return (index: number) => frames[index % frames.length];
};

/** Turning round: a beat standing, mirrored the other way. */
const turn = (pose: Pose, along: number, left: boolean, fx: Effects = {}) => hold(kf(pose, fx), 3, along, left);

const stroll = (from: number, to: number, gait: Gait = STROLL, hipX = REST_STAND.hip[0], rest: Pose = REST_STAND) =>
  walkBetween(from, to, gait, hipX, undefined, rest);

// ---- sink and rise ----

const easeIn = (t: number) => t * t;
const easeOut = (t: number) => 1 - (1 - t) ** 2;
const SUNK = 32;

/** The equipment sinks through the floor beside the standing character: a rumble, the drop, the dust. */
const sinkFrames = (pose: Pose, fx: Effects): Keyframe[] => [
  ...[1, 0, 1, 0].map((sink) => kf(pose, { ...fx, sink })),
  ...Array.from({ length: 10 }, (_, i) => kf(pose, { ...fx, sink: SUNK * easeIn((i + 1) / 10), dust: (i + 1) / 14 })),
  ...Array.from({ length: 4 }, (_, i) => kf(pose, { ...fx, sink: SUNK, dust: (11 + i) / 14 })),
];

/** The equipment rises out of the floor in a cloud of dust and settles with a pop. */
const riseFrames = (pose: Pose, fx: Effects): Keyframe[] => [
  ...Array.from({ length: 3 }, (_, i) => kf(pose, { ...fx, sink: SUNK, dust: (i + 1) / 16 })),
  ...Array.from({ length: 10 }, (_, i) => kf(pose, { ...fx, sink: SUNK * (1 - easeOut((i + 1) / 10)) - (i === 9 ? 1 : 0), dust: (4 + i) / 16 })),
  kf(pose, { ...fx, sink: 0, dust: 14 / 16 }), kf(pose, { ...fx, sink: 0, dust: 15 / 16 }),
];

const atSpotPose = (exit: LiftExit, pose: Pose = REST_STAND): Pose => ({ ...shiftPose(withoutPlate(pose), exit.spot.dx), ...exit.spot.parked });
const sceneFx = (exit: LiftExit): Effects => ({ ...exit.spot.fx, scene: exit.scene });

/** A lift's equipment sinking and rising in place, as a looping tile. */
const equipmentTile = (lift: BoGaAnimation): Track => {
  const exit = LIFT_EXITS[lift] as LiftExit;
  const standing = atSpotPose(exit);
  const bare = shiftPose(REST_STAND, exit.spot.dx);
  const frames = [
    ...Array.from({ length: 8 }, () => kf(standing, sceneFx(exit))),
    ...sinkFrames(standing, sceneFx(exit)),
    ...Array.from({ length: 10 }, () => kf(bare)),
    ...riseFrames(standing, sceneFx(exit)),
    ...Array.from({ length: 8 }, () => kf(standing, sceneFx(exit))),
  ];
  return { name: lift, note: '', surface: 'tile', anchor: 0, frames: frames.map(at(0)) };
};

// ---- the scenarios ----

const SESSION_HOME = SESSION_FRAME_LEFT + REST_STAND.hip[0];

const strollScenario = (): Track => {
  const home = SESSION_HOME;
  const frames = [
    ...hold(kf(REST_STAND), 10, home),
    ...stroll(home, BUTTON_UNITS - 14),
    ...turn(REST_STAND, BUTTON_UNITS - 14, true),
    ...stroll(BUTTON_UNITS - 14, 16),
    ...turn(REST_STAND, 16, false),
    ...stroll(16, home),
    ...hold(kf(REST_STAND), 10, home),
  ];
  return { name: 'Stroll', note: 'Plain walk across + Add exercise and back; turns are a three-frame beat, mirrored.', surface: 'session', anchor: REST_STAND.hip[0], frames };
};

/** An idle played in place to its looping part, walked with it, then finished in place. */
const idleWalk = (
  name: string, note: string, id: ClipId, [intro, outro]: [number, number], legs: { to: number; gait: Gait; back?: boolean },
): Track => {
  const home = SESSION_HOME;
  const upper = looping(id, intro, outro);
  const there = walkBetween(home, legs.to, legs.gait, REST_STAND.hip[0], upper, clip(id)[intro].pose);
  const frames: WalkFrame[] = [...clip(id, 0, intro).map(at(home)), ...there];
  let along = legs.to;
  let left = legs.to < home;
  if (legs.back) {
    const lastUpper = last(there).keyframe;
    frames.push(...hold(lastUpper, 3, along, !left));
    const back = walkBetween(along, home, legs.gait, REST_STAND.hip[0], upper, lastUpper.pose);
    frames.push(...back);
    along = home;
    left = !left;
  }
  // Finish the idle where it stopped, facing the way it walked.
  frames.push(...clip(id, outro).map((keyframe) => at(along, left)(keyframe)));
  if (left) frames.push(...turn(REST_STAND, along, false));
  return { name, note, surface: 'session', anchor: REST_STAND.hip[0], frames };
};

const curlScenario = (): Track => {
  const home = SESSION_HOME;
  const reps = clip(cardClipId('curl', 'rep'));
  const holding = clip(cardClipId('curl', 'waiting'))[0].pose;
  const dumbbell = holding.plate as readonly [number, number, number];
  const poof = (t: number) => ({ poof: { x: dumbbell[0], y: dumbbell[1], t } });
  const out = Array.from({ length: 8 }, (_, i) => kf(i < 3 ? holding : withoutPlate(holding), poof((i + 1) / 9)));
  const lower = new Timeline().hold(withoutPlate(holding), 0).to(REST_STAND, 4).frames;
  const raise = new Timeline().hold(REST_STAND, 0).to(withoutPlate(holding), 4).frames;
  const back = Array.from({ length: 8 }, (_, i) => kf(i < 3 ? withoutPlate(holding) : holding, poof((i + 1) / 9)));
  const target = 30;
  const frames = [
    ...[...reps, ...reps].map(at(home)),
    ...hold(kf(holding), 6, home),
    ...out.map(at(home)), ...lower.map(at(home)),
    ...stroll(home, target), ...hold(kf(REST_STAND), 4, target, true),
    ...clip('idle/fidget').map(at(target, true)),
    ...turn(REST_STAND, target, false),
    ...stroll(target, home),
    ...raise.map(at(home)), ...back.map(at(home)), ...hold(kf(holding), 4, home),
    ...[...reps, ...reps].map(at(home)),
  ];
  return {
    name: 'Curl: dumbbell poofs out, stroll, poofs back',
    note: 'Small equipment needs no design: it vanishes in a puff where it is held, and reappears the same way before the next set.',
    surface: 'session', anchor: REST_STAND.hip[0], frames,
  };
};

const benchScenario = (): Track => {
  const exit = LIFT_EXITS.bench as LiftExit;
  const anchor = REST_STAND.hip[0] + exit.spot.dx;
  const home = LOGGER_FRAME_LEFT + anchor;
  const standing = atSpotPose(exit);
  const bare = shiftPose(REST_STAND, exit.spot.dx);
  const reps = clip(cardClipId('bench', 'rep'));
  const target = 40;
  const upper = looping('idle/phone-scroll', 15, 48);
  const phoneIn = clip('idle/phone-scroll', 0, 15).map((frame) => ({ ...frame, pose: shiftPose(frame.pose, exit.spot.dx) }));
  const phoneOut = clip('idle/phone-scroll', 48).map((frame) => ({ ...frame, pose: shiftPose(frame.pose, exit.spot.dx) }));
  const shuffled = walkBetween(home, target, SHUFFLE, anchor, (index) => {
    const frame = upper(index);
    return { ...frame, pose: shiftPose(frame.pose, exit.spot.dx) };
  }, phoneIn[phoneIn.length - 1].pose);
  const frames = [
    ...reps.map(at(home)),
    ...exitFrames(exit).map(at(home)),
    ...hold(kf(standing, sceneFx(exit)), 8, home),
    ...sinkFrames(standing, sceneFx(exit)).map(at(home)),
    ...phoneIn.map(at(home)),
    ...shuffled,
    ...phoneOut.map(at(target, true)),
    ...turn(bare, target, false),
    ...walkBetween(target, home, STROLL, anchor, undefined, bare),
    ...hold(kf(bare), 3, home),
    ...riseFrames(standing, sceneFx(exit)).map(at(home)),
    ...hold(kf(standing, sceneFx(exit)), 4, home),
    ...entryFrames(exit).map(at(home)),
    ...[...reps, ...reps].map(at(home)),
  ];
  return {
    name: 'Bench: sinks into the floor, phone shuffle, rises back',
    note: 'Logger. After the exit the bench rumbles and sinks through the floor in dust; BoGa shuffles off on the phone, strolls back, the bench rises with a pop, entry, reps.',
    surface: 'logger', anchor, frames,
  };
};

const scenarios = (): Track[] => [
  strollScenario(),
  idleWalk('Phone shuffle', 'Phone-scroll layered on a short shuffle stride.', 'idle/phone-scroll', [15, 48], { to: 40, gait: SHUFFLE }),
  idleWalk('Thinking, pacing', 'Hand on chin, thought bubble, pacing out and back.', 'idle/thinking', [13, 55], { to: SESSION_HOME + 34, gait: PACE, back: true }),
  idleWalk('Juggling stroll', 'Three-ball juggle carried along on a shuffle.', 'idle/juggling', [17, 65], { to: SESSION_HOME + 40, gait: SHUFFLE }),
  idleWalk('Scratching stroll', 'Head scratch on the move.', 'idle/scratching', [12, 28], { to: 36, gait: PACE }),
  curlScenario(),
  benchScenario(),
];

const TILE_LIFTS: BoGaAnimation[] = [
  'bench', 'pullup', 'pushdown', 'preacher-curl', 'dumbbell-bench-press', 'smith-incline-bench-press-60',
  'seated-leg-curl-machine', 'seated-leg-extension-machine', 'dumbbell-arnold-press',
];

// ---- the page ----

const serialise = (track: Track) => ({
  name: track.name, note: track.note, surface: track.surface, anchor: track.anchor,
  frames: track.frames.map(({ keyframe, along, left }) => [imageOf(keyframe), Math.round(along * 100) / 100, left ? 1 : 0]),
});

const cycleStrip = (gait: Gait) => Array.from({ length: gait.frames }, (_, i) => imageOf(kf(walkPose(i, gait))));

const WALK_TYPES: [string, Gait, string][] = [
  ['Plain (last time)', PLAIN, 'The first prototype, for comparison.'],
  ['Bouncy', BOUNCY, 'Heel-toe, a big bounce with the head a beat behind, loose arms.'],
  ['Power walk', POWER, 'Quick short steps, leaning in, elbows at right angles pumping.'],
  ['Strut', STRUT, 'Long slow steps, chest out leaning back, big arm swing and a head nod.'],
  ['Jog', JOG, 'Both feet leave the ground; arms bent and pumping.'],
  ['Cartoon sneak', SNEAK, 'Hunched on tiptoe, huge high-kneed steps, hands up like paws.'],
];

/** One walk type across + Add exercise and back. */
const walkType = ([name, gait, note]: [string, Gait, string]): Track => {
  const home = SESSION_HOME;
  const right = BUTTON_UNITS - 14;
  const frames = [
    ...hold(kf(REST_STAND), 6, home),
    ...walkBetween(home, right, gait, REST_STAND.hip[0]),
    ...turn(REST_STAND, right, true),
    ...walkBetween(right, 16, gait, REST_STAND.hip[0]),
    ...turn(REST_STAND, 16, false),
    ...walkBetween(16, home, gait, REST_STAND.hip[0]),
    ...hold(kf(REST_STAND), 6, home),
  ];
  return { name, note, surface: 'session', anchor: REST_STAND.hip[0], frames };
};

const WALKS_ONLY = process.argv.includes('--walks');

const page = (): string => {
  const tracks = (WALKS_ONLY ? WALK_TYPES.map(walkType) : scenarios()).map(serialise);
  const tiles = WALKS_ONLY ? [] : TILE_LIFTS.map((lift) => serialise(equipmentTile(lift)));
  const cycles = WALKS_ONLY
    ? Object.fromEntries(WALK_TYPES.map(([name, gait]) => [`${name} (${gait.frames} frames)`, cycleStrip(gait)]))
    : { Stroll: cycleStrip(STROLL), Pace: cycleStrip(PACE), Shuffle: cycleStrip(SHUFFLE) };
  const data = JSON.stringify({ images, tracks, tiles, cycles, button: BUTTON_PT });
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>BoGa walking prototype</title>
<style>
body{font:14px -apple-system,system-ui,sans-serif;background:#ece9e3;color:#222;margin:24px}
h1{font-size:20px;margin:0 0 4px}h2{font-size:15px;margin:28px 0 6px}p{margin:4px 0;color:#555;max-width:760px}
.controls{position:sticky;top:0;background:#ece9e3;padding:8px 0;z-index:5;display:flex;gap:12px;align-items:center;flex-wrap:wrap}
button,select{font:inherit}
.phone{background:#f8f7f4;border-radius:20px;padding:110px 16px 18px;width:${BUTTON_PT}px;box-shadow:0 1px 4px #0002;transform-origin:top left}
.wrap{display:inline-block}
.btn{position:relative;height:48px;border-radius:12px;display:flex;align-items:center;justify-content:center;font-weight:600}
.btn.session{background:#fff;border:1.5px solid #d7d2c8;color:#333}.btn.logger{background:#2f6b4f;color:#fff}
.sprite{position:absolute;width:64px;height:64px;image-rendering:pixelated;pointer-events:none}
.tiles{display:flex;flex-wrap:wrap;gap:14px}.tile{background:#f8f7f4;border-radius:10px;padding:8px;text-align:center;font-size:12px;color:#555}
.tile .floor{width:128px;border-top:2px solid #cfc8bb}
.tile img{width:128px;height:128px;image-rendering:pixelated;display:block}
.strip img{width:128px;height:128px;image-rendering:pixelated;background:#f8f7f4;border-bottom:2px solid #cfc8bb;margin-right:2px}
.frame{font:11px ui-monospace,monospace;color:#888;margin-left:6px}
</style></head><body>
<h1>BoGa walking: prototype</h1>
<p>Rendered with the app's rasteriser at 2× (the app's own density) and shown at the app's 64 pt. Buttons are a neutral mock, not app styling. 12 fps.</p>
<div class="controls">
<button id="play">Pause</button><button id="step">Step</button>
<label>Speed <select id="speed"><option value="1">1×</option><option value="0.5">½×</option><option value="0.25">¼×</option></select></label>
<label>Zoom <select id="zoom"><option value="1">1×</option><option value="2" selected>2×</option></select></label>
</div>
<div id="tracks"></div>
${WALKS_ONLY ? '' : `<h2>Large equipment: one generic sink / rise</h2>
<p>Every piece with an exit, at its spot: rumble, sink with dust, gone, rise with dust and a one-unit pop.</p>`}
<div class="tiles" id="tiles"></div>
<h2>Walk cycles, frame by frame</h2>
<div id="cycles"></div>
<script>
const D=${data};
const FPS=12;let playing=true,speed=1,tick=0;
const root=document.getElementById('tracks');
const views=D.tracks.map(t=>{
  const h=document.createElement('h2');h.textContent=t.name;root.appendChild(h);
  const p=document.createElement('p');p.textContent=t.note;root.appendChild(p);
  const wrap=document.createElement('div');wrap.className='wrap';
  const phone=document.createElement('div');phone.className='phone';
  const btn=document.createElement('div');btn.className='btn '+t.surface;btn.textContent=t.surface==='session'?'+ Add exercise':'Complete exercise';
  const img=document.createElement('img');img.className='sprite';btn.appendChild(img);
  const label=document.createElement('span');label.className='frame';
  phone.appendChild(btn);wrap.appendChild(phone);root.appendChild(wrap);root.appendChild(label);
  return {t,img,label,phone,wrap};
});
const tileRoot=document.getElementById('tiles');
const tileViews=D.tiles.map(t=>{const d=document.createElement('div');d.className='tile';const img=document.createElement('img');const f=document.createElement('div');f.className='floor';d.append(img,f,document.createTextNode(t.name));tileRoot.appendChild(d);return {t,img};});
const cyc=document.getElementById('cycles');
for(const [name,ids] of Object.entries(D.cycles)){const p=document.createElement('p');p.textContent=name;const s=document.createElement('div');s.className='strip';for(const i of ids){const im=document.createElement('img');im.src=D.images[i];s.appendChild(im);}cyc.append(p,s);}
function draw(){
  for(const v of views){const n=v.t.frames.length;const i=tick%n;const [img,along,left]=v.t.frames[i];
    v.img.src=D.images[img];
    const hipPt=along*2,a=v.t.anchor*2;
    const x=left?hipPt-(64-a):hipPt-a;
    v.img.style.left=x+'px';v.img.style.top=(-60)+'px';v.img.style.transform=left?'scaleX(-1)':'';
    v.label.textContent=(i+1)+'/'+n;}
  for(const v of tileViews){const n=v.t.frames.length;v.img.src=D.images[v.t.frames[tick%n][0]];}
}
let acc=0,lastT=performance.now();
function loop(now){const dt=now-lastT;lastT=now;if(playing){acc+=dt*speed;while(acc>=1000/FPS){acc-=1000/FPS;tick++;}}draw();requestAnimationFrame(loop);}
requestAnimationFrame(loop);window.__seek=t=>{playing=false;tick=t;draw();};
document.getElementById('play').onclick=e=>{playing=!playing;e.target.textContent=playing?'Pause':'Play';};
document.getElementById('step').onclick=()=>{playing=false;document.getElementById('play').textContent='Play';tick++;};
document.getElementById('speed').onchange=e=>{speed=+e.target.value;};
const setZoom=z=>{for(const v of views){v.phone.style.transform='scale('+z+')';v.wrap.style.width=(${BUTTON_PT}+32)*z+'px';v.wrap.style.height=(176)*z+'px';}};
document.getElementById('zoom').onchange=e=>setZoom(+e.target.value);setZoom(2);
</script></body></html>`;
};

const { out } = parseArgs({
  options: {
    out: { type: 'string', default: join(__dirname, '..', '..', '..', 'artifacts', 'sprites-gallery', WALKS_ONLY ? 'walk-types.html' : 'walk-prototype.html') },
    walks: { type: 'boolean', default: false },
  },
}).values;
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, page());
console.log(`Wrote ${out} (${images.length} frames)`);
