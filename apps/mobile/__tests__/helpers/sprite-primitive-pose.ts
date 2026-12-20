import { Canvas, paint } from '@/src/sprites/raster-canvas';
import { drawnPose, paintBody, shifted } from '@/src/sprites/raster-body';
import { drawEquipment, NOTHING } from '@/src/sprites/raster-equipment';
import { headOf, paintHead } from '@/src/sprites/raster-head';
import { equipmentOf, farWrist } from '@/src/sprites/raster-held';
import { farPoint, type Effects, type Pose } from '@/src/sprites/rig';
import { drawSunk, finishPose, type SpriteFrame, type SpriteLook } from '@/src/sprites/raster';
import { clipById, type ClipId } from '@/src/sprites/clips';

// Unit-space fixture for the shading, outline, head and joint seam tests.
// Keep these checks independent of camera projection and preset proportions.
/** The far leg, in shadow (a pixel behind unless it moves on its own), and the far arm when it is out. */
const drawFarLimbs = (canvas: Canvas, pose: Pose) => {
  const knee = farPoint(pose, 'knee');
  const ankle = farPoint(pose, 'ankle');
  canvas.limb(shifted(pose.hip, -1), knee, 3, paint('bottoms', 2, true));
  canvas.limb(knee, ankle, 2, paint('skin', 2, true));
  canvas.limb(ankle, farPoint(pose, 'toe'), 2, paint('shoe', 2, true));
  if (!pose.far?.elb && !pose.far?.hand) return;
  const elbow = farPoint(pose, 'elb');
  canvas.limb(shifted(pose.neck, -1), elbow, 2, paint('skin', 2, true));
  canvas.limb(elbow, farPoint(pose, 'hand'), 2, paint('skin', 2, true));
};

const drawFarPressArm = (canvas: Canvas, pose: Pose) => {
  const elbow = shifted(pose.elb, -5);
  canvas.limb(shifted(pose.neck, -2), elbow, 2, paint('skin', 2, true));
  canvas.limb(elbow, farWrist(pose.hand), 2, paint('skin', 2, true));
};

/** One frame of a pose. `scale` is the pixels per unit, a whole number from 1 to 8. */
export const drawPose = (source: Pose, fx: Effects & { tick: number }, look: SpriteLook, scale = 1): SpriteFrame => {
  const pose = drawnPose(source, fx);
  const canvas = new Canvas(scale);
  const equipment = equipmentOf(pose, fx);
  const sinking = fx.sink !== undefined;
  // Sinking, the equipment is all behind the character: it stands beside it.
  const span = sinking
    ? drawSunk(canvas, [equipment.scene, equipment.betweenLegs ?? NOTHING, equipment.between ?? NOTHING, equipment.farHand ?? NOTHING, ...equipment.held], fx.sink ?? 0)
    : null;
  if (!sinking) drawEquipment(canvas, equipment.scene);
  if (!sinking && equipment.farHand && !fx.dumbbellsDown) drawFarPressArm(canvas, pose);
  if (!sinking && equipment.farHand) drawEquipment(canvas, equipment.farHand);
  drawFarLimbs(canvas, pose);
  if (!sinking && equipment.betweenLegs) drawEquipment(canvas, equipment.betweenLegs);
  paintBody(canvas, pose, look, !sinking && equipment.between ? (target) => drawEquipment(target, equipment.between!) : undefined);
  if (!sinking) equipment.held.forEach((held) => drawEquipment(canvas, held));
  const head = headOf(canvas, pose);
  paintHead(canvas, head, fx, look);
  return finishPose(canvas, pose, fx, look, { balls: equipment.balls, span });
};

const frameCache = new Map<string, SpriteFrame[]>();

/** A clip's rasterised frames, its tail after them, for one look; colours are applied at paint time. */
export const clipFrames = (id: ClipId, look: SpriteLook): SpriteFrame[] => {
  const key = `${id}:${look.hairStyle}:${look.accessory}:${look.floor ? 'floor' : 'bare'}`;
  const cached = frameCache.get(key);
  if (cached) return cached;
  const clip = clipById(id);
  const frames = [...clip.keyframes, ...clip.tail].map((keyframe) => drawPose(keyframe.pose, keyframe.fx, look));
  frameCache.set(key, frames);
  return frames;
};
