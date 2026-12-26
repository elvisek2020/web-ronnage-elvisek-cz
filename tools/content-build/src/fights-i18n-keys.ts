/**
 * i18n keys of the fights of R2 (docs/milestones/R2.md §6.2, lane „picture“): words over the bar in a mark, casts that cannot be
 * broken. Texts: content/i18n/cs.fights.yaml. Names of skills need no line here, the content asks for them itself.
 */
export const FIGHTS_I18N_KEYS = [
  'ui.fights.dodge',
  'ui.fights.can_break',
  'ui.fights.cannot_break',
  'ui.fights.staggered',
  'ui.fights.shield',
  // R2.2, protocol SKILL_NO_RUN_I18N_KEY.
  'error.skill_no_run',
] as const;
