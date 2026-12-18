import { uiEdge } from '@/components/ui/edge';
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
  axis: { height: uiGeometry.tapTarget, marginTop: -uiSpace.xl },
  tick: { position: 'absolute', alignItems: 'center', gap: uiSpace.xs, top: uiSpace.xs },
  tickStem: { width: uiBorder.width, height: uiSpace.sm, backgroundColor: roles.inkFaint },
  tickSelectedText: { color: roles.ink, fontWeight: '700' },
  compare: { ...uiEdge(roles, mode, { shape: 'card' }), position: 'absolute', backgroundColor: roles.raised,
    paddingHorizontal: uiSpace.sm, paddingVertical: uiSpace.xs, gap: uiSpace.xs },
  compareRow: { flexDirection: 'row', gap: uiSpace.xs, alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap' },
  compareName: { flexDirection: 'row', gap: uiSpace.xs, alignItems: 'center' },
  compareDelta: { paddingTop: uiSpace.xs, borderTopColor: roles.ruleSoft, borderTopWidth: uiBorder.width },
  browser: { gap: uiSpace.xs },
  toggle: { minHeight: uiGeometry.tapTarget, alignItems: 'center', justifyContent: 'center' },
  stepper: { minHeight: uiGeometry.tapTarget, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: uiSpace.sm },
  readout: { flex: 1, minHeight: uiGeometry.tapTarget, justifyContent: 'center', alignItems: 'center', gap: uiSpace.xs },
  center: { textAlign: 'center' },
  setDetail: { gap: uiSpace.sm, marginTop: uiSpace.sm, paddingTop: uiSpace.md, borderTopWidth: uiBorder.width, borderTopColor: roles.ruleSoft },
  heading: { alignItems: 'center', marginVertical: -uiSpace.sm },
  summary: { gap: uiSpace.xs, paddingBottom: uiSpace.md, borderBottomWidth: uiBorder.width, borderBottomColor: roles.ruleSoft },
  periodValue: { flexShrink: 1, textAlign: 'right', marginLeft: 'auto' },
}));
