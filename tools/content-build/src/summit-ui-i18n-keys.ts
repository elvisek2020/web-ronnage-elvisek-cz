/**
 * i18n keys of the arches, the private fights and the end of chapter 7 (docs/milestones/R2.md §27.3, lane „picture“). Texts:
 * content/i18n/cs.summit-ui.yaml. Names, refusals and shouts need no line here, the content asks for them itself.
 */
export const SUMMIT_UI_I18N_KEYS = [
  'ui.portal.asleep',
  'ui.portal.channel',
  'ui.portal.interrupted',
  'ui.portal.arrived',
  'ui.portal.marker',
  'ui.portal.legend',
  // Protocol NOT_RISEN_I18N_KEY, its text is in cs.encounters.yaml.
  'error.target_not_risen',
  'ui.encounter.start',
  'ui.encounter.phase_of',
  'ui.encounter.rises',
  'ui.encounter.break',
  'ui.encounter.time_left',
  'ui.encounter.hurried',
  'ui.encounter.laid',
  'ui.encounter.hint.memory',
  'ui.encounter.hint.stoking',
  'ui.encounter.hint.last_breath',
  'ui.encounter.won',
  'ui.encounter.died',
  'ui.encounter.left',
  'ui.encounter.time',
  'ui.encounter.cancelled',
  'ui.encounter.target_faded',
  'ui.finale.last_ember.eyebrow',
  'ui.finale.last_ember.page',
  'ui.finale.last_ember.signed',
  'ui.finale.last_ember.after',
] as const;
