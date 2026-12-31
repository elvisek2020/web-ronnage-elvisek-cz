/**
 * i18n catalogs: content/i18n/<locale>.yaml may nest keys for readability; the bundle stores a
 * flat `dotted.key -> ICU message` map. M6.1: `<locale>.<part>.yaml` files (cs.quests.yaml) are merged
 * into the same catalog; a key in two files is an error.
 */

import { parse, TYPE, type MessageFormatElement } from '@formatjs/icu-messageformat-parser';
import { SERVER_I18N_KEYS } from '@ronnage/content-schema';
import {
  BRANCH_REJECT_REASONS,
  BUCKLE_REJECT_REASONS,
  CHAT_REJECT_REASONS,
  CHEST_REJECT_REASONS,
  COMBAT_REJECT_REASONS,
  COMPANION_REJECT_REASONS,
  ENCOUNTER_REJECT_REASONS,
  INVENTORY_REJECT_REASONS,
  LOOT_REJECT_REASONS,
  NPC_REJECT_REASONS,
  PARTY_REJECT_REASONS,
  QUEST_REJECT_REASONS,
  SHOP_REJECT_REASONS,
  ERROR_CODES,
  GM_REJECT_REASONS,
  GM_SUCCESS_KEYS,
  HTTP_ERRORS,
  MOVE_REJECT_REASONS,
  HOTBAR_REJECT_REASONS,
  SIT_REJECT_REASONS,
  SKILL_REJECT_REASONS,
  SOCIAL_REJECT_REASONS,
  SOCIAL_SUCCESS_KEYS,
  SYSTEM_MESSAGE_KEYS,
  TRAVEL_REJECT_REASONS,
} from '@ronnage/protocol';
import { ACTION_BAR_I18N_KEYS } from './action-bar-i18n-keys';
import { BOTS_I18N_KEYS } from './bots-i18n-keys';
import { CHARACTER_LOBBY_I18N_KEYS } from './character-lobby-i18n-keys';
import { CHAT_I18N_KEYS } from './chat-i18n-keys';
import { DESKTOP_I18N_KEYS } from './desktop-i18n-keys';
import { EVENTS_I18N_KEYS } from './events-i18n-keys';
import { FAME_I18N_KEYS } from './fame-i18n-keys';
import { INVENTORY_I18N_KEYS } from './inventory-i18n-keys';
import { LOBBY_HUD_I18N_KEYS } from './lobby-hud-i18n-keys';
import { LOOK_I18N_KEYS } from './look-i18n-keys';
import { LOOT_ADMIN_I18N_KEYS } from './loot-admin-i18n-keys';
import { ADMIN_TOOLS_I18N_KEYS } from './admin-tools-i18n-keys';
import { MAINTENANCE_I18N_KEYS } from './maintenance-i18n-keys';
import { WORLD_I18N_KEYS } from './world-i18n-keys';
import { NAV_I18N_KEYS } from './nav-i18n-keys';
import { NEWS_I18N_KEYS } from './news-i18n-keys';
import { NPC_I18N_KEYS } from './npc-i18n-keys';
import { OPS_I18N_KEYS } from './ops-i18n-keys';
import { OWNER_I18N_KEYS } from './owner-i18n-keys';
import { PLAY_COMFORT_I18N_KEYS } from './play-comfort-i18n-keys';
import { COMFORT_TWO_I18N_KEYS } from './comfort-two-i18n-keys';
import { QUESTS_I18N_KEYS } from './quests-i18n-keys';
import { REST_I18N_KEYS } from './rest-i18n-keys';
import { SHELL_I18N_KEYS } from './shell-i18n-keys';
import { SKILLS_I18N_KEYS } from './skills-i18n-keys';
import { STAFF_MAP_I18N_KEYS } from './staff-map-i18n-keys';
import { STAFF_QUESTS_I18N_KEYS } from './staff-quests-i18n-keys';
import { STAFF_USERS_I18N_KEYS } from './staff-users-i18n-keys';
import { STEER_I18N_KEYS } from './steer-i18n-keys';
import { ATLAS_DIALOGUE_I18N_KEYS } from './atlas-dialogue-i18n-keys'; // M4.17
// M4.18
import { BASICS_I18N_KEYS } from './basics-i18n-keys';
import { TRADE_I18N_KEYS } from './trade-i18n-keys';
import { WILDS_I18N_KEYS } from './wilds-i18n-keys';
// M6.5
import { ARMOUR_I18N_KEYS } from './armour-i18n-keys';
import { CHEST_I18N_KEYS } from './chest-i18n-keys';
import { COMBAT_I18N_KEYS } from './combat-i18n-keys';
import { PEOPLE_I18N_KEYS } from './people-i18n-keys';
import { VOICE_I18N_KEYS } from './voice-i18n-keys';
// M6.7
import { QUALITY_OFFER_I18N_KEYS } from './quality-offer-i18n-keys';
import { PHONE_I18N_KEYS } from './phone-i18n-keys';
import { PHONE_BAR_I18N_KEYS } from './phone-bar-i18n-keys';
import { TOUCH_I18N_KEYS } from './touch-i18n-keys';
// R2.1
import { FIGHTS_I18N_KEYS } from './fights-i18n-keys';
import { SKILLBAR_I18N_KEYS } from './skillbar-i18n-keys';
// R2.2
import { ASHFOLK_I18N_KEYS } from './ashfolk-i18n-keys';
import { FOREIGN_FIRE_I18N_KEYS } from './foreign-fire-i18n-keys';
import { EVENT_CHAIN_I18N_KEYS } from './event-chain-i18n-keys'; // R2.3
import { KEEPER_I18N_KEYS } from './keeper-i18n-keys'; // R2.4
import { SUMMIT_I18N_KEYS } from './summit-i18n-keys'; // R2.4
import { SUMMIT_UI_I18N_KEYS } from './summit-ui-i18n-keys'; // R2.4
import { SEA_RULES_I18N_KEYS } from './sea-rules-i18n-keys'; // P3
import { SHOALS_UI_I18N_KEYS } from './shoals-ui-i18n-keys'; // P3
import { TIDE_UI_I18N_KEYS } from './tide-ui-i18n-keys'; // P1
import { FINDS_I18N_KEYS } from './finds-i18n-keys'; // P1
import { ANSWERS_I18N_KEYS } from './answers-i18n-keys'; // R3
import { ANSWERS_UI_I18N_KEYS } from './answers-ui-i18n-keys'; // R3
import { RANKS_I18N_KEYS } from './ranks-i18n-keys'; // P6
import { DREAMS_I18N_KEYS } from './dreams-i18n-keys'; // V1
import { DREAMS_UI_I18N_KEYS } from './dreams-ui-i18n-keys'; // V1
import { TRIALS_UI_I18N_KEYS } from './trials-ui-i18n-keys'; // HN, PV1
import { BUCKLES_I18N_KEYS } from './buckles-i18n-keys'; // V3
import { GUEST_I18N_KEYS } from './guest-i18n-keys'; // G1
import { PARTY_I18N_KEYS } from './party-i18n-keys'; // D1
import { TONIK_I18N_KEYS } from './tonik-i18n-keys'; // D2
import { CASTLE_I18N_KEYS } from './castle-i18n-keys'; // H1
import { CASTLE_LIFE_I18N_KEYS } from './castle-life-i18n-keys'; // H1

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
  'error.target_unreachable',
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
  'ui.stats.sp',
  'ui.stats.section_attributes',
  'ui.stats.section_combat',
  'ui.stats.attr.str',
  'ui.stats.attr.dex',
  'ui.stats.attr.con',
  'ui.stats.attr.int',
  'ui.stats.attr.wis',
  'ui.stats.attr.will',
  'ui.stats.max_hp',
  'ui.stats.max_mp',
  'ui.stats.patk',
  'ui.stats.pdef',
  'ui.stats.matk',
  'ui.stats.mdef',
  'ui.stats.atk_speed',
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
    ...ATLAS_DIALOGUE_I18N_KEYS, // M4.17
    // M4.18 (docs/milestones/M4.18.md).
    ...BASICS_I18N_KEYS,
    ...TRADE_I18N_KEYS,
    ...WILDS_I18N_KEYS,
    ...CHAT_I18N_KEYS,
    ...REST_I18N_KEYS,
    ...ACTION_BAR_I18N_KEYS,
    // P1.2 (docs/milestones/P1.2.md §8).
    ...MAINTENANCE_I18N_KEYS,
    // M5 (docs/milestones/M5.md §8).
    ...INVENTORY_I18N_KEYS,
    // M7 (docs/milestones/M7.md §10).
    ...SKILLS_I18N_KEYS,
    // M5.1 (docs/milestones/M5.1.md §8).
    ...EVENTS_I18N_KEYS,
    // M4.10 (loot-admin-i18n-keys.ts).
    ...LOOT_ADMIN_I18N_KEYS,
    // M6.2 (docs/milestones/M6.2.md §14).
    ...WORLD_I18N_KEYS,
    // M4.11 (lobby-hud-i18n-keys.ts).
    ...LOBBY_HUD_I18N_KEYS,
    // M4.14 (character-lobby-i18n-keys.ts).
    ...CHARACTER_LOBBY_I18N_KEYS,
    // M4.12 (admin-tools-i18n-keys.ts).
    ...ADMIN_TOOLS_I18N_KEYS,
    // M4.13 (play-comfort-i18n-keys.ts).
    ...PLAY_COMFORT_I18N_KEYS,
    // M6 (npc-i18n-keys.ts).
    ...NPC_I18N_KEYS,
    // M6.1 (quests-i18n-keys.ts).
    ...QUESTS_I18N_KEYS,
    // M4.15 (comfort-two-i18n-keys.ts).
    ...COMFORT_TWO_I18N_KEYS,
    // ADR 0054 (desktop-i18n-keys.ts).
    ...DESKTOP_I18N_KEYS,
    // M4.16 (owner-i18n-keys.ts).
    ...OWNER_I18N_KEYS,
    ...NEWS_I18N_KEYS,
    // M4.19 (bots-i18n-keys.ts, fame-i18n-keys.ts).
    ...BOTS_I18N_KEYS,
    ...FAME_I18N_KEYS,
    ...STAFF_MAP_I18N_KEYS,
    ...STAFF_QUESTS_I18N_KEYS,
    ...STAFF_USERS_I18N_KEYS,
    // M6.5 (chest-, armour-, people-, voice-i18n-keys.ts).
    ...CHEST_I18N_KEYS,
    ...ARMOUR_I18N_KEYS,
    ...PEOPLE_I18N_KEYS,
    ...VOICE_I18N_KEYS,
    ...COMBAT_I18N_KEYS,
    // M6.7 (touch-i18n-keys.ts).
    ...TOUCH_I18N_KEYS,
    ...QUALITY_OFFER_I18N_KEYS,
    ...PHONE_I18N_KEYS,
    ...PHONE_BAR_I18N_KEYS,
    // R2.1 (fights-, skillbar-i18n-keys.ts).
    ...FIGHTS_I18N_KEYS,
    ...SKILLBAR_I18N_KEYS,
    // R2.2 (ashfolk-i18n-keys.ts).
    ...ASHFOLK_I18N_KEYS,
    // R2.3 (foreign-fire-i18n-keys.ts).
    ...FOREIGN_FIRE_I18N_KEYS,
    // R2.4 (summit-i18n-keys.ts).
    ...SUMMIT_I18N_KEYS,
    // R2.3 (event-chain-i18n-keys.ts).
    ...EVENT_CHAIN_I18N_KEYS,
    // R2.4 (keeper-i18n-keys.ts).
    ...KEEPER_I18N_KEYS,
    ...SUMMIT_UI_I18N_KEYS,
    ...TIDE_UI_I18N_KEYS,
    ...SEA_RULES_I18N_KEYS,
    ...SHOALS_UI_I18N_KEYS,
    ...FINDS_I18N_KEYS,
    // R3 (answers-i18n-keys.ts).
    ...ANSWERS_I18N_KEYS,
    ...ANSWERS_UI_I18N_KEYS,
    // P6 (ranks-i18n-keys.ts).
    ...RANKS_I18N_KEYS,
    // V1 (dreams-i18n-keys.ts).
    ...DREAMS_I18N_KEYS,
    // V1 (dreams-ui-i18n-keys.ts).
    ...DREAMS_UI_I18N_KEYS,
    // HN, PV1 (trials-ui-i18n-keys.ts).
    ...TRIALS_UI_I18N_KEYS,
    ...Object.values(BRANCH_REJECT_REASONS).map((reason) => reason.i18nKey),
    // V3 (buckles-i18n-keys.ts).
    ...BUCKLES_I18N_KEYS,
    ...Object.values(BUCKLE_REJECT_REASONS).map((reason) => reason.i18nKey),
    // G1 (guest-i18n-keys.ts).
    ...GUEST_I18N_KEYS,
    // D1 (party-i18n-keys.ts).
    ...PARTY_I18N_KEYS,
    ...Object.values(PARTY_REJECT_REASONS).map((reason) => reason.i18nKey),
    // D2 (tonik-i18n-keys.ts).
    ...TONIK_I18N_KEYS,
    ...Object.values(COMPANION_REJECT_REASONS).map((reason) => reason.i18nKey),
    // H1 (castle-i18n-keys.ts).
    ...CASTLE_I18N_KEYS,
    ...CASTLE_LIFE_I18N_KEYS,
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
    // M4.8 (docs/milestones/M4.8.md §3.3).
    ...Object.values(SIT_REJECT_REASONS).map((reason) => reason.i18nKey),
    // M5 (docs/milestones/M5.md §3, §8).
    ...Object.values(LOOT_REJECT_REASONS).map((reason) => reason.i18nKey),
    ...Object.values(INVENTORY_REJECT_REASONS).map((reason) => reason.i18nKey),
    // M7 (docs/milestones/M7.md §10).
    ...Object.values(SKILL_REJECT_REASONS).map((reason) => reason.i18nKey),
    ...Object.values(HOTBAR_REJECT_REASONS).map((reason) => reason.i18nKey),
    // M6.2 (docs/milestones/M6.2.md §5).
    ...Object.values(TRAVEL_REJECT_REASONS).map((reason) => reason.i18nKey),
    // M6 (docs/milestones/M6.md §8.2).
    ...Object.values(NPC_REJECT_REASONS).map((reason) => reason.i18nKey),
    ...Object.values(SHOP_REJECT_REASONS).map((reason) => reason.i18nKey),
    // M6.1 (docs/milestones/M6.1.md §8).
    ...Object.values(QUEST_REJECT_REASONS).map((reason) => reason.i18nKey),
    // M6.5 (docs/milestones/M6.5.md §3.1).
    ...Object.values(CHEST_REJECT_REASONS).map((reason) => reason.i18nKey),
    // R2.4 (docs/milestones/R2.md).
    ...Object.values(ENCOUNTER_REJECT_REASONS).map((reason) => reason.i18nKey),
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

const TAG_ERROR = 'text in "<…>" is a tag for the client (write the character as "\'<\'")';
const ICU_ERROR_MESSAGES: Record<string, string> = {
  MISSING_OTHER_CLAUSE: 'plural/select argument must have an "other" branch',
  EXPECT_ARGUMENT_CLOSING_BRACE: 'unclosed "{"',
  INVALID_TAG: TAG_ERROR,
  UNCLOSED_TAG: TAG_ERROR,
  UNMATCHED_CLOSING_TAG: TAG_ERROR,
};

const hasTag = (elements: readonly MessageFormatElement[]): boolean =>
  elements.some(
    (element) =>
      element.type === TYPE.tag ||
      ((element.type === TYPE.plural || element.type === TYPE.select) &&
        Object.values(element.options).some((option) => hasTag(option.value))),
  );

/**
 * Validate an ICU MessageFormat string with the same parser and the same rules intl-messageformat uses in the client
 * (plural/select must have an `other` branch). The client formats plain texts, so a tag, broken or whole, makes it
 * print the raw key. Returns an error message or undefined.
 */
export function checkIcuMessage(message: string): string | undefined {
  try {
    return hasTag(parse(message, { requiresOtherClause: true })) ? TAG_ERROR : undefined;
  } catch (error) {
    const kind = error instanceof Error ? error.message : String(error);
    return ICU_ERROR_MESSAGES[kind] ?? `invalid ICU message (${kind})`;
  }
}

/**
 * M7 review fix (architecture-1): blocks whose numeric arguments may be fractional (seconds,
 * metres, scaling) and those argument names. A bare `{seconds}` prints `0.9` under locale cs;
 * only `{seconds, number}` gives the Czech decimal comma `0,9`.
 */
export const DECIMAL_ARGUMENT_BLOCKS: readonly string[] = ['ui.skills.', 'ui.cast.', 'ui.buffs.'];
export const DECIMAL_ARGUMENT_NAMES: ReadonlySet<string> = new Set([
  'seconds',
  'meters',
  'interval',
  'power',
  'scaling',
  'minutes',
]);

/**
 * The first argument of `names` used as a plain `{name}` (not `{name, number}`), also inside
 * plural/select branches; undefined when none or when the message does not parse.
 */
export function findBareNumberArgument(
  message: string,
  names: ReadonlySet<string> = DECIMAL_ARGUMENT_NAMES,
): string | undefined {
  let elements: MessageFormatElement[];
  try {
    elements = parse(message, { requiresOtherClause: true, ignoreTag: true });
  } catch {
    return undefined;
  }
  const walk = (list: readonly MessageFormatElement[]): string | undefined => {
    for (const element of list) {
      if (element.type === TYPE.argument && names.has(element.value)) return element.value;
      if (element.type === TYPE.plural || element.type === TYPE.select) {
        for (const option of Object.values(element.options)) {
          const found = walk(option.value);
          if (found !== undefined) return found;
        }
      }
    }
    return undefined;
  };
  return walk(elements);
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
