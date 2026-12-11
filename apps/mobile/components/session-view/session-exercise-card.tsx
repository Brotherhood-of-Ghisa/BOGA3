import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { ExerciseSetsCard } from '@/components/session-detail';
import { Icon } from '@/components/ui/icon';
import { InjuryBadge } from '@/components/injuries/injury-badge';
import { Tag } from '@/components/ui/tag';
import { uiSpace } from '@/components/ui/tokens';
import type { SessionViewExerciseCard } from '@/src/session-recorder/session-view-model';

type SessionExerciseCardProps = {
  card: SessionViewExerciseCard;
  // A challenge exercise of a meet this session is joined to ([[meets.linking]]).
  challenge?: boolean;
  onPress?: () => void;
  // The card's sprite (`CardSprite`), right after the name.
  sprite?: ReactNode;
  platform?: boolean;
};

// An exercise in the session view: a read-only card that links to the exercise
// page, showing its sets, an `n/m` done count and a `record` band with a line
// per record it holds; an exercise that plays an animation adds its sprite.
export function SessionExerciseCard({ card, challenge = false, onPress, sprite = null, platform = false }: SessionExerciseCardProps) {
  const label = [
    card.name,
    card.excludeFromGroups ? 'Incognito' : challenge ? 'Challenge' : null,
    card.injuryWarning ? `Injury warning ${card.injuryWarning}` : null,
    `${card.doneCount} of ${card.totalCount} sets done`,
    ...card.record.map((line) => line.spoken),
  ]
    .filter(Boolean)
    .join(', ');

  const accessory = (
    <View style={styles.accessory}>
      {card.excludeFromGroups ? <Tag label="Incognito" /> : challenge ? <Tag label="Challenge" testID={`session-view-exercise-${card.id}-challenge`} /> : null}
      {card.injuryWarning ? (
        <InjuryBadge
          severity={card.injuryWarning}
          testID={`session-view-exercise-${card.id}-injury-badge`}
        />
      ) : null}
      {onPress ? <Icon colorRole="inkFaint" name="chevron-right" size="sm" /> : null}
    </View>
  );

  return (
    <ExerciseSetsCard
      accessibilityLabel={label}
      accessory={accessory}
      afterName={sprite}
      bottomPadding={platform ? uiSpace.xl : undefined}
      count={`${card.doneCount}/${card.totalCount}`}
      countMuted={card.doneCount === 0}
      name={card.name}
      onPress={onPress}
      record={card.record}
      rows={card.rows}
      testID={`session-view-exercise-${card.id}`}
    />
  );
}

const styles = StyleSheet.create({
  accessory: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: uiSpace.xs,
  },
});
