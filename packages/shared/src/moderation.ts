/**
 * M4.7 chat text rules shared by the server (chat service: refuse, rewrite, spam key) and the
 * client (optional profanity masking), docs/milestones/M4.7.md §6.2, ADR 0023 §4. Pure functions,
 * no I/O, deterministic. The word lists and leet map come from content/moderation.yaml
 * (`ChatFilter`); every number from `ChatRules`.
 *
 * CONTRACT: names, signatures and the semantics documented here are final (designer); bodies by
 * writer W1 (tests: `moderation.test.ts`, real word lists: apps/server/test/chat-filter-content.test.ts).
 *
 * Tokenisation and normalisation:
 * 1. A token is a maximal run of "token characters": Unicode letters, decimal digits, combining
 *    marks (so a decomposed "á" stays inside its word) and the keys of `filter.leet` (e.g.
 *    `0 1 3 4 5 7 8 @ $ ! +`). Everything else separates tokens. Leet keys that are neither
 *    letters nor digits are dropped from the END of a token ("Ahoj!!!" -> "Ahoj", but "$h1t" and
 *    "sh!t" keep theirs), so ordinary punctuation never changes a word. Tokens that normalise to
 *    an empty string (e.g. "2", "!!!") are dropped.
 * 2. Normalising a token: NFD, drop combining marks (`\p{M}`), lower-case (`cs` locale), map each
 *    leet character to its letter, drop remaining digits. `plain` = runs of one letter longer
 *    than 2 cut to 2 ("fuuuck" -> "fuuck"); `collapsed` = every run cut to 1 ("fuuck" -> "fuck").
 * 3. Spaced-out words: three or more consecutive tokens of exactly one normalised letter are
 *    joined into one token spanning from the first to the last ("k u r v a" -> "kurva").
 * 4. A token whose `plain` or `collapsed` equals an entry of `filter.allow` never matches.
 *    Otherwise it matches an entry `w` when `plain === w || collapsed === w`, or, for `w*`, when
 *    `plain` or `collapsed` starts with the stem `w`.
 * Links: `http://`, `https://`, `www.` anywhere (case-insensitive), or a bare `name.tld` where
 * `tld` is in `filter.links.tlds` (`/(?<![\p{L}\p{N}])[\p{L}\p{N}-]+\.(tld1|tld2…)(?![\p{L}\p{N}])/iu`);
 * dot look-alikes (`。．｡﹒․`) count as dots.
 * Input: texts that passed the wire normalisation (`normalizePlainText` in @ronnage/protocol:
 * NFKC, no invisible format characters, at most 3 combining marks in a row). Look-alike letters
 * of other scripts (Cyrillic "а", Greek "ο", …) are mapped through `filter.leet`.
 */
import type { ChatFilter } from '@ronnage/content-schema';

/** One token of a chat text with its normalised forms and its UTF-16 span in the original text. */
export interface ChatToken {
  /** Normalised, runs > 2 cut to 2. */
  plain: string;
  /** Normalised, every run cut to 1. */
  collapsed: string;
  /** Start index (inclusive) in the original text. */
  start: number;
  /** End index (exclusive) in the original text. */
  end: number;
}

/**
 * The part of the filter the client needs for its optional masking (M4.7 §5.3): the build bakes
 * only this (`__CHAT_FILTER__`), never `blocked` and `links`, which only the server checks.
 */
export type ChatMaskFilter = Pick<ChatFilter, 'leet' | 'profanity' | 'allow'>;

/** Projects a filter to the masking part (vite.config.ts bakes the result into the client). */
export function chatMaskFilterOf(filter: ChatMaskFilter): ChatMaskFilter {
  return { leet: filter.leet, profanity: filter.profanity, allow: filter.allow };
}

/** Why the server refuses a text (maps to `chat_rejected` reasons of the same name). */
export type ChatTextVerdict = { ok: true } | { ok: false; reason: 'blocked_word' | 'link' };

/** Letters, decimal digits and combining marks are always token characters (rule 1). */
const WORD_CHAR = /^[\p{L}\p{Nd}\p{M}]$/u;
/** Letters and digits (a leet key that is neither is a "symbol" and never ends a token). */
const ALNUM_CHAR = /^[\p{L}\p{N}]$/u;
const COMBINING_MARKS = /\p{M}/gu;
const MARK_CHAR = /^\p{M}$/u;
const DECIMAL_DIGIT = /^\p{Nd}$/u;
/** Spaced-out words need at least this many single-letter tokens in a row (rule 3). */
const MIN_SPACED_LETTERS = 3;

/** Cuts every run of one code point longer than `max` to `max` code points. */
function cutRuns(text: string, max: number): string {
  let out = '';
  let previous = '';
  let run = 0;
  for (const ch of text) {
    run = ch === previous ? run + 1 : 1;
    previous = ch;
    if (run <= max) out += ch;
  }
  return out;
}

/** Normalised letters of a raw token: lower case (cs), no diacritics, leet mapped, no digits. */
function normalizeLetters(raw: string, leet: ChatFilter['leet']): string {
  const folded = raw.toLocaleLowerCase('cs').normalize('NFD').replace(COMBINING_MARKS, '');
  let out = '';
  for (const ch of folded) {
    const mapped = Object.hasOwn(leet, ch) ? leet[ch] : undefined;
    if (mapped !== undefined) out += mapped;
    else if (!DECIMAL_DIGIT.test(ch)) out += ch;
  }
  return out;
}

/** Normalised forms of one raw token (rule 2). */
export function normalizeChatToken(
  raw: string,
  leet: ChatFilter['leet'],
): { plain: string; collapsed: string } {
  const letters = normalizeLetters(raw, leet);
  return { plain: cutRuns(letters, 2), collapsed: cutRuns(letters, 1) };
}

const codePointCount = (text: string): number => [...text].length;

/** Tokens of `text` (rules 1–3), in order. */
export function tokenizeChat(text: string, filter: Pick<ChatFilter, 'leet'>): ChatToken[] {
  const { leet } = filter;
  const isTokenChar = (ch: string) => WORD_CHAR.test(ch) || Object.hasOwn(leet, ch);
  const isSymbol = (ch: string) => !ALNUM_CHAR.test(ch) && !MARK_CHAR.test(ch);

  // Rule 1: raw runs of token characters, trailing leet symbols dropped.
  const raws: Array<{ raw: string; start: number; end: number }> = [];
  let start = -1;
  let index = 0;
  const flush = (end: number) => {
    if (start < 0) return;
    let chars = [...text.slice(start, end)];
    while (chars.length > 0 && isSymbol(chars[chars.length - 1]!)) chars = chars.slice(0, -1);
    if (chars.length > 0) {
      const raw = chars.join('');
      raws.push({ raw, start, end: start + raw.length });
    }
    start = -1;
  };
  for (const ch of text) {
    if (isTokenChar(ch)) {
      if (start < 0) start = index;
    } else {
      flush(index);
    }
    index += ch.length;
  }
  flush(index);

  // Rule 2: normalised forms; tokens without letters are dropped.
  const normalised: ChatToken[] = [];
  for (const { raw, start: s, end } of raws) {
    const letters = normalizeLetters(raw, leet);
    if (letters.length === 0) continue;
    normalised.push({ plain: cutRuns(letters, 2), collapsed: cutRuns(letters, 1), start: s, end });
  }

  // Rule 3: three or more single-letter tokens in a row form one spaced-out word.
  const tokens: ChatToken[] = [];
  let i = 0;
  while (i < normalised.length) {
    let j = i;
    while (j < normalised.length && codePointCount(normalised[j]!.plain) === 1) j++;
    if (j - i >= MIN_SPACED_LETTERS) {
      const letters = normalised
        .slice(i, j)
        .map((t) => t.plain)
        .join('');
      tokens.push({
        plain: cutRuns(letters, 2),
        collapsed: cutRuns(letters, 1),
        start: normalised[i]!.start,
        end: normalised[j - 1]!.end,
      });
      i = j;
    } else {
      tokens.push(normalised[i]!);
      i++;
    }
  }
  return tokens;
}

/** True when a token matches one entry of `list` and is not allowed (rule 4). */
export function tokenMatches(
  token: Pick<ChatToken, 'plain' | 'collapsed'>,
  list: readonly string[],
  allow: readonly string[],
): boolean {
  const { plain, collapsed } = token;
  if (allow.includes(plain) || allow.includes(collapsed)) return false;
  for (const entry of list) {
    if (entry.endsWith('*')) {
      const stem = entry.slice(0, -1);
      if (stem.length > 0 && (plain.startsWith(stem) || collapsed.startsWith(stem))) return true;
    } else if (plain === entry || collapsed === entry) {
      return true;
    }
  }
  return false;
}

const SCHEME_OR_WWW = /https?:\/\/|www\./iu;
const TLD_SAFE = /^[a-z0-9]+$/;
const bareAddressCache = new WeakMap<readonly string[], RegExp | null>();

/** `name.tld` for the configured TLDs (compiled once per list). */
function bareAddressPattern(tlds: readonly string[]): RegExp | null {
  const cached = bareAddressCache.get(tlds);
  if (cached !== undefined) return cached;
  const safe = tlds.filter((tld) => TLD_SAFE.test(tld));
  const pattern =
    safe.length === 0
      ? null
      : new RegExp(
          `(?<![\\p{L}\\p{N}])[\\p{L}\\p{N}-]+\\.(?:${safe.join('|')})(?![\\p{L}\\p{N}])`,
          'iu',
        );
  bareAddressCache.set(tlds, pattern);
  return pattern;
}

/**
 * Dots that read as "." in an address but are other code points (ideographic and halfwidth
 * ideographic full stop, fullwidth and small full stop, one-dot leader). The wire normalisation
 * (NFKC, `normalizePlainText` in @ronnage/protocol) already folds most of them; this also covers
 * the ideographic full stop, which NFKC keeps.
 */
const DOT_LOOKALIKES = /[\u3002\uFF61\uFF0E\uFE52\u2024]/gu;

/** True when the text contains a web address (see header). */
export function containsLink(text: string, links: ChatFilter['links']): boolean {
  const dotted = text.replace(DOT_LOOKALIKES, '.');
  if (SCHEME_OR_WWW.test(dotted)) return true;
  return bareAddressPattern(links.tlds)?.test(dotted) ?? false;
}

/**
 * Server check of a filtered text: a `filter.blocked` token -> `blocked_word`; else a link while
 * `filter.links.block` -> `link`; else ok. `profanity` never refuses.
 */
export function checkChatText(text: string, filter: ChatFilter): ChatTextVerdict {
  for (const token of tokenizeChat(text, filter)) {
    if (tokenMatches(token, filter.blocked, filter.allow)) {
      return { ok: false, reason: 'blocked_word' };
    }
  }
  if (filter.links.block && containsLink(text, filter.links)) return { ok: false, reason: 'link' };
  return { ok: true };
}

/** Spans of `filter.profanity` tokens (merged, ascending) for masking. */
export function findProfanitySpans(
  text: string,
  filter: ChatMaskFilter,
): Array<{ start: number; end: number }> {
  const spans: Array<{ start: number; end: number }> = [];
  for (const token of tokenizeChat(text, filter)) {
    if (!tokenMatches(token, filter.profanity, filter.allow)) continue;
    const last = spans[spans.length - 1];
    if (last && token.start <= last.end) last.end = Math.max(last.end, token.end);
    else spans.push({ start: token.start, end: token.end });
  }
  return spans;
}

/**
 * Client masking: every code point inside a profanity span becomes `mask` (default `•`), so the
 * length stays recognisable. Pure; the client renders the result via `textContent`.
 */
export function maskProfanity(text: string, filter: ChatMaskFilter, mask = '•'): string {
  const spans = findProfanitySpans(text, filter);
  if (spans.length === 0) return text;
  let out = '';
  let index = 0;
  let span = 0;
  for (const ch of text) {
    while (span < spans.length && index >= spans[span]!.end) span++;
    const current = spans[span];
    out += current && index >= current.start && index < current.end ? mask : ch;
    index += ch.length;
  }
  return out;
}

/**
 * Server rewrite before delivery: runs of the same code point longer than `max` are cut to `max`
 * (`moderation.chat.max_repeated_chars`).
 */
export function collapseRepeatedChars(text: string, max: number): string {
  return cutRuns(text, Math.max(1, Math.floor(max)));
}

/**
 * Key for the repeated-message check (`moderation.chat.repeat`): the `collapsed` forms of all
 * tokens joined by one space ("Ahoj!!!  AHOJ" and "ahoj ahoj" give the same key); a text without
 * tokens uses its trimmed lower-case form.
 */
export function chatSpamKey(text: string, filter: ChatFilter): string {
  const tokens = tokenizeChat(text, filter);
  if (tokens.length === 0) return text.trim().toLocaleLowerCase('cs');
  return tokens.map((t) => t.collapsed).join(' ');
}
