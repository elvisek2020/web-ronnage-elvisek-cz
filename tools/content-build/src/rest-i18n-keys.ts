/**
 * i18n keys of the M4.8 mouse controls and resting (docs/milestones/M4.8.md §9). Own list and own
 * dotted blocks (`ui.mouse`, `ui.rest`, right before `ui.credits` in cs.yaml). Required by
 * content-build. The rejection keys (`error.sit_*`) are required through `SIT_REJECT_REASONS`.
 */
export const REST_I18N_KEYS = [
  'ui.mouse.click_attack',
  'ui.mouse.click_attack_instant',
  'ui.mouse.click_attack_second_click',
  'ui.mouse.click_attack_hint',
  'ui.mouse.attack_click_keys_instant',
  'ui.mouse.attack_click_keys_second_click',
  'ui.mouse.interact',
  'ui.mouse.interact_keys',
  'ui.mouse.interact_soon',
  'ui.rest.action_sit',
  'ui.rest.sit',
  'ui.rest.stand',
  'ui.rest.button_hint',
  'ui.rest.indicator',
  'ui.rest.stood_up_attacked',
  'ui.rest.chat_help',
] as const;
