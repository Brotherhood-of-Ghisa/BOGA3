import type { KeyDownEvent } from 'react-native';
import type { RmCurveModel, RmCurveObservation } from '@/src/rm-curve/model';

export type BrowseOrder = 'point' | 'date';
export type BrowseControls = {
  order: BrowseOrder;
  onOrder: (order: BrowseOrder) => void;
  point?: RmCurveObservation;
  onSelect: (id: string) => void;
};

type Group = { reps: number; load: number; ids: string[] };

/** Raw coordinates are shared by hit testing and browsing. Keep the model’s
 * newest-first order within each point, even when the axes or fit change. */
export function indexCurve(model: RmCurveModel) {
  const groups = new Map<string, Group>();
  const byId = new Map<string, string[]>();
  for (const p of model.observations) {
    const key = `${p.equivalentReps}/${p.loadKg}`;
    let group = groups.get(key);
    if (!group) {
      group = { reps: p.equivalentReps, load: p.loadKg, ids: [] };
      groups.set(key, group);
    }
    group.ids.push(p.setId);
    byId.set(p.setId, group.ids);
  }
  const points = Array.from(groups.values()).sort((a, b) => a.reps - b.reps || b.load - a.load).map(g => g.ids[0]);
  const pointOrder = points.flatMap(id => byId.get(id)!);
  const dates = model.observations.map(p => p.setId).reverse();
  const fitted = new Set(model.inferenceSessions.map(s => s.selectedSet?.setId));
  return { byId, points, pointOrder, dates, fitted };
}

export type CurveIndex = ReturnType<typeof indexCurve>;

/** An untouched plot opens at the first item going forward or the last going back.
 * After that, only repeated taps on a mark wrap. */
export function browseCurve(index: CurveIndex, { order, point, onSelect }: BrowseControls) {
  const here = point ? index.byId.get(point.setId)! : [];
  const local = point ? here.indexOf(point.setId) : -1;
  const ids = order === 'date' ? index.dates : index.pointOrder;
  const count = order === 'date' ? ids.length : index.points.length;
  const cursor = point ? ids.indexOf(point.setId) : -1;
  const position = order === 'point' && point ? index.points.indexOf(here[0]) : cursor;
  const previous = ids[cursor === -1 ? ids.length - 1 : cursor - 1];
  const next = ids[cursor + 1];
  const move = (direction: -1 | 1) => {
    const id = direction === -1 ? previous : next;
    if (id !== undefined) onSelect(id);
  };
  const moveHere = (direction: -1 | 1) => {
    const id = here[local + direction];
    if (id !== undefined) onSelect(id);
  };
  return { count, position, previous, next, move, here, local, moveHere };
}

export type CurveNavigation = ReturnType<typeof browseCurve>;

/** The chart handles arrows only while focus is inside its browsing controls. */
export function handleBrowseKey(event: KeyDownEvent, nav: CurveNavigation) {
  const { key, altKey, ctrlKey, metaKey } = event.nativeEvent;
  if (altKey || ctrlKey || metaKey) return;
  switch (key) {
    case 'ArrowLeft': nav.move(-1); break;
    case 'ArrowRight': nav.move(1); break;
    case 'ArrowUp': nav.moveHere(-1); break;
    case 'ArrowDown': nav.moveHere(1); break;
    default: return;
  }
  event.preventDefault();
}
