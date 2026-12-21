/**
 * i18n keys the M4.3 client renders itself (customisation panel, asset credits;
 * docs/milestones/M4.3.md §9). Option names (`appearance.<slot>.<option>`) are referenced from
 * content/appearance.yaml and checked there. Required by content-build.
 */
export const LOOK_I18N_KEYS = [
  'ui.appearance.title',
  'ui.appearance.slot.body',
  'ui.appearance.slot.skin',
  'ui.appearance.slot.hair',
  'ui.appearance.slot.hair_color',
  'ui.appearance.slot.beard',
  'ui.appearance.slot.outfit_color',
  'ui.appearance.random',
  'ui.appearance.reset',
  'ui.appearance.option_label',
  'ui.appearance.rotate_hint',
  'ui.appearance.loading',
  'ui.credits.title',
  'ui.credits.intro',
  'ui.credits.line',
  'ui.credits.file_hint',
] as const;
