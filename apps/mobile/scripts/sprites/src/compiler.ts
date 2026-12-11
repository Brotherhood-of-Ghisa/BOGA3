import { drawPose, drawReactionPose, height, inclinePressFrame, lyingFacePullFrame, resolvePose, validateFrame, viewAngles, width } from './geometry.ts';
import { equipmentFrame } from './exercise-lifts.ts';
import type { Shape, ViewAngle } from './geometry.ts';
import type { Palette } from './palette.ts';
import { toPixelSvg } from './pixels.ts';
import { angleLimits, isExerciseEquipment, isReactionEquipment, lintClip, motionLimits } from './source.ts';
import type { ClipSource, Joint, Motion } from './source.ts';

const frameRate = 24;
const columns = 8;
const joints = Object.keys(angleLimits) as Joint[];
const motionChannels = Object.keys(motionLimits) as Motion[];

type Frame = { atMs: number; label?: string; drawings: Shape[][] };
type SourceFile = { file: string; source: unknown };

function sampleTimes(poses: ClipSource['poses']): number[] {
  const end = poses.at(-1)!.atMs;
  const times = new Set(poses.map(pose => pose.atMs));
  for (let index = 0; index * 1000 / frameRate < end; index++) {
    times.add(Math.round(index * 1000 / frameRate));
  }
  return [...times].sort((a, b) => a - b);
}

function interpolate<Key extends string>(
  keys: readonly Key[], from: Partial<Record<Key, number>> | undefined,
  to: Partial<Record<Key, number>> | undefined, eased: number,
): Record<Key, number> {
  return Object.fromEntries(keys.map(key => {
    const start = from?.[key] ?? 0;
    const end = to?.[key] ?? 0;
    return [key, start + (end - start) * eased];
  })) as Record<Key, number>;
}

function sampleFramePose(poses: ClipSource['poses'], atMs: number) {
  const nextIndex = poses.findIndex(pose => pose.atMs >= atMs);
  const before = poses[Math.max(0, nextIndex - 1)];
  const after = poses[nextIndex];
  const progress = before === after ? 0 : (atMs - before.atMs) / (after.atMs - before.atMs);
  const eased = progress * progress * (3 - 2 * progress);
  return {
    angles: interpolate(joints, before.angles, after.angles, eased),
    motion: interpolate(motionChannels, before.motion, after.motion, eased),
  };
}

export function samplePose(poses: ClipSource['poses'], atMs: number): Record<Joint, number> {
  return sampleFramePose(poses, atMs).angles;
}

export const sampleMotion = (poses: ClipSource['poses'], atMs: number) => sampleFramePose(poses, atMs).motion;

function renderPose({ angles, motion }: ReturnType<typeof sampleFramePose>, equipment: ClipSource['equipment'], mirrorLook: boolean) {
  if (equipment === 'incline-bench') return (angle: ViewAngle) => inclinePressFrame(angles.press, angle);
  if (equipment === 'bench-rope-cable') return (angle: ViewAngle) => lyingFacePullFrame(angles.pull, angle);
  if (isExerciseEquipment(equipment)) return (angle: ViewAngle) => equipmentFrame(equipment, angles.lift, angle);
  if (isReactionEquipment(equipment)) {
    const { farUpperArm, farElbow, liftPx } = motion;
    const pose = resolvePose(angles, 'none', liftPx);
    const farPose = resolvePose({ ...angles, upperArm: farUpperArm, elbow: farElbow }, 'none', liftPx);
    const farIssues = validateFrame(farPose, [], 'none', liftPx);
    return (angle: ViewAngle) => {
      const shapes = drawReactionPose(pose, farPose, equipment, motion, angle, mirrorLook);
      return { shapes, issues: [...validateFrame(pose, shapes, 'none', liftPx), ...farIssues] };
    };
  }
  const pose = resolvePose(angles, equipment);
  return (angle: ViewAngle) => {
    const shapes = drawPose(pose, equipment, angle);
    return { shapes, issues: validateFrame(pose, shapes, equipment) };
  };
}

export function compileClip(input: unknown, file: string, mirrorLook = false) {
  const lintIssues = lintClip(input);
  if (lintIssues.length) throw new Error(lintIssues.map(issue => file + ': ' + issue).join('\n'));

  const source = input as ClipSource;
  const labels = new Map(source.poses.map(pose => [pose.atMs, pose.label]));
  const frames: Frame[] = sampleTimes(source.poses).map(atMs => {
    const render = renderPose(sampleFramePose(source.poses, atMs), source.equipment, mirrorLook);
    const drawings = viewAngles.map(angle => {
      const { shapes, issues } = render(angle);
      if (issues.length) throw new Error(file + ' (' + source.id + '), ' + atMs + ' ms, ' + angle + '°: ' + issues.join('; '));
      return shapes;
    });
    return { atMs, label: labels.get(atMs), drawings };
  });
  if (source.loop && JSON.stringify(frames[0].drawings) !== JSON.stringify(frames.at(-1)!.drawings)) {
    throw new Error(file + ' (' + source.id + '): a loop must end in its starting pose');
  }
  return { source, frames };
}

export function compileCatalog(entries: readonly SourceFile[], palette: Palette) {
  if (entries.length === 0) throw new Error('No clip sources found');
  const compiled = entries.map(({ file, source }) => ({ file, ...compileClip(source, file) }));
  compiled.sort((a, b) => a.source.id < b.source.id ? -1 : Number(a.source.id > b.source.id));
  const ids = new Map<string, string>();
  const symbols: string[] = [];
  const uses: string[] = [];
  const framesPerView = compiled.reduce((sum, clip) => sum + clip.frames.length, 0);
  let nextSideTile = 0;

  function emitFrame(id: string, tileIndex: number, shapes: Shape[]) {
    const x = (tileIndex % columns) * width;
    const y = Math.floor(tileIndex / columns) * height;
    symbols.push('  <g id="' + id + '" shape-rendering="crispEdges">\n' + toPixelSvg(shapes, palette) + '\n  </g>');
    uses.push('<use href="#' + id + '" x="' + x + '" y="' + y + '"/>');
    return { id, tile: [x, y, width, height] };
  }

  const clips = compiled.map(({ file, source, frames }) => {
    const previous = ids.get(source.id);
    if (previous !== undefined) throw new Error(file + ': duplicate clip id ' + source.id + ' (also in ' + previous + ')');
    ids.set(source.id, file);
    const sideTile = nextSideTile;
    nextSideTile += frames.length;
    return {
      id: source.id,
      title: source.title,
      description: source.description,
      durationMs: frames.at(-1)!.atMs,
      ...(source.loop ? { loop: true } : {}),
      frames: frames.map((frame, index) => ({
        ...emitFrame('sprite-' + source.id + '-' + index, sideTile + index, frame.drawings[0]),
        atMs: frame.atMs,
        label: frame.label,
      })),
      views: viewAngles.slice(1).map((angleDeg, index) => {
        const viewIndex = index + 1;
        return {
          angleDeg,
          frames: frames.map((frame, i) => emitFrame(
            'sprite-' + source.id + '-' + i + '-view-' + angleDeg,
            viewIndex * framesPerView + sideTile + i,
            frame.drawings[viewIndex],
          )),
        };
      }),
    };
  });
  const manifest = { version: 1, spriteSheet: 'sprites.svg', frameSize: { width, height }, viewAnglesDeg: viewAngles, clips };
  const sheetWidth = Math.min(uses.length, columns) * width;
  const sheetHeight = Math.ceil(uses.length / columns) * height;
  const definitions = symbols.join('\n');
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + sheetWidth + ' ' + sheetHeight +
    '">\n<title>Exercise sprite sheet</title>\n<defs>\n' + definitions + '\n</defs>\n' +
    uses.join('\n') + '\n</svg>\n';
  return { manifest, svg, definitions };
}
