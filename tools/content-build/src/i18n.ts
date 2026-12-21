/**
 * i18n catalogs: content/i18n/<locale>.yaml may nest keys for readability; the bundle stores a
 * flat `dotted.key -> ICU message` map.
 */

import { parse } from '@formatjs/icu-messageformat-parser';
import { SERVER_I18N_KEYS } from '@ronnage/content-schema';
import {
  CHAT_REJECT_REASONS,
  COMBAT_REJECT_REASONS,
  ERROR_CODES,
  GM_REJECT_REASONS,
  GM_SUCCESS_KEYS,
  HTTP_ERRORS,
  MOVE_REJECT_REASONS,
  SOCIAL_REJECT_REASONS,
  SOCIAL_SUCCESS_KEYS,
  SYSTEM_MESSAGE_KEYS,
} from '@ronnage/protocol';
import { CHAT_I18N_KEYS } from './chat-i18n-keys';
import { LOOK_I18N_KEYS } from './look-i18n-keys';
import { NAV_I18N_KEYS } from './nav-i18n-keys';
import { OPS_I18N_KEYS } from './ops-i18n-keys';
import { SHELL_I18N_KEYS } from './shell-i18n-keys';
import { STEER_I18N_KEYS } from './steer-i18n-keys';

/**
 * Keys used directly by client UI code, not referenced from content. Keep in sync with
 * docs/CONTRACTS.md and docs/milestones/M1.md (§8) / M2.md (§9) / M3.md (§9) / M4.md (§8).
 */
const CLIENT_I18N_KEYS = [
  'app.title',
  'ui.version',
  'ui.connecting',
  'ui.connected',
  'ui.disconnected',
  'ui.reconnecting',
  'ui.loading',
  'ui.players_online',
  'ui.auth.subtitle',
  'ui.auth.tab_login',
  'ui.auth.tab_register',
  'ui.auth.email',
  'ui.auth.password',
  'ui.auth.password_confirm',
  'ui.auth.password_hint',
  'ui.auth.submit_login',
  'ui.auth.submit_register',
  'ui.auth.register_notice',
  'ui.auth.logout',
  // M4.1: e-mail verification screens (docs/milestones/M4.1.md §8).
  'ui.verify.title',
  'ui.verify.sent_to',
  'ui.verify.explanation',
  'ui.verify.validity_hours',
  'ui.verify.validity_minutes',
  'ui.verify.spam_hint',
  'ui.verify.resend',
  'ui.verify.resend_cooldown',
  'ui.verify.resent',
  'ui.verify.check',
  'ui.verify.not_yet',
  'ui.verify.verifying',
  'ui.verify.success',
  'ui.verify.already',
  'ui.verify.missing_token',
  'ui.verify.continue',
  'ui.verify.login',
  'ui.characters.title_select',
  'ui.characters.title_create',
  'ui.characters.empty',
  'ui.characters.name',
  'ui.characters.name_hint',
  'ui.characters.class',
  'ui.characters.create',
  'ui.characters.enter',
  'ui.characters.level',
  'ui.world.leave',
  'ui.world.rejoin',
  'ui.world.back_to_characters',
  'ui.world.players_nearby',
  'ui.world.controls_hint',
  // M4.2: hint after a partial (cut) path (docs/milestones/M4.2.md §8).
  'ui.world.partial_path',
  'ui.combat.nameplate_level',
  'ui.combat.hp',
  'ui.combat.mp',
  'ui.combat.bar_value',
  'ui.combat.miss',
  'ui.combat.crit',
  'ui.combat.attack',
  'ui.combat.target_dead',
  'ui.combat.you_killed',
  'ui.death.title',
  'ui.death.killed_by',
  'ui.death.killed',
  'ui.death.hint',
  'ui.death.respawn',
  // M4: XP bar, level-up, stats panel (docs/milestones/M4.md §8).
  'ui.progress.level',
  'ui.progress.xp_label',
  'ui.progress.xp_bar',
  'ui.progress.xp_max_level',
  'ui.progress.xp_gain',
  'ui.progress.sp_gain',
  'ui.progress.level_up',
  'ui.progress.level_up_other',
  'ui.stats.title',
  'ui.stats.hint',
  'ui.stats.open_hint',
  'ui.stats.level',
  'ui.stats.sp',
  'ui.stats.section_attributes',
  'ui.stats.section_combat',
  'ui.stats.attr.str',
  'ui.stats.attr.dex',
  'ui.stats.attr.con',
  'ui.stats.attr.int',
  'ui.stats.attr.wis',
  'ui.stats.attr.will',
  'ui.stats.attr_short.str',
  'ui.stats.attr_short.dex',
  'ui.stats.attr_short.con',
  'ui.stats.attr_short.int',
  'ui.stats.attr_short.wis',
  'ui.stats.attr_short.will',
  'ui.stats.max_hp',
  'ui.stats.max_mp',
  'ui.stats.patk',
  'ui.stats.pdef',
  'ui.stats.matk',
  'ui.stats.mdef',
  'ui.stats.atk_speed',
  'ui.stats.atk_speed_value',
  'ui.stats.crit',
  'ui.stats.crit_value',
  'ui.stats.attack_range',
  'ui.stats.attack_range_value',
  'error.server_unavailable',
  'error.webgl_unavailable',
  'error.passwords_mismatch',
] as const;

/** Every key code may render: client UI keys, server e-mail keys and all WebSocket, HTTP and rejection keys. */
export const REQUIRED_I18N_KEYS: readonly string[] = [
  ...new Set([
    ...CLIENT_I18N_KEYS,
    ...SHELL_I18N_KEYS,
    ...LOOK_I18N_KEYS,
    ...NAV_I18N_KEYS,
    ...OPS_I18N_KEYS,
    ...STEER_I18N_KEYS,
    ...CHAT_I18N_KEYS,
    ...SERVER_I18N_KEYS,
    ...Object.values(ERROR_CODES).map((error) => error.i18nKey),
    ...Object.values(HTTP_ERRORS).map((error) => error.i18nKey),
    ...Object.values(MOVE_REJECT_REASONS).map((reason) => reason.i18nKey),
    ...Object.values(COMBAT_REJECT_REASONS).map((reason) => reason.i18nKey),
    // M4.7 (docs/milestones/M4.7.md §3, §9).
    ...Object.values(CHAT_REJECT_REASONS).map((reason) => reason.i18nKey),
    ...Object.values(GM_REJECT_REASONS).map((reason) => reason.i18nKey),
    ...Object.values(GM_SUCCESS_KEYS),
    ...Object.values(SOCIAL_REJECT_REASONS).map((reason) => reason.i18nKey),
    ...Object.values(SOCIAL_SUCCESS_KEYS),
    ...Object.values(SYSTEM_MESSAGE_KEYS),
  ]),
];

export interface FlatEntry {
  key: string;
  value: unknown;
  /** Path in the YAML document (for line lookup). */
  yamlPath: string[];
}

/** Flatten nested maps into dotted keys; non-object leaves (strings, numbers, arrays) are entries. */
export function flattenCatalog(data: unknown): FlatEntry[] {
  const entries: FlatEntry[] = [];
  const walk = (value: unknown, yamlPath: string[]) => {
    if (isPlainObject(value) && Object.keys(value).length > 0) {
      for (const [key, child] of Object.entries(value)) walk(child, [...yamlPath, key]);
    } else {
      entries.push({ key: yamlPath.join('.'), value, yamlPath });
    }
  };
  if (isPlainObject(data)) walk(data, []);
  return entries;
}

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const ICU_ERROR_MESSAGES: Record<string, string> = {
  MISSING_OTHER_CLAUSE: 'plural/select argument must have an "other" branch',
  EXPECT_ARGUMENT_CLOSING_BRACE: 'unclosed "{"',
};

/**
 * Validate an ICU MessageFormat string with the same parser intl-messageformat uses at runtime
 * (plural/select must have an `other` branch). Returns an error message or undefined.
 */
export function checkIcuMessage(message: string): string | undefined {
  try {
    parse(message, { requiresOtherClause: true, ignoreTag: true });
    return undefined;
  } catch (error) {
    const kind = error instanceof Error ? error.message : String(error);
    return ICU_ERROR_MESSAGES[kind] ?? `invalid ICU message (${kind})`;
  }
}

/**
 * M4.2 (docs/milestones/M4.2.md §8.2): Czech texts address the player gender-neutrally. Typical
 * gendered forms of the 2nd person – past tense with "jsi" ("Padl jsi", "jsi byl"), adjectives and
 * passive participles after "jsi" ("Jsi mrtvý", "Nejsi přihlášen"), "-l tě" ("Zabil tě") and
 * slash or bracket suffixes ("potvrdil(a)", "přihlášen/a") – fail content:check. Unicode-aware
 * letter boundaries (`\p{L}`, not `\b`, which does not know Czech letters), case-insensitive.
 */
const GENDERED_PATTERNS: readonly RegExp[] = [
  /\p{L}+\((?:a|ka|á)\)/iu,
  /\p{L}+\/(?:a|ka|á)(?!\p{L})/iu,
  /(?<!\p{L})\p{L}+l[aoiy]?\s+jsi(?!\p{L})/iu,
  /(?<!\p{L})(?:jsi|ses|sis)\s+\p{L}+l[aoiy]?(?!\p{L})/iu,
  /(?<!\p{L})(?:ne)?jsi\s+\p{L}+(?:ý|á|en|na)(?!\p{L})/iu,
  /(?<!\p{L})\p{L}+l\s+(?:tě|ti|tebe)(?!\p{L})/iu,
];

/**
 * Keys reviewed as false positives of `findGenderedWording` (each needs a comment why). Empty:
 * the whole catalog passes.
 */
export const GENDER_CHECK_EXEMPT_KEYS: ReadonlySet<string> = new Set<string>([]);

/** The first gendered phrase of a message (see GENDERED_PATTERNS), or undefined. */
export function findGenderedWording(message: string): string | undefined {
  for (const pattern of GENDERED_PATTERNS) {
    const match = pattern.exec(message);
    if (match) return match[0];
  }
  return undefined;
}
