/**
 * i18n keys of M4.18 for ground that hurts and rare hunts (docs/milestones/M4.18.md §2, §4). Texts:
 * content/i18n/cs.wilds.yaml. `hazard.<id>.*` of every ground in `balance.hazards` is checked by content-build. Owner: W3.
 */
export const WILDS_I18N_KEYS = [
  'ui.hazard.hint',
  'ui.hazard.alert',
  'ui.rare_hunt.calling',
  'ui.rare_hunt.count',
  'ui.rare_hunt.ready',
  'ui.rare_hunt.coming',
  'ui.rare_hunt.here',
  'ui.rare_hunt.sighted',
  'ui.rare_hunt.marker',
] as const;
