/**
 * i18n keys of the touch control (M6.7, docs/modules/client-touch.md): words that exist only for fingers. The texts that
 * stand in for others (`touch.<key>`) are not listed, `checkTouchTexts` (i18n.ts) checks them. Texts:
 * content/i18n/cs.touch.yaml.
 */
export const TOUCH_I18N_KEYS = [
  // The buttons of the world.
  'ui.touch.actions',
  'ui.touch.next_target',
  'ui.touch.take',
  'ui.touch.talk',
  'ui.touch.use',
  'ui.touch.read',
  'ui.touch.ring',
  'ui.touch.speak_to',
  'ui.touch.look',
  'ui.touch.stop',
  'ui.touch.stance',
  'ui.touch.skills',
  'ui.touch.thumb_card',
  'ui.touch.thumb_choose',
  'ui.touch.clear_target',
  'ui.touch.player_menu',
  // The page.
  'ui.touch.picture_lost',
  'ui.touch.picture_reload',
  'ui.fullscreen.install_ipad',
  'ui.touch.install_close',
  // Speed.
  'ui.touch.slow',
  'ui.touch.slow_yes',
  'ui.touch.slow_no',
  'ui.touch.measured',
  'ui.touch.measured_points',
  'ui.touch.measured_icon',
  'ui.touch.measured_tab',
  'ui.touch.measured_scale',
  'ui.touch.measured_lost',
  'ui.touch.measured_background',
  // The list of the controls.
  'ui.touch.keys_title',
  'ui.touch.keys_stick',
  'ui.touch.keys_stick_text',
  'ui.touch.keys_tap',
  'ui.touch.keys_tap_text',
  'ui.touch.keys_hold',
  'ui.touch.keys_hold_text',
  'ui.touch.keys_page',
  'ui.touch.keys_page_text',
  'ui.touch.keys_two',
  'ui.touch.keys_two_text',
  'ui.touch.keys_look',
  'ui.touch.keys_look_text',
  'ui.touch.keys_thumb',
  'ui.touch.keys_thumb_text',
  'ui.touch.keys_pinch',
  'ui.touch.keys_pinch_text',
] as const;
