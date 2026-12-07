import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Pressable, StyleSheet, View, type LayoutChangeEvent, type NativeScrollEvent, type NativeSyntheticEvent } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, type SharedValue } from 'react-native-reanimated';

import { SpriteArtwork, useSpriteFrame } from '@/components/sprites/sprite-view';
import { useSpriteSettings } from '@/components/sprites/use-sprite-settings';
import { WorkoutMiniIdle } from '@/components/sprites/workout-mini-idle';
import { useTechniqueVideo } from '@/components/technique-video/playback-context';
import { useUiRoles } from '@/components/ui/theme-context';
import { uiGeometry } from '@/components/ui/tokens';
import { useExerciseCatalog } from '@/src/exercise-catalog/cache';
import type { SessionViewExerciseCard } from '@/src/session-recorder/session-view-model';
import type { SpriteCharacter } from '@/src/sprites/character';
import { FLOOR_JUMP_LAST_FRAME, FLOOR_SPRITE_SIZE, floorEquipment, floorJumpFrame, pickFloorJumpVariant, placeFloorJump, placeFloorLanding, type FloorJump } from '@/src/sprites/floor-jump';
import { drawFloorEquipment, drawPose } from '@/src/sprites/raster';
import { subscribeToLocalDataReset } from '@/src/sync/account-wipe';

import {
  clearSessionFloorMini, dismissSessionFloorMini, landSessionFloorMini, useSessionFloorMini,
} from './session-floor-jump-request';

export const SUMMARY_FLOOR = 'summary';
// The presenting route can regain JS focus before the native page sheet clears it.
const SHEET_RETURN_MS = 320;

type Playing = { from: SessionViewExerciseCard | undefined; cardId: string; jump: FloorJump };
type Layout = { width: number; height: number; floors: Readonly<Record<string, number>> };
const EMPTY_LAYOUT: Layout = { width: 0, height: 0, floors: {} };

function useFloorLayout(onMove: () => void) {
  const measured = useRef(EMPTY_LAYOUT);
  const geometry = useSharedValue(EMPTY_LAYOUT);
  const offset = useRef(0);
  const scrollY = useSharedValue(0);

  const update = (next: Layout) => {
    measured.current = next;
    geometry.set(next);
  };

  return {
    measured, offset, geometry, scrollY,
    anchor: (id: string) => (event: LayoutChangeEvent) => {
      const { y, height } = event.nativeEvent.layout;
      const floor = id === SUMMARY_FLOOR ? y + height : y;
      if (measured.current.floors[id] === floor) return;
      update({ ...measured.current, floors: { ...measured.current.floors, [id]: floor } });
    },
    onLayout: (event: LayoutChangeEvent) => {
      const { width, height } = event.nativeEvent.layout;
      update({ ...measured.current, width, height });
      onMove();
    },
    onScroll: (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      const { y } = event.nativeEvent.contentOffset;
      if (y === offset.current) return;
      offset.current = y;
      scrollY.set(y);
      onMove();
    },
  };
}

export function useSessionFloorJump({ sessionId, available, ended, cards }: {
  sessionId: string | null;
  available: boolean;
  ended: boolean;
  cards: readonly SessionViewExerciseCard[] | undefined;
}) {
  const mini = useSpriteSettings();
  const accountRevision = mini.accountRevision;
  const covered = useTechniqueVideo()?.coversOverlays;
  const { pending, parked: saved } = useSessionFloorMini();
  const parked = saved?.sessionId === sessionId && saved.accountRevision === accountRevision ? saved : null;
  const [focused, setFocused] = useState(false);
  const [foreground, setForeground] = useState(() => AppState.currentState === 'active');
  const [playing, setPlaying] = useState<Playing | null>(null);
  const visible = available && mini.inMini && !covered && focused && foreground;
  const request = visible && pending?.sessionId === sessionId && pending.accountRevision === accountRevision ? pending : null;
  const destination = request ? (cards?.findIndex(card => card.id === request.cardId) ?? -1) : -1;
  const settle = useCallback(() => setPlaying(null), []);
  const { measured, offset, geometry, scrollY, anchor, onLayout, onScroll } = useFloorLayout(useCallback(() => {
    if (playing) settle();
  }, [playing, settle]));

  useFocusEffect(useCallback(() => {
    setFocused(true);
    return () => { setFocused(false); settle(); };
  }, [settle]));
  useEffect(() => settle, [visible, sessionId, accountRevision, settle]);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', state => setForeground(state === 'active'));
    return () => subscription.remove();
  }, []);

  useEffect(() => {
    if (ended) clearSessionFloorMini(sessionId, accountRevision);
    return subscribeToLocalDataReset(() => clearSessionFloorMini(sessionId, accountRevision));
  }, [ended, sessionId, accountRevision]);

  useEffect(() => {
    if (!request || !cards || destination === -1) return;

    const from = cards.find(card => card.id === parked?.cardId) ?? cards[destination - 1];
    const previous = parked?.variant;
    const timer = setTimeout(() => {
      if (AppState.currentState !== 'active') return;
      const y = (id: string) => (measured.current.floors[id] ?? Number.NaN) - offset.current;
      const variant = pickFloorJumpVariant(previous ?? null);
      const jump = placeFloorJump(measured.current, y(from?.id ?? SUMMARY_FLOOR), y(request.cardId), variant, previous);
      if (landSessionFloorMini(request, variant)) setPlaying(jump ? { from, cardId: request.cardId, jump } : null);
    }, SHEET_RETURN_MS);
    return () => clearTimeout(timer);
  }, [cards, request, destination, parked?.cardId, parked?.variant, measured, offset]);

  const floorCard = cards?.find(card => card.id === parked?.cardId) ?? cards?.at(-1);
  return {
    anchor, onLayout, onScroll,
    overlay: visible && cards && parked?.visible && destination === -1
      ? <SessionFloorJump character={mini.character} key={parked.cardId}
          playing={playing?.cardId === parked.cardId ? playing : null}
          floor={{ card: floorCard, variant: parked.variant }} geometry={geometry} scrollY={scrollY}
          onDismiss={() => { settle(); dismissSessionFloorMini(parked); }} />
      : null,
  };
}

function overlayPosition(at: FloorJump['to'] | undefined, dx = 0, dy = 0) {
  'worklet';
  return {
    display: at ? 'flex' as const : 'none' as const,
    transform: [{ translateX: (at?.x ?? 0) + dx }, { translateY: (at?.y ?? 0) + dy }],
  };
}

function SessionFloorJump({ playing, character, floor, geometry, scrollY, onDismiss }: {
  playing: Playing | null;
  character: SpriteCharacter;
  floor: { card: SessionViewExerciseCard | undefined; variant: number };
  geometry: SharedValue<Layout>;
  scrollY: SharedValue<number>;
  onDismiss: () => void;
}) {
  const frame = useSpriteFrame(FLOOR_JUMP_LAST_FRAME + 1, null, FLOOR_JUMP_LAST_FRAME, playing?.cardId ?? '', !playing);
  const flight = playing && frame < FLOOR_JUMP_LAST_FRAME ? playing : null;
  const moving = flight ? floorJumpFrame(flight.jump, frame) : null;
  const flightAt = moving?.at;
  const floorId = floor.card?.id ?? SUMMARY_FLOOR;
  const variant = floor.variant;
  const landingPosition = useAnimatedStyle(() => {
    const view = geometry.get();
    const y = (view.floors[floorId] ?? Number.NaN) - scrollY.get();
    return overlayPosition(placeFloorLanding(view, y, variant)?.at);
  });
  const figurePosition = useAnimatedStyle(() => {
    const view = geometry.get();
    const y = (view.floors[floorId] ?? Number.NaN) - scrollY.get();
    const at = flightAt ?? placeFloorLanding(view, y, variant)?.at;
    return overlayPosition(at, -uiGeometry.tapTarget / 2, -uiGeometry.tapTarget);
  });

  const { exercises } = useExerciseCatalog();
  const ink = useUiRoles().accent;

  const paintFloor = (card: SessionViewExerciseCard | undefined, landing: boolean) => {
    const assignment = exercises.find(item => item.id === card?.exerciseDefinitionId)?.spriteAnimation;
    const equipment = drawFloorEquipment(floorEquipment(card?.name ?? '', assignment));
    return (
      <>
        <View style={[styles.ledge, { backgroundColor: ink, opacity: flight?.jump.fallback ? 0.23 : 0.38 }]} />
        <View style={[styles.prop, { left: landing ? -41 : 18 }]}>
          <SpriteArtwork frame={equipment} character={character} size={FLOOR_SPRITE_SIZE} />
        </View>
      </>
    );
  };
  return (
    <View pointerEvents="box-none" style={styles.overlay} testID="session-floor-jump">
      {flight ? (
        <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" pointerEvents="none"
          style={[styles.anchor, { left: flight.jump.from.x, top: flight.jump.from.y }]}>
          {paintFloor(flight.from, false)}
        </View>
      ) : null}
      <Animated.View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" pointerEvents="none"
        style={[styles.anchor, landingPosition]}>
        {paintFloor(floor.card, true)}
      </Animated.View>
      <Animated.View pointerEvents="box-none" style={[styles.anchor, figurePosition]}>
        <Pressable accessibilityRole="button" accessibilityLabel="Hide Workout Mini" onPress={onDismiss}
          style={styles.hit} testID="session-floor-mini">
          {moving ? (
            <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" pointerEvents="none">
              <SpriteArtwork frame={drawPose(moving.pose, { tick: frame }, { ...character, floor: false })} character={character} size={FLOOR_SPRITE_SIZE} />
            </View>
          ) : <WorkoutMiniIdle character={character} size={FLOOR_SPRITE_SIZE} />}
        </Pressable>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  overlay: { ...StyleSheet.absoluteFill, zIndex: 1, overflow: 'hidden' },
  anchor: { position: 'absolute', top: 0, left: 0 },
  ledge: { position: 'absolute', width: 44, height: 2, left: -22 },
  prop: { position: 'absolute', opacity: 0.36, top: -31 },
  hit: { width: uiGeometry.tapTarget, height: uiGeometry.tapTarget, alignItems: 'center', justifyContent: 'flex-end' },
});
