/**
 * i18n keys of M5.1 events lite (docs/milestones/M5.1.md §8, ADR 0033): the client's event banner,
 * contribution bar, reward toast, Deník line and XP badge (`ui.events.*`), the GM help and results of
 * `/gm event …` (`ui.gm.help_event_*`, `ui.gm.result.event_*` + reject keys from
 * `EVENT_GM_REJECT_REASONS`) and every key the server sends (`notice.event.*`,
 * `event.xp_boost.name`, from @ronnage/protocol). Event and mob names (`event.<id>.name`,
 * `mob.<id>.name`) are checked as content `*_key` references. Own list and own dotted blocks in
 * cs.yaml (right before `ui.credits`) so parallel milestones merge cleanly. Required by content-build.
 */
import {
  EVENT_GM_REJECT_REASONS,
  EVENT_GM_SUCCESS_KEYS,
  EVENT_GM_XP_OFF_KEY,
  EVENT_PROTOCOL_I18N_KEYS,
} from '@ronnage/protocol';

export const EVENTS_I18N_KEYS: readonly string[] = [
  'ui.events.banner_label',
  'ui.events.banner_announced',
  'ui.events.banner_wave',
  'ui.events.banner_mobs_left',
  'ui.events.banner_time_left',
  'ui.events.banner_success',
  'ui.events.banner_failure',
  'ui.events.contribution_label',
  'ui.events.contribution_eligible',
  'ui.events.contribution_not_eligible',
  'ui.events.reward_title',
  'ui.events.reward_xp',
  'ui.events.reward_item_qty',
  'ui.events.reward_items_forfeited',
  'ui.events.reward_xp_forfeited',
  'ui.events.journal_reward',
  'ui.events.xp_badge',
  'ui.events.xp_badge_title',
  'ui.events.xp_badge_until',
  'ui.events.xp_badge_manual',
  'ui.events.event_mob',
  'ui.gm.help_event_start',
  'ui.gm.help_event_stop',
  'ui.gm.help_event_xp',
  ...Object.values(EVENT_GM_SUCCESS_KEYS),
  EVENT_GM_XP_OFF_KEY,
  ...Object.values(EVENT_GM_REJECT_REASONS).map((reason) => reason.i18nKey),
  ...EVENT_PROTOCOL_I18N_KEYS,
];
