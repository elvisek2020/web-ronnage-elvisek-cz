/**
 * i18n keys of M4.13 (docs/milestones/M4.13.md §7): the
 * nameplate above waystones (`ui.waystone_label.*`) and the item picker of the give dialog of
 * „Správa hry“ (`ui.admin.picker.*`). Own list and own dotted blocks in cs.yaml (right before
 * `ui.credits`). Required by content-build.
 */
export const PLAY_COMFORT_I18N_KEYS: readonly string[] = [
  'ui.waystone_label.known',
  'ui.waystone_label.unknown',
  'ui.admin.picker.categories',
  'ui.admin.picker.all',
  'ui.admin.picker.weapon',
  'ui.admin.picker.off_hand',
  'ui.admin.picker.head',
  'ui.admin.picker.chest',
  'ui.admin.picker.legs',
  'ui.admin.picker.hands',
  'ui.admin.picker.feet',
  'ui.admin.picker.consumable',
  'ui.admin.picker.material',
  'ui.admin.picker.other',
  'ui.admin.picker.count',
  'ui.admin.picker.req_level',
  'ui.admin.picker.qty',
  'ui.admin.picker.qty_single',
  'ui.admin.picker.no_match',
  'ui.admin.picker.show_all',
] as const;
