/**
 * i18n keys of the companion (D2, docs/milestones/D2.md, ADR 0100) beside the refusals `error.companion.*`, which are required through `COMPANION_REJECT_REASONS`, and his
 * lines, which follow from content/companions/tonik.yaml. Texts: content/i18n/cs.tonik.yaml.
 */
export const TONIK_I18N_KEYS = [
  'ui.companion.whistle',
  'ui.companion.wait',
  'ui.companion.come',
  'ui.companion.home',
  'ui.companion.quiet',
  'ui.companion.talk',
  'ui.companion.menu',
  'ui.companion.frame',
  'ui.companion.warn',
  'ui.companion.mood.home',
  'ui.companion.mood.comes',
  'ui.companion.mood.with',
  'ui.companion.mood.waits',
  'ui.companion.mood.stays_out',
  'ui.companion.watches',
  'ui.companion.stays.camp',
  'ui.companion.stays.top',
  'ui.companion.stays.crater',
  'ui.companion.muted',
  'ui.settings.companion',
  'ui.settings.companion_hint',
] as const;
