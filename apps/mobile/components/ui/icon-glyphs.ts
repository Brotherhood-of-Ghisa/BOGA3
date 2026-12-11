// The icon set's geometry, drawn on a 24×24 grid with a 2-unit stroke.
//
// Every glyph not marked BoGa below is vendored path data from Lucide
// (lucide-static 1.47.0, https://lucide.dev), ISC; a few Lucide icons derive
// from Feather, MIT. Both notices are in `./LICENSE.lucide`, which must travel
// with this file. Vendored rather than depended on: the set is small, Metro
// does not tree-shake a barrel import of ~1,600 icons, and the state glyphs are
// bespoke anyway. Take a new icon from the same Lucide release so the stroke
// language stays one family; name it by its role here, not by its Lucide name.

// How a shape is painted. `stroke` is the Lucide default. `solid` fills and
// strokes in the icon colour. `knockout` strokes in the icon's knockout colour,
// for a mark drawn over a `solid` shape (the check inside `set-done`).
export type IconPaint = 'stroke' | 'solid' | 'knockout';

export type IconShape =
  | { kind: 'path'; d: string; paint?: IconPaint }
  | { kind: 'circle'; cx: number; cy: number; r: number; paint?: IconPaint }
  | { kind: 'ellipse'; cx: number; cy: number; rx: number; ry: number; paint?: IconPaint };

const path = (d: string, paint?: IconPaint): IconShape => ({ kind: 'path', d, paint });
const circle = (cx: number, cy: number, r: number, paint?: IconPaint): IconShape => ({
  kind: 'circle',
  cx,
  cy,
  r,
  paint,
});

// Lucide `circle-dashed`, shared by `set-planned`.
const DASHED_RING = [
  path('M10.1 2.182a10 10 0 0 1 3.8 0'),
  path('M13.9 21.818a10 10 0 0 1-3.8 0'),
  path('M17.609 3.721a10 10 0 0 1 2.69 2.7'),
  path('M2.182 13.9a10 10 0 0 1 0-3.8'),
  path('M20.279 17.609a10 10 0 0 1-2.7 2.69'),
  path('M21.818 10.1a10 10 0 0 1 0 3.8'),
  path('M3.721 6.391a10 10 0 0 1 2.7-2.69'),
  path('M6.391 20.279a10 10 0 0 1-2.69-2.7'),
];

export const ICON_GLYPHS = {
  // Lucide hat-glasses. Incognito exercise blocks.
  incognito: [
    path('M14 18a2 2 0 0 0-4 0'),
    path('m19 11-2.11-6.657a2 2 0 0 0-2.752-1.148l-1.276.61A2 2 0 0 1 12 4H8.5a2 2 0 0 0-1.925 1.456L5 11'),
    path('M2 11h20'), circle(17, 18, 3), circle(7, 18, 3),
  ],
  // Lucide `bot`: the active workout's AI-controlled logging state, and a note an agent wrote.
  'ai-logging': [path('M12 8V4H8'), path('M6 8h12a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2Z'), path('M2 14h2'), path('M20 14h2'), path('M15 13v2'), path('M9 13v2')],
  // Lucide `lock`: a retained schedule is read-only while Routine is on.
  lock: [path('M5 11h14a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2Z'), path('M7 11V7a5 5 0 0 1 10 0v4')],
  // Lucide `drill`: the Tools destination.
  drill: [
    path('M10 18a1 1 0 0 1 1 1v2a1 1 0 0 1-1 1H5a3 3 0 0 1-3-3 1 1 0 0 1 1-1z'),
    path('M13 10H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1l-.81 3.242a1 1 0 0 1-.97.758H8'),
    path('M14 4h3a1 1 0 0 1 1 1v2a1 1 0 0 1-1 1h-3'),
    path('M18 6h4'),
    path('m5 10-2 8'),
    path('m7 18 2-8'),
  ],
  // --- Direction and disclosure ---
  'chevron-left': [path('m15 18-6-6 6-6')],
  'chevron-right': [path('m9 18 6-6-6-6')],
  'chevron-down': [path('m6 9 6 6 6-6')],
  'chevron-up': [path('m18 15-6-6-6 6')],
  'arrow-up': [path('m5 12 7-7 7 7'), path('M12 19V5')],
  'arrow-down': [path('M12 5v14'), path('m19 12-7 7-7-7')],
  // Leaves the app (an external link).
  'arrow-up-right': [path('M7 7h10v10'), path('M7 17 17 7')],
  // BoGa: a solid pointer, for marking a selected column from above.
  'caret-down': [path('M6 8h12l-6 8z', 'solid')],

  // Lucide `maximize-2` and `minimize-2`.
  'expand-chart': [path('M15 3h6v6'), path('m21 3-7 7'), path('M9 21H3v-6'), path('m3 21 7-7')],
  // Lucide `grip-vertical`.
  'move-window': [circle(9, 5, 1), circle(9, 12, 1), circle(9, 19, 1), circle(15, 5, 1), circle(15, 12, 1), circle(15, 19, 1)],
  'collapse-chart': [path('M10 3v7H3'), path('m3 3 7 7'), path('M14 21v-7h7'), path('m21 21-7-7')],

  // --- Actions ---
  // Lucide `info`: open an on-demand explanation.
  info: [circle(12, 12, 10), path('M12 16v-4'), path('M12 8h.01')],
  // Lucide `trending-up`: open a thing's progress history (a week list card's exercise).
  progress: [path('M16 7h6v6'), path('m22 7-8.5 8.5-5-5L2 17')],
  // Lucide `search`: a filter or search field's leading mark.
  search: [path('m21 21-4.34-4.34'), circle(11, 11, 8)],
  // Lucide `list`: open the full list (the exercise catalogue from the picker).
  list: [
    path('M3 5h.01'),
    path('M3 12h.01'),
    path('M3 19h.01'),
    path('M8 5h13'),
    path('M8 12h13'),
    path('M8 19h13'),
  ],
  x: [path('M18 6 6 18'), path('m6 6 12 12')],
  plus: [path('M5 12h14'), path('M12 5v14')],
  minus: [path('M5 12h14')],
  check: [path('M20 6 9 17l-5-5')],
  // Lucide `play`, filled: Train's start disc.
  play: [path('M5 5a2 2 0 0 1 3.008-1.728l11.997 6.998a2 2 0 0 1 .003 3.458l-12 7A2 2 0 0 1 5 19z', 'solid')],
  // Lucide `ellipsis-vertical`: the overflow (kebab) menu.
  'more-vertical': [circle(12, 12, 1), circle(12, 5, 1), circle(12, 19, 1)],
  // Lucide `copy`: duplicate a thing (a plan's Duplicate action).
  duplicate: [
    path('M10 8h10a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H10a2 2 0 0 1-2-2V10a2 2 0 0 1 2-2z'),
    path('M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2'),
  ],
  // Lucide `pencil`: edit the thing itself (an exercise's definition).
  pencil: [
    path(
      'M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z'
    ),
    path('m15 5 4 4'),
  ],
  // Lucide `copy`: duplicate an item.
  copy: [
    path('M10 8h10a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H10a2 2 0 0 1-2-2V10a2 2 0 0 1 2-2z'),
    path('M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2'),
  ],
  // Lucide `arrow-left-right`: replace one thing with another (swap exercise).
  swap: [path('M8 3 4 7l4 4'), path('M4 7h16'), path('m16 21 4-4-4-4'), path('M20 17H4')],
  // Lucide `trash-2`: remove. Coloured `danger` by its caller.
  trash: [
    path('M10 11v6'),
    path('M14 11v6'),
    path('M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6'),
    path('M3 6h18'),
    path('M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2'),
  ],
  // Lucide `timer`: the active-session rest timer.
  timer: [path('M10 2h4'), path('M12 14v-4'), circle(12, 14, 8)],
  // Lucide `share-2`: share with an external app or person.
  share: [
    circle(18, 5, 3),
    circle(6, 12, 3),
    circle(18, 19, 3),
    path('m8.59 13.51 6.83 3.98'),
    path('m15.41 6.51-6.82 3.98'),
  ],

  // --- Choice and status ---
  // Lucide `wifi-off`: no connection; the data shown may be stale.
  offline: [
    path('M12 20h.01'),
    path('M8.5 16.429a5 5 0 0 1 7 0'),
    path('M5 12.859a10 10 0 0 1 5.17-2.69'),
    path('M19 12.859a10 10 0 0 0-2.007-1.523'),
    path('M2 8.82a15 15 0 0 1 4.177-2.643'),
    path('M22 8.82a15 15 0 0 0-11.288-3.764'),
    path('m2 2 20 20'),
  ],
  // Lucide `circle-check`: a write that succeeded. Colour stays `ink`: the
  // design language has no success hue (state rides a glyph and words).
  success: [circle(12, 12, 10), path('m16 9-5.5 5.5L8 12')],
  // Lucide `triangle-alert`: a caution the words explain (unavailable, dev-only).
  warning: [
    path('m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3'),
    path('M12 9v4'),
    path('M12 17h.01'),
  ],
  // Lucide `circle`: an unfilled ring — "not yet" (not certified, unselected).
  circle: [circle(12, 12, 10)],
  // BoGa: radio pair, a ring with and without a solid centre.
  'radio-off': [circle(12, 12, 10)],
  'radio-on': [circle(12, 12, 10), circle(12, 12, 5, 'solid')],
  // BoGa: how a set worked a muscle — a full disc for primary work, a ring
  // half filled for secondary.
  'role-primary': [circle(12, 12, 10, 'solid')],
  'role-secondary': [circle(12, 12, 10), path('M12 2a10 10 0 0 0 0 20z', 'solid')],
  star: [
    path(
      'M11.525 2.295a.53.53 0 0 1 .95 0l2.31 4.679a2.123 2.123 0 0 0 1.595 1.16l5.166.756a.53.53 0 0 1 .294.904l-3.736 3.638a2.123 2.123 0 0 0-.611 1.878l.882 5.14a.53.53 0 0 1-.771.56l-4.618-2.428a2.122 2.122 0 0 0-1.973 0L6.396 21.01a.53.53 0 0 1-.77-.56l.881-5.139a2.122 2.122 0 0 0-.611-1.879L2.16 9.795a.53.53 0 0 1 .294-.906l5.165-.755a2.122 2.122 0 0 0 1.597-1.16z',
      'solid',
    ),
  ],

  // --- Set state (design-language §5). BoGa compositions over Lucide rings ---
  // Done: a filled disc with the check knocked out of it.
  'set-done': [circle(12, 12, 10, 'solid'), path('m8 12 3 3 5-6', 'knockout')],
  // Current: a plain ring, coloured `accent` by default.
  'set-current': [circle(12, 12, 10)],
  // Planned: Lucide `circle-dashed`, coloured `inkFaint` by default.
  'set-planned': DASHED_RING,

  // --- Destinations ---
  // Lucide `bell`: notification permission and preferences.
  bell: [
    path('M10.268 21a2 2 0 0 0 3.464 0'),
    path('M3.262 15.326A1 1 0 0 0 4 17h16a1 1 0 0 0 .74-1.673C19.41 13.956 18 12.499 18 8A6 6 0 0 0 6 8c0 4.499-1.411 5.956-2.738 7.326'),
  ],
  // Lucide `map-pin`: a gym with a saved location, and the nearby suggestion.
  location: [
    path(
      'M20 10c0 4.993-5.539 10.193-7.399 11.799a1 1 0 0 1-1.202 0C9.539 20.193 4 14.993 4 10a8 8 0 0 1 16 0',
    ),
    circle(12, 10, 3),
  ],
  // Lucide `link`: linking an exercise to a group exercise.
  link: [
    path('M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71'),
    path('M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71'),
  ],
  user: [path('M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2'), circle(12, 7, 4)],
  'thumbs-up': [
    path('M15 5.88 14 10h5.83a2 2 0 0 1 1.92 2.56l-2.33 8A2 2 0 0 1 17.5 22H4a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2h2.76a2 2 0 0 0 1.79-1.11L12 2a3.13 3.13 0 0 1 3 3.88Z'),
    path('M7 10v12'),
  ],
  'thumbs-down': [
    path('M9 18.12 10 14H4.17a2 2 0 0 1-1.92-2.56l2.33-8A2 2 0 0 1 6.5 2H20a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-2.76a2 2 0 0 0-1.79 1.11L12 22a3.13 3.13 0 0 1-3-3.88Z'),
    path('M17 14V2'),
  ],
  // Lucide `archive` (its rect as a path): archive a group exercise.
  archive: [
    path('M3 3h18a1 1 0 0 1 1 1v3a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z'),
    path('M4 8v11a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8'),
    path('M10 12h4'),
  ],
  // Lucide `archive-restore` (its rect as a path): unarchive a group exercise.
  unarchive: [
    path('M3 3h18a1 1 0 0 1 1 1v3a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z'),
    path('M4 8v11a2 2 0 0 0 2 2h2'),
    path('M20 8v11a2 2 0 0 1-2 2h-2'),
    path('m9 15 3-3 3 3'),
    path('M12 12v9'),
  ],
  // Lucide `log-out`: leave a group.
  leave: [
    path('m16 17 5-5-5-5'),
    path('M21 12H9'),
    path('M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4'),
  ],
  users: [
    path('M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2'),
    path('M16 3.128a4 4 0 0 1 0 7.744'),
    path('M22 21v-2a4 4 0 0 0-3-3.87'),
    circle(9, 7, 4),
  ],
  sparkles: [
    path(
      'M11.017 2.814a1 1 0 0 1 1.966 0l1.051 5.558a2 2 0 0 0 1.594 1.594l5.558 1.051a1 1 0 0 1 0 1.966l-5.558 1.051a2 2 0 0 0-1.594 1.594l-1.051 5.558a1 1 0 0 1-1.966 0l-1.051-5.558a2 2 0 0 0-1.594-1.594l-5.558-1.051a1 1 0 0 1 0-1.966l5.558-1.051a2 2 0 0 0 1.594-1.594z',
    ),
    path('M20 2v4'),
    path('M22 4h-4'),
    circle(4, 20, 2),
  ],
  'shield-check': [
    path(
      'M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z',
    ),
    path('m9 12 2 2 4-4'),
  ],
  // Lucide `code-xml`.
  code: [path('m18 16 4-4-4-4'), path('m6 8-4 4 4 4'), path('m14.5 4-5 16')],
  database: [
    { kind: 'ellipse', cx: 12, cy: 5, rx: 9, ry: 3 },
    path('M3 5V19A9 3 0 0 0 21 19V5'),
    path('M3 12A9 3 0 0 0 21 12'),
  ],
  settings: [
    path(
      'M9.671 4.136a2.34 2.34 0 0 1 4.659 0 2.34 2.34 0 0 0 3.319 1.915 2.34 2.34 0 0 1 2.33 4.033 2.34 2.34 0 0 0 0 3.831 2.34 2.34 0 0 1-2.33 4.033 2.34 2.34 0 0 0-3.319 1.915 2.34 2.34 0 0 1-4.659 0 2.34 2.34 0 0 0-3.32-1.915 2.34 2.34 0 0 1-2.33-4.033 2.34 2.34 0 0 0 0-3.831A2.34 2.34 0 0 1 6.35 6.051a2.34 2.34 0 0 0 3.319-1.915',
    ),
    circle(12, 12, 3),
  ],
  // --- History views ---
  // Lucide `calendar`: the history grid (month calendars) view.
  'calendar-grid': [
    path('M8 2v4'),
    path('M16 2v4'),
    path('M5 4h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z'),
    path('M3 10h18'),
  ],
  // Lucide `align-left`: the weekly view's horizontal bars.
  'weekly-bars': [path('M21 6H3'), path('M15 12H3'), path('M17 18H3')],
  // Lucide `chart-column`: the Timeline view's week columns.
  'timeline-columns': [path('M3 3v16a2 2 0 0 0 2 2h16'), path('M18 17V9'), path('M13 17V5'), path('M8 17v-3')],

  // Lucide `palette`: the Appearance row in Settings.
  palette: [
    path('M12 22a1 1 0 0 1 0-20 10 9 0 0 1 10 9 5 5 0 0 1-5 5h-2.25a1.75 1.75 0 0 0-1.4 2.8l.3.4a1.75 1.75 0 0 1-1.4 2.8z'),
    circle(13.5, 6.5, 0.5, 'solid'),
    circle(17.5, 10.5, 0.5, 'solid'),
    circle(6.5, 12.5, 0.5, 'solid'),
    circle(8.5, 7.5, 0.5, 'solid'),
  ],
  // Lucide `weight`: the Bodyweight row in Settings.
  weight: [
    circle(12, 5, 3),
    path('M6.5 8a2 2 0 0 0-1.905 1.46L2.1 18.5A2 2 0 0 0 4 21h16a2 2 0 0 0 1.925-2.54L19.4 9.5A2 2 0 0 0 17.48 8Z'),
  ],
  // Lucide `gauge`: the Effort row in Settings.
  gauge: [path('m12 14 4-4'), path('M3.34 19a10 10 0 1 1 17.32 0')],
  // Lucide `refresh-cw`: the Data & sync row in Settings.
  refresh: [
    path('M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8'),
    path('M21 3v5h-5'),
    path('M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16'),
    path('M8 16H3v5'),
  ],
  // Lucide `sliders-horizontal`: the Other row in Settings.
  sliders: [
    path('M10 5H3'),
    path('M12 19H3'),
    path('M14 3v4'),
    path('M16 17v4'),
    path('M21 12h-9'),
    path('M21 19h-5'),
    path('M21 5h-7'),
    path('M8 10v4'),
    path('M8 12H3'),
  ],
  // Lucide `notebook-pen`: training notes (More and the exercise page's ⋮).
  notes: [
    path('M13.4 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-7.4'),
    path('M2 6h4'),
    path('M2 10h4'),
    path('M2 14h4'),
    path('M2 18h4'),
    path('M21.378 5.626a1 1 0 1 0-3.004-3.004l-5.01 5.012a2 2 0 0 0-.506.854l-.837 2.87a.5.5 0 0 0 .62.62l2.87-.837a2 2 0 0 0 .854-.506z'),
  ],
} satisfies Record<string, readonly IconShape[]>;

export type IconName = keyof typeof ICON_GLYPHS;
