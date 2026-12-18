import { uiCorner, uiEdge } from '@/components/ui/edge';
import { makeStyles } from '@/components/ui/theme-context';
import { uiBorder, uiGeometry, uiSpace } from '@/components/ui/tokens';

export const useCurveStyles = makeStyles((roles, mode) => ({
  card: { padding: uiSpace.md, gap: uiSpace.sm },
  filters: { flexDirection: 'row', flexWrap: 'wrap', gap: uiSpace.sm },
  filter: { flexGrow: 1, flexBasis: '45%', minWidth: 0 },
  full: { width: '100%' },
  // A line in a row beside others (the legend, the date range): it wraps
  // rather than pushing them out.
  shrink: { flexShrink: 1 },
  legend: { flexDirection: 'row', alignItems: 'center', gap: uiSpace.sm, flexWrap: 'wrap' },
  dates: { flexDirection: 'row', justifyContent: 'space-between', gap: uiSpace.sm, flexWrap: 'wrap' },
  metrics: { flexDirection: 'row', flexWrap: 'wrap', gap: uiSpace.md },
  metric: { flexBasis: '45%', flexGrow: 1, gap: uiSpace.xs, minWidth: 0 },
  browseArea: { gap: uiSpace.sm },
  axis: { height: uiGeometry.tapTarget, marginTop: -uiSpace.md },
  tick: { position: 'absolute', height: uiGeometry.tapTarget, justifyContent: 'center', alignItems: 'center' },
  tickFace: { ...uiCorner('control'), height: uiGeometry.compactControlHeight, backgroundColor: roles.well,
    alignItems: 'center', justifyContent: 'center' },
  tickActive: { backgroundColor: roles.ink },
  tickSelectedText: { color: roles.onInk },
  tickStem: { position: 'absolute', top: 0, height: uiSpace.sm, width: 1.5, backgroundColor: roles.inkMuted },
  compare: { ...uiEdge(roles, mode, { shape: 'card' }), position: 'absolute', backgroundColor: roles.raised,
    paddingHorizontal: uiSpace.sm, paddingVertical: uiSpace.xs, gap: uiSpace.xs },
  compareRow: { flexDirection: 'row', gap: uiSpace.xs, alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap' },
  compareName: { flexDirection: 'row', gap: uiSpace.xs, alignItems: 'center' },
  compareDelta: { paddingTop: uiSpace.xs, borderTopColor: roles.ruleSoft, borderTopWidth: uiBorder.width },
  browser: { gap: uiSpace.xs, paddingBottom: uiSpace.sm, borderBottomWidth: uiBorder.width, borderBottomColor: roles.ruleSoft },
  toggle: { minHeight: uiGeometry.tapTarget, alignItems: 'center', justifyContent: 'center' },
  stepper: { minHeight: uiGeometry.tapTarget, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: uiSpace.sm },
  readout: { flex: 1, minHeight: uiGeometry.tapTarget, justifyContent: 'center', alignItems: 'center', gap: uiSpace.xs },
  center: { textAlign: 'center' },
  localArrows: { flexDirection: 'row' },
}));
