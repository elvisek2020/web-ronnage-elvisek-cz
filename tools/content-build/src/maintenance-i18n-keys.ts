/**
 * i18n keys of P1.2 (announced maintenance, docs/milestones/P1.2.md §8): the client's countdown
 * banner, maintenance screen and title/lobby line (`ui.maintenance.*`) plus every key a
 * `server_notice` may reference (`notice.maintenance.*`, from @ronnage/protocol). The join
 * rejection `error.maintenance` comes from ERROR_CODES. Own list and own dotted blocks in cs.yaml
 * (placed right before `ui.credits`) so parallel milestones merge cleanly. Required by content-build.
 */
import { MAINTENANCE_NOTICE_I18N_KEYS } from '@ronnage/protocol';

export const MAINTENANCE_I18N_KEYS: readonly string[] = [
  'ui.maintenance.banner_minutes',
  'ui.maintenance.banner_seconds',
  'ui.maintenance.banner_hint',
  'ui.maintenance.banner_closing',
  'ui.maintenance.screen_title',
  'ui.maintenance.screen_text',
  'ui.maintenance.screen_retry_in',
  'ui.maintenance.screen_retrying',
  'ui.maintenance.screen_retry_now',
  'ui.maintenance.screen_back',
  'ui.maintenance.title_scheduled',
  'ui.maintenance.title_scheduled_date',
  'ui.maintenance.title_closed',
  ...MAINTENANCE_NOTICE_I18N_KEYS,
];
