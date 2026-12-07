import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, StyleSheet, View, type LayoutChangeEvent, type NativeScrollEvent, type NativeSyntheticEvent } from 'react-native';
import { useReducedMotion } from 'react-native-reanimated';

import { SpriteArtwork, useSpriteFrame } from '@/components/sprites/sprite-view';
import { useSpriteSettings } from '@/components/sprites/use-sprite-settings';
import { useTechniqueVideo } from '@/components/technique-video/playback-context';
import { useUiRoles } from '@/components/ui/theme-context';
import { useExerciseCatalog } from '@/src/exercise-catalog/cache';
import type { SessionViewExerciseCard } from '@/src/session-recorder/session-view-model';
import type { SpriteCharacter } from '@/src/sprites/character';
import { FLOOR_JUMP_LAST_FRAME, FLOOR_SPRITE_SIZE, floorEquipment, floorJumpFrame, pickFloorJumpVariant, placeFloorJump, type FloorJump } from '@/src/sprites/floor-jump';
import { drawFloorEquipment, drawPose } from '@/src/sprites/raster';

import { takeSessionFloorJump } from './session-floor-jump-request';

export const SUMMARY_FLOOR = 'summary';
// The presenting route can regain JS focus before the native page sheet clears it.
const SHEET_RETURN_MS = 320;
const SHOW_MS = 2850;

type Cue = { from: SessionViewExerciseCard | undefined; to: SessionViewExerciseCard };
type Playing = { cue: Cue; jump: FloorJump };

export function useSessionFloorJump({ sessionId, available, cards }: {
  sessionId: string | null;
  available: boolean;
  cards: readonly SessionViewExerciseCard[] | undefined;
}) {
  const mini = useSpriteSettings();
  const covered = useTechniqueVideo()?.coversOverlays;
  const [focused, setFocused] = useState(false);
  const [playing, setPlaying] = useState<Playing | null>(null);
  const scheduled = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const viewport = useRef({ width: 0, height: 0 });
  const floors = useRef(new Map<string, number>());
  const scrollY = useRef(0);
  const previous = useRef<number | null>(null);
  const enabled = available && mini.inMini && !covered;
  const stop = useCallback(() => {
    clearTimeout(scheduled.current);
    setPlaying(null);
  }, []);

  useFocusEffect(useCallback(() => {
    setFocused(true);
    return () => { setFocused(false); stop(); };
  }, [stop]));

  useEffect(() => {
    const subscription = AppState.addEventListener('change', state => { if (state !== 'active') stop(); });
    return () => { subscription.remove(); stop(); };
  }, [enabled, stop, mini.accountRevision, sessionId]);

  useEffect(() => {
    if (!focused || !sessionId || !cards) return;
    const id = takeSessionFloorJump(sessionId, mini.accountRevision, cards.map(card => card.id));
    const index = id ? cards.findIndex(card => card.id === id) : -1;
    if (!enabled || index < 0) return;
    const cue = { from: cards[index - 1], to: cards[index] };
    clearTimeout(scheduled.current);
    scheduled.current = setTimeout(() => {
      if (AppState.currentState !== 'active') return;
      const y = (id: string) => (floors.current.get(id) ?? Number.NaN) - scrollY.current;
      const variant = pickFloorJumpVariant(previous.current);
      const jump = placeFloorJump(viewport.current, y(cue.from?.id ?? SUMMARY_FLOOR), y(cue.to.id), variant);
      if (!jump) return;
      previous.current = variant;
      setPlaying({ cue, jump });
    }, SHEET_RETURN_MS);
  }, [cards, enabled, focused, mini.accountRevision, sessionId]);

  return {
    anchor: (id: string) => (event: LayoutChangeEvent) => {
      const { y, height } = event.nativeEvent.layout;
      floors.current.set(id, id === SUMMARY_FLOOR ? y + height : y);
    },
    onLayout: (event: LayoutChangeEvent) => {
      const { width, height } = event.nativeEvent.layout;
      viewport.current = { width, height };
      setPlaying(null);
    },
    onScroll: (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      const { y } = event.nativeEvent.contentOffset;
      if (playing && y !== scrollY.current) setPlaying(null);
      scrollY.current = y;
    },
    overlay: focused && enabled && playing
      ? <SessionFloorJump character={mini.character} key={playing.cue.to.id} playing={playing} onEnd={stop} />
      : null,
  };
}

function SessionFloorJump({ playing, character, onEnd }: {
  playing: Playing;
  character: SpriteCharacter;
  onEnd: () => void;
}) {
  const { cue, jump } = playing;
  const reduced = useReducedMotion();
  const frame = useSpriteFrame(FLOOR_JUMP_LAST_FRAME + 1, false, FLOOR_JUMP_LAST_FRAME, cue.to.id);
  const { at, pose } = floorJumpFrame(jump, frame);
  const { exercises } = useExerciseCatalog();
  const ink = useUiRoles().accent;
  useEffect(() => {
    const timer = setTimeout(onEnd, SHOW_MS);
    return () => clearTimeout(timer);
  }, [onEnd]);

  const equipment = (card: SessionViewExerciseCard | undefined) => {
    const assignment = exercises.find(item => item.id === card?.exerciseDefinitionId)?.spriteAnimation;
    return drawFloorEquipment(floorEquipment(card?.name ?? '', assignment));
  };
  const paintFloor = (point: FloorJump['from'], card: SessionViewExerciseCard | undefined, landing: boolean) => (
    <>
      <View style={[styles.ledge, { backgroundColor: ink, top: point.y, left: point.x - 22, opacity: jump.fallback ? 0.23 : 0.38 }]} />
      <View style={[styles.prop, { top: point.y - 31, left: point.x + (landing ? -41 : 18) }]}>
        <SpriteArtwork frame={equipment(card)} character={character} size={FLOOR_SPRITE_SIZE} />
      </View>
    </>
  );
  const figure = drawPose(pose, { tick: frame }, { ...character, floor: false });
  return (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" pointerEvents="none"
      style={styles.overlay} testID="session-floor-jump">
      {reduced ? null : paintFloor(jump.from, cue.from, false)}
      {paintFloor(jump.to, cue.to, true)}
      <View style={[styles.figure, { left: at.x - 16, top: at.y - 32 }]}>
        <SpriteArtwork frame={figure} character={character} size={FLOOR_SPRITE_SIZE} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  overlay: { ...StyleSheet.absoluteFill, zIndex: 1, overflow: 'hidden' },
  ledge: { position: 'absolute', width: 44, height: 2 },
  prop: { position: 'absolute', opacity: 0.36 },
  figure: { position: 'absolute' },
});
