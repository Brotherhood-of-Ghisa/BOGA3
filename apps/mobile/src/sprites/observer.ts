import type { UmarellStyle } from './umarell';

type Point = { x: number; y: number };

function inPolygon(p: Point, points: readonly Point[], includeEdges = false): boolean {
  let inside = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const a = points[i];
    const b = points[j];
    if (includeEdges && (p.x - a.x) * (b.y - a.y) === (p.y - a.y) * (b.x - a.x) &&
      p.x >= Math.min(a.x, b.x) && p.x <= Math.max(a.x, b.x) &&
      p.y >= Math.min(a.y, b.y) && p.y <= Math.max(a.y, b.y)) return true;
    if ((a.y > p.y) !== (b.y > p.y) && p.x < a.x + (b.x - a.x) * (p.y - a.y) / (b.y - a.y)) {
      inside = !inside;
    }
  }
  return inside;
}

function pixelPaths(
  pixels: readonly (string | undefined)[], columns: number, rows: number, size: number,
): [string, string][] {
  const paths = new Map<string, string[]>();
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < columns;) {
      const color = pixels[row * columns + col];
      let end = col + 1;
      while (end < columns && pixels[row * columns + end] === color) end++;
      if (color) {
        const run = (end - col) * size;
        const commands = paths.get(color) ?? [];
        commands.push('M' + col * size + ' ' + row * size + 'h' + run + 'v' + size + 'h-' + run + 'z');
        paths.set(color, commands);
      }
      col = end;
    }
  }
  return Array.from(paths, ([color, commands]) => [color, commands.join('')]);
}

// The painted rear-side poses share a rig and vary the outfit, lean and right-foot tap.
const variants = {
  'classic-observer': { jacket: ['#265764', '#318778', '#67b59a'], sleeve: ['#265764', '#318778', '#67b59a'],
    trousers: ['#383856', '#555b84', '#7986ab'], lean: 0, headDrop: 0, cap: false,
    toe: [0,0,0,0,0,0,1,2,2,0,0,0,1,2,2,0,0,0,0,0,0,0,0,0] },
  'flat-cap': { jacket: ['#353a53', '#505b77', '#7786a0'], sleeve: ['#754c49', '#a46858', '#c38465'],
    trousers: ['#5d534e', '#80705f', '#a29276'], lean: -1, headDrop: -1, cap: true,
    toe: [0,0,0,0,0,0,0,0,0,0,1,2,3,3,2,1,0,0,0,0,0,0,0,0] },
  'site-regular': { jacket: ['#824841', '#b3654e', '#df9a68'], sleeve: ['#824841', '#b3654e', '#df9a68'],
    trousers: ['#333d52', '#4e5b6d', '#748899'], lean: 2, headDrop: 1, cap: false,
    toe: [0,0,0,0,0,0,0,2,3,0,0,2,3,0,0,2,3,0,0,0,0,0,0,0] },
};
const ink = '#242337';
const skin = ['#a15750', '#dc8b60', '#f5b979'];

const columns = 64;
const rows = 52;
type Vertex = [number, number];

function draw(variant: typeof variants[keyof typeof variants], frame: number) {
  const pixels: (string | undefined)[] = Array(columns * rows);
  const fill = (color: string, x: number, y: number, w: number, h: number) => {
    for (let row = y; row < y + h; row++) {
      pixels.fill(color, row * columns + x, row * columns + x + w);
    }
  };
  const polygon = (color: string, vertices: readonly Vertex[]) => {
    const points = vertices.map(([x, y]) => ({ x, y }));
    const xs = points.map(({ x }) => x);
    const ys = points.map(({ y }) => y);
    for (let y = Math.min(...ys); y < Math.max(...ys); y++) {
      for (let x = Math.min(...xs); x < Math.max(...xs); x++) {
        if (inPolygon({ x: x + 0.5, y: y + 0.5 }, points, true)) fill(color, x, y, 1, 1);
      }
    }
  };
  const boot = (x: number, y: number, toe: number, near: boolean) => {
    const sole = near ? '#bfc9c1' : '#727784';
    polygon(ink, [[x,y-4],[x+4,y-4],[x+7,y-3-toe],[x+10,y-3-toe],[x+12,y-1-toe],[x+12,y+1-toe],[x+8,y+1-toe],[x+4,y+1],[x,y+1]]);
    polygon(near ? '#585e75' : '#46495e', [[x+1,y-3],[x+4,y-3],[x+7,y-2-toe],[x+10,y-2-toe],[x+11,y-toe],[x+7,y-toe],[x+4,y],[x+1,y]]);
    polygon(sole, [[x+1,y-1],[x+4,y-1],[x+8,y-1-toe],[x+11,y-1-toe],[x+11,y-toe],[x+8,y-toe],[x+4,y],[x+1,y]]);
  };
  const [dark, face, light] = variant.jacket;
  const [sleeveDark, sleeveFace, sleeveLight] = variant.sleeve;
  const [pantDark, pant, pantLight] = variant.trousers;
  const lean = variant.lean;
  const toe = variant.toe[frame];
  const nod = variant.cap && frame >= 11 && frame <= 13 ? 1 : 0;

  fill('#6774744d', 21, 46, 27, 1);
  fill('#6974742e', 25, 47, 19, 1);

  // The far left leg bears his weight. The nearer right boot pivots at its heel.
  polygon(ink, [[24,29],[33,29],[32,36],[29,44],[23,44],[23,38]]);
  polygon(pantDark, [[25,30],[31,30],[31,36],[28,43],[24,43],[24,38]]);
  polygon(pant, [[26,33],[29,33],[28,38],[27,41],[25,41]]);
  boot(23, 44, 0, false);
  polygon(ink, [[29,28],[37,29],[38,35],[36,40],[36,45],[30,45],[30,41],[31,36],[28,32]]);
  polygon(pant, [[30,30],[36,30],[37,35],[35,40],[35,44],[31,44],[31,41],[32,36]]);
  polygon(pantDark, [[30,31],[33,32],[34,36],[32,43],[31,43],[31,41],[32,36]]);
  polygon(pantLight, [[35,33],[36,34],[36,36],[34,41],[33,41],[34,36]]);
  boot(31, 46, toe, true);

  // Far sleeve, torso back, and the right sleeve wrapping toward the clasp.
  polygon(ink, [[26+lean,16],[29+lean,21],[27,26],[29,29],[27,32],[22,29],[21,26],[22+lean,20]]);
  polygon(sleeveDark, [[26+lean,18],[28+lean,21],[26,26],[28,29],[26,30],[23,28],[22,26],[23+lean,21]]);
  polygon(ink, [[28+lean,15],[35+lean,15],[39+lean,18],[40+lean,22],[38,27],[38,31],[35,33],[26,33],[23,30],[24,25],[24+lean,20]]);
  polygon(dark, [[28+lean,16],[35+lean,16],[38+lean,19],[39+lean,22],[37,27],[37,31],[34,32],[26,32],[24,30],[25,25],[25+lean,20]]);
  polygon(face, [[28+lean,17],[34+lean,17],[37+lean,19],[36,26],[34,30],[26,30],[25,27],[26+lean,21]]);
  polygon(light, [[28+lean,17],[34+lean,17],[34+lean,18],[30+lean,18],[27+lean,21],[26+lean,21]]);
  polygon(dark, [[30+lean,18],[31+lean,18],[30+lean,22],[29,26],[28,26],[29+lean,21]]);
  fill(ink, 26, 31, 9, 1);
  fill(dark, 32, 30, 4, 1);
  polygon(ink, [[34+lean,17],[38+lean,17],[41+lean,20],[40+lean,25],[36,29],[31,32],[28,29],[31,26],[35,24],[34+lean,22]]);
  polygon(sleeveFace, [[35+lean,18],[38+lean,18],[40+lean,20],[39+lean,24],[35,28],[31,31],[29,29],[32,27],[36,24],[35+lean,22]]);
  polygon(sleeveDark, [[39+lean,21],[40+lean,21],[39+lean,24],[35,28],[31,31],[30,30],[34,27]]);
  polygon(sleeveLight, [[35+lean,18],[38+lean,18],[40+lean,20],[38+lean,20],[37+lean,19],[35+lean,19]]);
  polygon(ink, [[24,27],[27,26],[29,27],[30,28],[33,29],[32,32],[28,33],[25,31],[24,30]]);
  polygon(skin[0], [[25,28],[27,27],[30,29],[32,29],[31,31],[28,32],[26,30],[25,30]]);
  fill(skin[1], 26, 28, 2, 2);
  fill(skin[2], 27, 28, 2, 1);
  fill(skin[1], 28, 30, 3, 1);
  fill(skin[2], 29, 30, 2, 1);

  // Most of the head reads as the back. The ear and cheek mark the viewing side.
  const headY = variant.headDrop + nod;
  const head = (color: string, vertices: readonly Vertex[]) =>
    polygon(color, vertices.map(([x, y]) => [x + lean, y + headY]));
  const detail = (color: string, x: number, y: number, w: number, h: number) =>
    fill(color, x + lean, y + headY, w, h);
  polygon(ink, [[30+lean,13],[37+lean,13],[38+lean,16],[36+lean,19],[30+lean,18],[29+lean,16]]);
  polygon(skin[0], [[31+lean,14],[36+lean,14],[37+lean,16],[35+lean,18],[31+lean,17]]);
  head(ink, [[32,6],[39,6],[42,8],[43,11],[44,12],[44,14],[43,16],[41,18],[35,18],[31,16],[29,13],[29,9]]);
  head(skin[1], [[32,7],[39,7],[41,9],[42,12],[43,12],[43,14],[42,16],[40,17],[35,17],[32,15],[30,12],[30,9]]);
  head(variant.lean === 2 ? '#6d697b' : '#747481', [[32,7],[39,7],[41,9],[42,11],[40,12],[38,12],[38,15],[36,17],[32,15],[30,13],[30,9]]);
  head('#aaa6a8', [[32,8],[37,7],[40,8],[41,10],[38,9],[35,10],[33,12],[31,11],[31,9]]);
  head('#55566b', [[30,11],[32,11],[32,13],[34,14],[38,14],[38,16],[36,17],[32,15],[30,13]]);
  detail(skin[0], 38, 12, 3, 4);
  detail(skin[2], 39, 12, 2, 2);
  detail(skin[1], 39, 14, 1, 1);
  detail(skin[0], 41, 15, 1, 1);
  if (variant.cap) {
    head(ink, [[28,10],[29,7],[32,5],[40,5],[43,7],[44,9],[47,10],[47,11],[42,12],[29,12]]);
    head('#8c7059', [[29,10],[30,7],[33,6],[40,6],[42,7],[43,9],[41,11],[30,11]]);
    head('#c3a47a', [[30,8],[33,6],[39,6],[42,8],[38,8],[35,9],[30,9]]);
    detail('#a48966', 39, 10, 7, 1);
  }
  return pixelPaths(pixels, columns, rows, 1);
}

// Each observer has its own gait. Paint a new toe position or nod only once.
const poses = new Map<string, ReturnType<typeof draw>>();
export const tapFrames = (style: UmarellStyle) => variants[style].toe.length;
export function observerFrame(style: UmarellStyle, frame: number) {
  const variant = variants[style];
  const key = [style, variant.toe[frame], variant.cap && frame >= 11 && frame <= 13].join('/');
  if (!poses.has(key)) poses.set(key, draw(variant, frame));
  return poses.get(key)!;
}
