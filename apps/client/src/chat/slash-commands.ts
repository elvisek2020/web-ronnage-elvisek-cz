/**
 * M4.7 chat input parser (docs/milestones/M4.7.md §10.3): turns what the player typed into one
 * intent. Pure; the controller performs it (send through `ZoneConnection.send`, open the report
 * dialog, add local notices). Command words are case-insensitive; the arguments are split on the
 * first spaces. Local notices (usage, help, unknown command) are never sent to the server.
 */
import {
  CHAT_LIMITS,
  CharacterNameRefSchema,
  ChatSchema,
  GmCommandSchema,
  type ChatPayload,
  type GmCommandPayload,
} from '@ronnage/protocol';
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
};

const SAY_WORDS = new Set(['s', 'o']);
const ZONE_WORDS = new Set(['z']);
const HELP_WORDS = new Set(['help', '?', 'pomoc']);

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
  if (word === 'gm') return parseGmCommand(rest);
  return { kind: 'notice', i18nKey: 'ui.chat.unknown_command', params: { command: head } };
}

/** `/gm <command> …` (the part after `/gm`). */
export function parseGmCommand(rest: string): ChatIntent {
  const [head, args] = splitFirst(rest);
  const word = head.toLocaleLowerCase('cs');
  if (word === '' || word === 'help') return { kind: 'gm_help' };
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
