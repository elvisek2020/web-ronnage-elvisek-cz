/**
 * i18n keys of the M4.6 keyboard steering controls and the first-steps guide panel
 * (docs/milestones/M4.6.md §10). Own list and own dotted blocks (`ui.steer`, `ui.tutorial`, right
 * before `ui.credits` in cs.yaml) so the parallel milestone M4.7 merges cleanly. Required by
 * content-build. The step texts (`ui.tutorial.step.*`) are not listed: content/tutorial.yaml
 * references them through `title_key` / `text_key`, which content-build checks like every `*_key`.
 */
export const STEER_I18N_KEYS = [
  'ui.steer.action.move_forward',
  'ui.steer.action.move_back',
  'ui.steer.action.move_left',
  'ui.steer.action.move_right',
  'ui.steer.auto_follow',
  'ui.steer.auto_follow_hint',
  'ui.steer.stop_moved',
  'ui.steer.lag_active',
  'ui.steer.hint',
  'ui.tutorial.title',
  'ui.tutorial.progress',
  'ui.tutorial.dismiss',
  'ui.tutorial.dismissed_notice',
  'ui.tutorial.done_title',
  'ui.tutorial.done_text',
  'ui.tutorial.section',
  'ui.tutorial.restart',
  'ui.tutorial.restart_done',
] as const;
