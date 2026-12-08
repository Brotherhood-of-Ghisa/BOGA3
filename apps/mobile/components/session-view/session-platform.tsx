import { useCallback, useEffect, useMemo, useState } from 'react';
import { View } from 'react-native';
import { useReducedMotion } from 'react-native-reanimated';

import { BackSquatSprite } from '@/components/sprites/back-squat-sprite';
import { useDefinitionLifts } from '@/components/sprites/card-sprite';
import { SpriteArtwork, SpriteView, useSpriteFrame } from '@/components/sprites/sprite-view';
import { useSpriteActive } from '@/components/sprites/use-sprite-active';
import { useTechniqueVideo } from '@/components/technique-video/playback-context';
import { Card } from '@/components/ui/card';
import { Screen } from '@/components/ui/screen';
import { makeStyles } from '@/components/ui/theme-context';
import { uiSpace } from '@/components/ui/tokens';
import type { SessionViewExerciseCard } from '@/src/session-recorder/session-view-model';
import { BACK_SQUAT_ANIMATION } from '@/src/sprites/animations';
import type { SpriteCharacter } from '@/src/sprites/character';
import { cardClipId, SPRITE_FPS } from '@/src/sprites/clips';
import { FLOOR_JUMP_LAST_FRAME, FLOOR_SPRITE_SIZE, floorEquipment, floorJumpFrame } from '@/src/sprites/floor-jump';
import { advancePlatformMotion, reconcilePlatformMotion, startPlatformMotion, type PlatformMotion } from '@/src/sprites/platform-motion';
import { drawFloorEquipment, drawPose } from '@/src/sprites/raster';
import { lerp, REST_STAND } from '@/src/sprites/rig';

const HEIGHT = 112;
const RISE = 28;
const BASELINE = HEIGHT - 12;
const REPS = 2;

function floorX(level: number, width: number) {
  if (level === 0) return width * 0.5;
  return width * (level % 2 ? 0.72 : 0.28);
}

function scenePosition(motion: PlatformMotion, frame: number, width: number, reduced: boolean) {
  const { from, to, ids, variant, phase, step } = motion;
  const empty = ids.length === 0;
  const groundX = (side: number) => width * (side % 2 ? 0.68 : 0.32);
  const toPoint = { x: empty ? groundX(step + 1) : floorX(to, width), y: -to * RISE };
  const progress = frame / FLOOR_JUMP_LAST_FRAME;
  const level = reduced ? ids.length : phase === 'reps' ? to : lerp(from, to, progress);
  const camera = Math.max(0, level * RISE - RISE);
  if (reduced) return { camera, pose: REST_STAND, at: { x: floorX(level, width), y: -level * RISE } };
  const fromPoint = { x: from === 0 && to === 0 ? groundX(step) : floorX(from, width), y: -from * RISE };
  const figure = phase === 'reps' ? { at: toPoint, pose: REST_STAND }
    : floorJumpFrame({ from: fromPoint, to: toPoint, variant }, frame);
  return { camera, ...figure };
}

/** Decorative scene within the scroll header. Card identity drives ledges and arrivals. */
export function SessionPlatform({ cards, character }: {
  cards: readonly SessionViewExerciseCard[];
  character: SpriteCharacter;
}) {
  const styles = useStyles();
  const lifts = useDefinitionLifts();
  const reduced = useReducedMotion();
  const focused = useSpriteActive();
  const covered = useTechniqueVideo()?.coversOverlays;
  const [width, setWidth] = useState(0);
  const ledges = useMemo(() => cards.map(card => {
    const animation = lifts.get(card.exerciseDefinitionId);
    return { id: card.id, animation, artwork: drawFloorEquipment(floorEquipment(card.name, animation)) };
  }), [cards, lifts]);
  const ids = useMemo(() => ledges.map(ledge => ledge.id), [ledges]);
  const [stored, setMotion] = useState(() => startPlatformMotion(ids));
  const motion = reconcilePlatformMotion(stored, ids);
  if (motion !== stored) setMotion(motion);

  const active = focused && !covered && !reduced && width > 0;
  const jumping = motion.phase === 'jump';
  const frame = useSpriteFrame(FLOOR_JUMP_LAST_FRAME + 1, null, FLOOR_JUMP_LAST_FRAME, String(motion.step), !active || !jumping);
  const next = useCallback(() => {
    const moved = advancePlatformMotion(motion);
    setMotion(current => current === motion ? moved : current);
  }, [motion]);
  useEffect(() => {
    if (!active || !jumping || frame !== FLOOR_JUMP_LAST_FRAME) return;
    const landed = setTimeout(next, 1000 / SPRITE_FPS);
    return () => clearTimeout(landed);
  }, [active, frame, jumping, next]);

  const { at, pose, camera } = scenePosition(motion, frame, width, reduced);
  const animation = ledges[motion.to - 1]?.animation;
  const ledgeWidth = Math.min(width * 0.42, 148);
  const artwork = { character, size: FLOOR_SPRITE_SIZE, testID: 'session-platform-character' };
  const repClip = animation ? cardClipId(animation, 'rep') : 'round';
  const performing = !reduced && !jumping;
  const first = Math.max(0, Math.ceil((BASELINE + camera - HEIGHT) / RISE));
  const last = Math.floor((BASELINE + camera + 24) / RISE);

  return (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" pointerEvents="none">
      <Screen style={styles.sticky}>
        <Card>
          <View
            onLayout={event => setWidth(event.nativeEvent.layout.width)}
            pointerEvents="none"
            style={styles.scene}
            testID="session-platform">
            {width > 0 ? (
              <>
                {first === 0 ? (
                  <View style={[styles.ground, { top: BASELINE + camera }]} testID="session-platform-ground">
                    <View style={styles.groundTop} />
                  </View>
                ) : null}
                {ledges.slice(Math.max(0, first - 1), last).map((ledge, offset) => {
                  const level = Math.max(1, first) + offset;
                  return (
                    <View key={ledge.id} style={[styles.ledge, {
                      left: floorX(level, width) - ledgeWidth / 2,
                      top: BASELINE - level * RISE + camera,
                      width: ledgeWidth,
                    }]} testID={`session-platform-ledge-${ledge.id}`}>
                      <View style={styles.ledgeTop} />
                      <View style={styles.equipment}>
                        <SpriteArtwork character={character} frame={ledge.artwork} size={24} />
                      </View>
                    </View>
                  );
                })}
                <View style={[styles.character, { left: at.x - FLOOR_SPRITE_SIZE / 2, top: BASELINE + at.y + camera - 30 }]}>
                  {performing && animation === BACK_SQUAT_ANIMATION ? (
                    <BackSquatSprite {...artwork} onEnd={next} paused={!active} repeat={REPS} />
                  ) : performing ? (
                    <SpriteView {...artwork} clip={repClip} onEnd={next} paused={!active} repeat={REPS} />
                  ) : (
                    <SpriteArtwork {...artwork} frame={drawPose(pose, { tick: frame }, { ...character, floor: false })} />
                  )}
                </View>
              </>
            ) : null}
          </View>
        </Card>
      </Screen>
    </View>
  );
}

const useStyles = makeStyles(roles => ({
  sticky: { flex: 0, paddingBottom: uiSpace.xs },
  scene: { height: HEIGHT, overflow: 'hidden', backgroundColor: roles.inset },
  ground: { position: 'absolute', left: 0, right: 0, height: 16, backgroundColor: roles.rule },
  groundTop: { height: 3, backgroundColor: roles.inkFaint },
  ledge: { position: 'absolute', height: 7, backgroundColor: roles.rule },
  ledgeTop: { height: 3, backgroundColor: roles.accent },
  equipment: { position: 'absolute', top: -24, right: uiSpace.xs, opacity: 0.54 },
  character: { position: 'absolute' },
}));
