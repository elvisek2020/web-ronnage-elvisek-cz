/**
 * M4.7 chat input parser (docs/milestones/M4.7.md §10.3): turns what the player typed into one
 * intent. Pure; the controller performs it (send through `ZoneConnection.send`, open the report
 * dialog, add local notices). Command words are case-insensitive; the arguments are split on the
 * first spaces. Local notices (usage, help, unknown command) are never sent to the server.
 * M4.8 (docs/milestones/M4.8.md §7.2): `/sednout` (alias `/sit`) sits down or stands up, `/vstat`
 * stands up; the controller hands them to the app (`sit` → `sit {sit}` like the `V` key).
 * M7 (docs/milestones/M7.md §9.9): `/assist Jméno` takes the target of a visible player (the
 * controller hands it to the app); without a valid name it shows the usage line.
 * M5.1 (docs/milestones/M5.1.md §3.4): `/gm event start <id>` (the `event.` prefix is added when
 * missing), `/gm event stop [id]`, `/gm event xp <factor|off>` (`1,5` or `1.5`, one decimal).
 * M4.15 (docs/milestones/M4.15.md §6.2): `/gm super <rychlost|zdravi|rana|vse> [on|off]` and
 * `/gm super off`: the staff test mode. Without on/off it toggles, which needs the current state:
 * the parser only names the switch (`gm_super`), the controller builds the command.
 */
import {
  CHAT_LIMITS,
  GM_GIVE_MAX_QTY,
  CharacterNameRefSchema,
  ChatSchema,
  GmCommandSchema,
  type ChatPayload,
  type GmCommandPayload,
} from '@ronnage/protocol';
import type { SuperSwitch } from '../admin/super-mode';
import type { MessageParams } from '../i18n/translator';

/** The channel plain text goes to (the pill left of the input). */
export type StickyChannel =
  { channel: 'say' } | { channel: 'zone' } | { channel: 'whisper'; to: string };

export interface ChatInputContext {
  sticky: StickyChannel;
  /** Character name of the last incoming whisper (`/r`); null = nobody whispered yet. */
  lastWhisperFrom: string | null;
}

export type ChatIntent =
  /** Nothing typed: the input just closes. */
  | { kind: 'empty' }
  | { kind: 'send'; payload: ChatPayload }
  /** A channel command without text: plain text goes there from now on. */
  | { kind: 'sticky'; sticky: StickyChannel }
  | { kind: 'block'; name: string }
  | { kind: 'unblock'; name: string }
  /** Open the report dialog for the name. */
  | { kind: 'report'; name: string }
  /** `/help`: the chat help (staff also get the GM help). */
  | { kind: 'help' }
  /** `/gm` or `/gm help`. */
  | { kind: 'gm_help' }
  | { kind: 'gm'; payload: GmCommandPayload }
  /** M4.15 `/gm super …`: `on` null = toggle. */
  | { kind: 'gm_super'; target: SuperSwitch | 'all'; on: boolean | null }
  /** M4.8 `/sednout`, `/sit` (toggle: `sit` null) and `/vstat` (stand up: `sit` false). */
  | { kind: 'sit'; sit: boolean | null }
  /** M7 `/assist Jméno`: take the named player's target. */
  | { kind: 'assist'; name: string }
  /**
   * A local notice line. `usageKey`: the controller translates it into `params.usage`
   * (`ui.gm.usage {usage}` shows the help line of the command).
   */
  | { kind: 'notice'; i18nKey: string; params?: MessageParams; usageKey?: string };

/** `/gm` sub-commands -> the help line used as their usage text. */
const GM_USAGE_KEYS = {
  kick: 'ui.gm.help_kick',
  mute: 'ui.gm.help_mute',
  unmute: 'ui.gm.help_unmute',
  announce: 'ui.gm.help_announce',
  teleport_to: 'ui.gm.help_teleport',
  summon: 'ui.gm.help_summon',
  give: 'ui.gm.help_give',
} as const;

/** `/gm` words (incl. aliases) -> command. */
const GM_WORDS: Readonly<Record<string, keyof typeof GM_USAGE_KEYS>> = {
  kick: 'kick',
  mute: 'mute',
  unmute: 'unmute',
  announce: 'announce',
  tp: 'teleport_to',
  teleport: 'teleport_to',
  teleport_to: 'teleport_to',
  summon: 'summon',
  give: 'give',
};

const SAY_WORDS = new Set(['s', 'o']);
const ZONE_WORDS = new Set(['z']);
const HELP_WORDS = new Set(['help', '?', 'pomoc']);
/** M4.8: sit down or stand up (toggle) / stand up. */
const SIT_WORDS = new Set(['sednout', 'sit']);
const STAND_WORDS = new Set(['vstat', 'vstát']);

const INVALID: ChatIntent = { kind: 'notice', i18nKey: 'error.invalid_message' };

/** First whitespace-separated word and the trimmed rest. */
function splitFirst(text: string): [string, string] {
  const match = /^(\S*)\s*([\s\S]*)$/u.exec(text.trim());
  return [match?.[1] ?? '', (match?.[2] ?? '').trim()];
}

/** A valid character name (letters only, ≤ 32) or null. */
function nameOf(word: string): string | null {
  const parsed = CharacterNameRefSchema.safeParse(word);
  return parsed.success ? parsed.data : null;
}

/** Validated chat payload, or the generic invalid notice (e.g. pasted control characters). */
function send(payload: Record<string, unknown>): ChatIntent {
  const parsed = ChatSchema.safeParse(payload);
  return parsed.success ? { kind: 'send', payload: parsed.data } : INVALID;
}

function textTo(sticky: StickyChannel, text: string): ChatIntent {
  return sticky.channel === 'whisper'
    ? send({ channel: 'whisper', to: sticky.to, text })
    : send({ channel: sticky.channel, text });
}

export function parseChatInput(raw: string, context: ChatInputContext): ChatIntent {
  const input = raw.trim();
  if (input === '') return { kind: 'empty' };
  if (!input.startsWith('/')) return textTo(context.sticky, input);

  const [head, rest] = splitFirst(input);
  const word = head.slice(1).toLocaleLowerCase('cs');

  if (SAY_WORDS.has(word) || ZONE_WORDS.has(word)) {
    const channel = SAY_WORDS.has(word) ? 'say' : 'zone';
    return rest === '' ? { kind: 'sticky', sticky: { channel } } : send({ channel, text: rest });
  }
  if (word === 'w') {
    const [target, text] = splitFirst(rest);
    const to = nameOf(target);
    if (!to) return { kind: 'notice', i18nKey: 'ui.chat.whisper_usage' };
    return text === ''
      ? { kind: 'sticky', sticky: { channel: 'whisper', to } }
      : send({ channel: 'whisper', to, text });
  }
  if (word === 'r') {
    const to = context.lastWhisperFrom;
    if (!to) return { kind: 'notice', i18nKey: 'ui.chat.reply_none' };
    return rest === ''
      ? { kind: 'sticky', sticky: { channel: 'whisper', to } }
      : send({ channel: 'whisper', to, text: rest });
  }
  if (word === 'block' || word === 'unblock' || word === 'report') {
    const name = nameOf(splitFirst(rest)[0]);
    if (!name) return { kind: 'notice', i18nKey: 'ui.chat.name_usage', params: { command: head } };
    return { kind: word, name };
  }
  if (HELP_WORDS.has(word)) return { kind: 'help' };
  if (SIT_WORDS.has(word)) return { kind: 'sit', sit: null };
  if (STAND_WORDS.has(word)) return { kind: 'sit', sit: false };
  if (word === 'assist') {
    const name = nameOf(splitFirst(rest)[0]);
    return name ? { kind: 'assist', name } : { kind: 'notice', i18nKey: 'ui.skills.assist_help' };
  }
  if (word === 'gm') return parseGmCommand(rest);
  return { kind: 'notice', i18nKey: 'ui.chat.unknown_command', params: { command: head } };
}

/** `/gm <command> …` (the part after `/gm`). */
export function parseGmCommand(rest: string): ChatIntent {
  const [head, args] = splitFirst(rest);
  const word = head.toLocaleLowerCase('cs');
  if (word === '' || word === 'help') return { kind: 'gm_help' };
  if (word === 'event') return parseGmEventCommand(args);
  if (word === 'super') return parseGmSuperCommand(args);
  const cmd = Object.hasOwn(GM_WORDS, word) ? GM_WORDS[word] : undefined;
  if (!cmd) return { kind: 'notice', i18nKey: 'ui.gm.unknown', params: { command: head } };
  const usage: ChatIntent = {
    kind: 'notice',
    i18nKey: 'ui.gm.usage',
    usageKey: GM_USAGE_KEYS[cmd],
  };

  let payload: Record<string, unknown>;
  if (cmd === 'announce') {
    payload = { cmd, text: args };
  } else {
    const [targetWord, tail] = splitFirst(args);
    const target = nameOf(targetWord);
    if (!target) return usage;
    switch (cmd) {
      case 'kick':
        payload = { cmd, target, ...(tail === '' ? {} : { reason: tail }) };
        break;
      case 'give': {
        // M5: `/gm give Jméno item.id [počet]` (default 1 piece).
        const [itemWord, qtyWord] = splitFirst(tail);
        if (itemWord === '' || (qtyWord !== '' && !/^\d{1,4}$/u.test(qtyWord))) return usage;
        const qty = qtyWord === '' ? 1 : Number(qtyWord);
        if (qty < 1 || qty > GM_GIVE_MAX_QTY) return usage;
        payload = { cmd, target, itemId: itemWord.toLowerCase(), qty };
        break;
      }
      case 'mute': {
        const [minutesWord, reason] = splitFirst(tail);
        if (!/^\d{1,6}$/u.test(minutesWord)) return usage;
        const minutes = Number(minutesWord);
        if (minutes < 1 || minutes > CHAT_LIMITS.maxMuteMinutes) return usage;
        payload = { cmd, target, minutes, ...(reason === '' ? {} : { reason }) };
        break;
      }
      default:
        // unmute, teleport_to, summon take only the name.
        if (tail !== '') return usage;
        payload = { cmd, target };
    }
  }
  const parsed = GmCommandSchema.safeParse(payload);
  return parsed.success ? { kind: 'gm', payload: parsed.data } : usage;
}

/** M5.1 `/gm event` sub-commands -> the help line used as their usage text. */
const GM_EVENT_USAGE_KEYS = {
  start: 'ui.gm.help_event_start',
  stop: 'ui.gm.help_event_stop',
  xp: 'ui.gm.help_event_xp',
} as const;

/** Words that switch the manual XP boost off (back to the schedule). */
const XP_OFF_WORDS = new Set(['off', 'vyp', 'vypnout']);
/** A factor with at most one decimal, comma or dot (`2`, `1,5`, `1.5`). */
const XP_FACTOR = /^\d{1,2}(?:[.,]\d)?$/u;

function gmEventUsage(sub: keyof typeof GM_EVENT_USAGE_KEYS): ChatIntent {
  return { kind: 'notice', i18nKey: 'ui.gm.usage', usageKey: GM_EVENT_USAGE_KEYS[sub] };
}

/** `/gm event <start|stop|xp> …` (the part after `/gm event`). */
export function parseGmEventCommand(rest: string): ChatIntent {
  const [head, args] = splitFirst(rest);
  const sub = head.toLocaleLowerCase('cs');
  let payload: Record<string, unknown>;
  let usage: ChatIntent;
  switch (sub) {
    case 'start':
    case 'stop': {
      usage = gmEventUsage(sub);
      const [idWord, tail] = splitFirst(args);
      if (tail !== '' || (idWord === '' && sub === 'start')) return usage;
      const id = idWord.toLowerCase();
      const eventId = id === '' || id.startsWith('event.') ? id : `event.${id}`;
      payload =
        sub === 'start'
          ? { cmd: 'event_start', eventId }
          : // R2.3: without an id the invasion ends, or the chain when no invasion runs.
            { cmd: 'event_stop', ...(eventId !== '' && { eventId }) };
      break;
    }
    case 'xp': {
      usage = gmEventUsage('xp');
      const word = args.toLocaleLowerCase('cs');
      if (XP_OFF_WORDS.has(word)) {
        payload = { cmd: 'event_xp', factor: null };
        break;
      }
      if (!XP_FACTOR.test(word)) return usage;
      payload = { cmd: 'event_xp', factor: Number(word.replace(',', '.')) };
      break;
    }
    default:
      // `/gm event` alone or an unknown sub-command: show how to start one.
      return gmEventUsage('start');
  }
  const parsed = GmCommandSchema.safeParse(payload);
  return parsed.success ? { kind: 'gm', payload: parsed.data } : usage;
}

/** M4.15 `/gm super` words (compared without diacritics) -> switch. */
const SUPER_WORDS: Readonly<Record<string, SuperSwitch | 'all'>> = {
  rychlost: 'speed',
  speed: 'speed',
  zdravi: 'health',
  health: 'health',
  rana: 'oneHit',
  hit: 'oneHit',
  vse: 'all',
  all: 'all',
};
const ON_OFF_WORDS: Readonly<Record<string, boolean>> = {
  on: true,
  zap: true,
  zapnout: true,
  off: false,
  vyp: false,
  vypnout: false,
};

/** `/gm super <switch> [on|off]` or `/gm super <on|off>` (the part after `/gm super`). */
export function parseGmSuperCommand(rest: string): ChatIntent {
  const usage: ChatIntent = {
    kind: 'notice',
    i18nKey: 'ui.gm.usage',
    usageKey: 'ui.gm.help_super',
  };
  const plain = rest
    .normalize('NFD')
    .replace(/\p{M}+/gu, '')
    .toLocaleLowerCase('cs')
    .trim();
  const [first = '', second, ...more] = plain.split(/\s+/u);
  if (more.length > 0) return usage;
  const onOff = (word: string) => (Object.hasOwn(ON_OFF_WORDS, word) ? ON_OFF_WORDS[word] : null);
  if (second === undefined) {
    const all = onOff(first);
    if (all !== null && all !== undefined) return { kind: 'gm_super', target: 'all', on: all };
  }
  const target = Object.hasOwn(SUPER_WORDS, first) ? SUPER_WORDS[first] : undefined;
  if (!target) return usage;
  if (second === undefined) return { kind: 'gm_super', target, on: null };
  const on = onOff(second);
  return on === null || on === undefined ? usage : { kind: 'gm_super', target, on };
}
