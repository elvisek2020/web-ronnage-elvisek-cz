/**
 * i18n keys of M4.11 (docs/milestones/M4.11.md §10, ADR 0042–0043): the window buttons next to the
 * action bar (`ui.hud_menu.*`), the status box toggle (`ui.status_box.*`), the settings tab list
 * (`ui.settings_tabs.*`) and character deletion in the lobby (`ui.character_delete.*`; the two HTTP
 * error keys are also required through `HTTP_ERRORS`). Own list and own dotted blocks in cs.yaml
 * (right before `ui.credits`) so the parallel M6.2 merges cleanly. Required by content-build.
 */
export const LOBBY_HUD_I18N_KEYS: readonly string[] = [
  'ui.hud_menu.label',
  'ui.hud_menu.inventory',
  'ui.hud_menu.character',
  'ui.hud_menu.skills',
  'ui.hud_menu.map',
  'ui.hud_menu.tooltip',
  'ui.status_box.setting',
  'ui.status_box.setting_hint',
  'ui.status_box.menu_status',
  'ui.settings_tabs.label',
  'ui.character_delete.action',
  'ui.character_delete.row_action',
  'ui.character_delete.title',
  'ui.character_delete.warning',
  'ui.character_delete.prompt',
  'ui.character_delete.input_label',
  'ui.character_delete.mismatch',
  // Round 3 of the polish: the neutral and the matching hint of the delete dialog.
  'ui.character_delete.rule',
  'ui.character_delete.ready',
  'ui.character_delete.confirm',
  'ui.character_delete.cancel',
  'ui.character_delete.pending',
  'ui.character_delete.done',
  'ui.character_delete.slots_full_hint',
  'error.character_online',
  'error.character_confirm_mismatch',
  // Round 3: the level medallion caption and tooltip, the game menu hint for moved controls.
  'ui.hud_level.short',
  'ui.hud_level.tooltip',
  'ui.hud_level.tooltip_max',
  'ui.menu_hint.controls_moved',
] as const;
