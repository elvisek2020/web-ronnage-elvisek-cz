/**
 * R3 (docs/milestones/R3.md): keys of content/i18n/cs.answers.yaml that code asks for and no content. Names of branches and skills need no line here,
 * refusals come from the tables of the protocol.
 */
export const ANSWERS_I18N_KEYS = [
  'ui.answers.effect_absorbed',
  'ui.answers.effect_rune',
  'ui.answers.effect_wound',
  'ui.answers.effect_holds',
  'ui.answers.effect_ready',
  'ui.answers.effect_exposed',
  'ui.answers.effect_mana',
  'ui.answers.light',
  'ui.answers.light_pulses',
  'ui.answers.target_weakest',
] as const satisfies readonly string[];
