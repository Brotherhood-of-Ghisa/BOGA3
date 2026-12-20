import { useCallback, useEffect, useMemo, useState } from 'react';
import { StyleSheet, View, type LayoutChangeEvent, type LayoutRectangle } from 'react-native';
import { useReducedMotion } from 'react-native-reanimated';

import { UnifiedArtwork } from '@/components/sprites/unified-artwork';
import { useDefinitionLifts } from '@/components/sprites/card-sprite';
import { SpriteView, useSpriteFrame } from '@/components/sprites/sprite-view';
import { useSpriteActive } from '@/components/sprites/use-sprite-active';
import { useTechniqueVideo } from '@/components/technique-video/playback-context';
import type { SessionViewExerciseCard } from '@/src/session-recorder/session-view-model';
import { KETTLEBELL_SWING_ANIMATION } from '@/src/sprites/animations';
import { activeRig, atAngle, type SpriteCharacter } from '@/src/sprites/character';
import { cardClipId, SPRITE_FPS } from '@/src/sprites/clips';
import { FLOOR_JUMP_LAST_FRAME, FLOOR_SPRITE_SIZE, floorJumpFrame } from '@/src/sprites/floor-jump';
import { CARTWHEEL_FRAME_COUNT, CARTWHEEL_SIZE, platformCartwheelFrame } from '@/src/sprites/platform-cartwheel';
import { advancePlatformMotion, reconcilePlatformMotion, startPlatformMotion } from '@/src/sprites/platform-motion';
import { unifiedFrame } from '@/src/sprites/unified-art';
import { UNIFIED_FPS } from '@/src/sprites/unified-motion';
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
  const fps = cartwheel ? UNIFIED_FPS : SPRITE_FPS;
  const frame = useSpriteFrame(lastFrame + 1, null, lastFrame, String(motion.step), {
    paused: !active || !canJump, speed: fps / SPRITE_FPS, step: 0,
  });
  const next = useCallback(() => {
    const moved = advancePlatformMotion(stored);
    setMotion(current => current === stored ? moved : current);
  }, [stored]);
  useEffect(() => {
    if (!active || !canJump || frame !== lastFrame) return;
    const landed = setTimeout(next, 1000 / fps);
    return () => clearTimeout(landed);
  }, [active, canJump, frame, lastFrame, next, fps]);

  const still = performing || reduced ? to ?? from : from;
  const aerial = cartwheel ? platformCartwheelFrame(cartwheel, frame) : null;
  const figure = jump && !cartwheel ? floorJumpFrame(jump, frame) : still && { at: still, pose: REST_STAND };
  const artwork = { character, size: FLOOR_SPRITE_SIZE, testID: 'session-platform-character' };

  function renderReps() {
    const card = cards[motion.to - 1];
    const assignment = card && lifts.get(card.exerciseDefinitionId);
    const animation = assignment?.lift;
    const playback = { ...artwork, character: atAngle(character, assignment?.angle), onEnd: next, paused: !active };
    const repeat = animation === KETTLEBELL_SWING_ANIMATION ? 5 : 2;
    return <SpriteView {...playback} clip={animation ? cardClipId(animation, 'rep') : 'round'} repeat={repeat} />;
  }

  return (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" pointerEvents="none"
      style={StyleSheet.absoluteFill} testID="session-platform">
      {aerial ? <CartwheelFigure {...aerial} character={character} /> : figure ? (
        <View style={[styles.character, { left: figure.at.x - FLOOR_SPRITE_SIZE / 2, top: figure.at.y - 30 }]}
          testID="session-platform-position">
          {performing ? renderReps() : (
            <UnifiedArtwork {...artwork} frame={unifiedFrame(null, { pose: figure.pose, fx: { tick: frame } }, character, activeRig(character))} />
          )}
        </View>
      ) : null}
    </View>
  );
}

function CartwheelFigure({ at, pose, character, mirrored }: ReturnType<typeof platformCartwheelFrame> & {
  character: SpriteCharacter;
}) {
  return (
    <View style={[styles.character, {
      left: at.x - CARTWHEEL_SIZE / 2,
      top: at.y - 30,
      transform: [{ scaleX: mirrored ? -1 : 1 }],
    }]} testID="session-platform-position">
      <UnifiedArtwork character={character} frame={unifiedFrame(null, { pose, fx: { tick: 0, cartwheel: true } }, character, activeRig(character))}
        size={CARTWHEEL_SIZE} testID="session-platform-character" />
    </View>
  );
}

const styles = StyleSheet.create({
  character: { position: 'absolute' },
});
