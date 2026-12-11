import { useCallback, useEffect, useMemo, useState } from 'react';
import { StyleSheet, View, type LayoutChangeEvent, type LayoutRectangle } from 'react-native';
import { useReducedMotion } from 'react-native-reanimated';

import { ExerciseRepSprite, ImportedSpriteArtwork } from '@/components/sprites/exercise-rep-sprite';
import { KettlebellSwingSprite } from '@/components/sprites/kettlebell-swing-sprite';
import { useDefinitionLifts } from '@/components/sprites/card-sprite';
import { SpriteArtwork, SpriteView, useSpriteFrame } from '@/components/sprites/sprite-view';
import { useSpriteActive } from '@/components/sprites/use-sprite-active';
import { useTechniqueVideo } from '@/components/technique-video/playback-context';
import type { SessionViewExerciseCard } from '@/src/session-recorder/session-view-model';
import { KETTLEBELL_SWING_ANIMATION, isExerciseSpriteAnimation } from '@/src/sprites/animations';
import type { SpriteCharacter } from '@/src/sprites/character';
import { cardClipId, SPRITE_FPS } from '@/src/sprites/clips';
import { FLOOR_JUMP_LAST_FRAME, FLOOR_SPRITE_SIZE, floorJumpFrame } from '@/src/sprites/floor-jump';
import { CARTWHEEL_FRAME_COUNT, CARTWHEEL_SIZE, CARTWHEEL_VIEW_BOX, platformCartwheelFrame } from '@/src/sprites/platform-cartwheel';
import { advancePlatformMotion, reconcilePlatformMotion, startPlatformMotion } from '@/src/sprites/platform-motion';
import { drawPose } from '@/src/sprites/raster';
import { REST_STAND } from '@/src/sprites/rig';

type AnchorId = string | null;
type Anchors = ReadonlyMap<AnchorId, LayoutRectangle>;
export type MeasurePlatformAnchor = (id: AnchorId) => (event: LayoutChangeEvent) => void;
const NO_ANCHORS: Anchors = new Map();

// The summary, individual cards and sprite layer share the scroll content's origin.
export function usePlatformAnchors(sessionId: string | null) {
  const [layout, setLayout] = useState({ sessionId, anchors: NO_ANCHORS });
  const anchors = layout.sessionId === sessionId ? layout.anchors : NO_ANCHORS;
  const measure: MeasurePlatformAnchor = id => event => {
    const next = event.nativeEvent.layout;
    setLayout(current => {
      const previous = current.sessionId === sessionId ? current.anchors : NO_ANCHORS;
      const bounds = previous.get(id);
      if (bounds?.x === next.x && bounds.y === next.y && bounds.width === next.width && bounds.height === next.height) {
        return current;
      }
      return { sessionId, anchors: new Map(previous).set(id, next) };
    });
  };
  return { anchors, measure };
}

function platformPoint(bounds: LayoutRectangle | undefined, level: number, step: number) {
  if (!bounds || bounds.width <= 0) return undefined;
  const x = level === 0 ? 0.24 : (step % 2 ? 0.74 : 0.26);
  return { x: bounds.x + bounds.width * x, y: level === 0 ? bounds.y : bounds.y + bounds.height };
}

/** The sprite starts at the gym summary and uses the actual card edges as landings. */
export function SessionPlatform({ cards, character, anchors }: {
  cards: readonly SessionViewExerciseCard[];
  character: SpriteCharacter;
  anchors: Anchors;
}) {
  const lifts = useDefinitionLifts();
  const reduced = useReducedMotion();
  const focused = useSpriteActive();
  const covered = useTechniqueVideo()?.coversOverlays;
  const ids = useMemo(() => cards.map(card => card.id), [cards]);
  const [stored, setMotion] = useState(() => startPlatformMotion(ids));
  const motion = reconcilePlatformMotion(stored, ids);
  if (motion !== stored) setMotion(motion);

  const from = platformPoint(anchors.get(ids[motion.from - 1] ?? null), motion.from, motion.step);
  const to = platformPoint(anchors.get(ids[motion.to - 1] ?? null), motion.to, motion.step + 1);
  const performing = !reduced && motion.phase === 'reps';
  const jump = !reduced && motion.phase === 'jump' && from && to ? { from, to, variant: motion.variant } : null;
  const canJump = jump !== null;
  const active = focused && !covered;
  const cartwheel = motion.from > 0 && motion.from !== motion.to ? jump : null;
  const lastFrame = cartwheel ? CARTWHEEL_FRAME_COUNT - 1 : FLOOR_JUMP_LAST_FRAME;
  const frame = useSpriteFrame(lastFrame + 1, null, lastFrame, String(motion.step), !active || !canJump);
  const next = useCallback(() => {
    const moved = advancePlatformMotion(stored);
    setMotion(current => current === stored ? moved : current);
  }, [stored]);
  useEffect(() => {
    if (!active || !canJump || frame !== lastFrame) return;
    const landed = setTimeout(next, 1000 / SPRITE_FPS);
    return () => clearTimeout(landed);
  }, [active, canJump, frame, lastFrame, next]);

  const still = performing || reduced ? to ?? from : from;
  const aerial = cartwheel ? platformCartwheelFrame(cartwheel, frame) : null;
  const figure = jump && !cartwheel ? floorJumpFrame(jump, frame) : still && { at: still, pose: REST_STAND };
  const artwork = { character, size: FLOOR_SPRITE_SIZE, testID: 'session-platform-character' };

  function renderReps() {
    const card = cards[motion.to - 1];
    const animation = card && lifts.get(card.exerciseDefinitionId);
    const playback = { ...artwork, onEnd: next, paused: !active };
    if (animation === KETTLEBELL_SWING_ANIMATION) return <KettlebellSwingSprite {...playback} />;
    if (isExerciseSpriteAnimation(animation)) return <ExerciseRepSprite {...playback} animation={animation} repeat={2} />;
    return <SpriteView {...playback} clip={animation ? cardClipId(animation, 'rep') : 'round'} repeat={2} />;
  }

  return (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" pointerEvents="none"
      style={StyleSheet.absoluteFill} testID="session-platform">
      {aerial ? <CartwheelFigure {...aerial} character={character} /> : figure ? (
        <View style={[styles.character, { left: figure.at.x - FLOOR_SPRITE_SIZE / 2, top: figure.at.y - 30 }]}
          testID="session-platform-position">
          {performing ? renderReps() : (
            <SpriteArtwork {...artwork} frame={drawPose(figure.pose, { tick: frame }, { ...character, floor: false })} />
          )}
        </View>
      ) : null}
    </View>
  );
}

function CartwheelFigure({ at, frame, character, mirrored }: ReturnType<typeof platformCartwheelFrame> & {
  character: SpriteCharacter;
}) {
  return (
    <View style={[styles.character, {
      left: at.x - CARTWHEEL_SIZE / 2,
      top: at.y - CARTWHEEL_SIZE / 2,
      transform: [{ scaleX: mirrored ? -1 : 1 }],
    }]} testID="session-platform-position">
      <ImportedSpriteArtwork character={character} frame={frame} size={CARTWHEEL_SIZE} testID="session-platform-character" viewBox={CARTWHEEL_VIEW_BOX} />
    </View>
  );
}

const styles = StyleSheet.create({
  character: { position: 'absolute' },
});
