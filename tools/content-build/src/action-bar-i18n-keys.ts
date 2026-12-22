/**
 * i18n keys of the HP/MP gauges and the action bar that replace the bottom vitals panel (own dotted
 * blocks `ui.orbs`, `ui.action_bar`, right before `ui.credits` in cs.yaml; M4.8.1 orbs, since M4.9
 * rune-crystal gauges with the same keys). The reused keys
 * (`ui.combat.hp|mp|bar_value|attack`, `ui.progress.level`, `ui.rest.*`) stay required by their
 * own lists. Required by content-build.
 */
export const ACTION_BAR_I18N_KEYS = [
  'ui.orbs.hp_valuetext',
  'ui.orbs.mp_valuetext',
  'ui.orbs.hp_low',
  'ui.action_bar.label',
  'ui.action_bar.slot_attack',
  'ui.action_bar.slot_sit',
  'ui.action_bar.slot_empty',
  'ui.action_bar.attack_hint',
  'ui.action_bar.attack_hint_unbound',
  'ui.action_bar.attack_no_target',
  'ui.action_bar.attack_target_dead',
  'ui.action_bar.attack_not_attackable',
  'ui.action_bar.attack_active',
  'ui.action_bar.sit_hint_unbound',
  'ui.action_bar.empty_hint',
  'ui.action_bar.disabled_dead',
  'ui.action_bar.level_label',
] as const;
