/**
 * M4.7 chat filter with the REAL word lists (content/moderation.yaml through the content
 * pipeline, docs/milestones/M4.7.md §6.2): diacritics, leetspeak, repeated letters, spaced-out
 * words, the allow list, links, and no false positives on ordinary Czech and English sentences.
 */
import { fileURLToPath } from 'node:url';
import { checkContent, formatIssues } from '@ronnage/content-build';
import type { ChatFilter } from '@ronnage/content-schema';
import {
  chatSpamKey,
  checkChatText,
  collapseRepeatedChars,
  findProfanitySpans,
  maskProfanity,
} from '@ronnage/shared';
import { normalizePlainText } from '@ronnage/protocol';
import { beforeAll, describe, expect, it } from 'vitest';

const CONTENT_DIR = fileURLToPath(new URL('../../../content', import.meta.url));

let filter: ChatFilter;
let maxRepeated: number;

beforeAll(async () => {
  const result = await checkContent(CONTENT_DIR);
  if (!result.ok) throw new Error(`content check failed:\n${formatIssues(result.issues)}`);
  const moderation = result.bundle.moderation;
  if (!moderation) throw new Error('content/moderation.yaml is missing from the bundle');
  filter = moderation.filter;
  maxRepeated = moderation.chat.max_repeated_chars;
}, 60_000);

/** What the server does before checking (collapse, then check). */
const serverCheck = (text: string) =>
  checkChatText(collapseRepeatedChars(text, maxRepeated), filter);

/** Ordinary chat lines that must pass unchanged (neither refused nor masked). */
const ORDINARY = [
  'Ahoj, kdo jde se mnou na vlky do Kotliny?',
  'Skutečně jsem to nečekal, díky moc!',
  'Můj počítač se zase sekl, chvíli počkejte.',
  'Kurýr čeká u brány, nese zásoby.',
  'Byl to dlouhý hovor, ale domluvili jsme se.',
  'Picasso by z té mapy měl radost.',
  'Na trhu mají shiitake i obyčejné houby.',
  'Sraz u ukazatele na Medové louce za pět minut.',
  'Negramotný kupec si spletl ceny.',
  'To je špic, konečně mám úroveň pět!',
  'Na cestě je retardér, zpomal.',
  'Kde najdu brod přes řeku?',
  'Pozor, za skálou číhá pavouk.',
  'Mám plný batoh, vracím se do města.',
  'Kolik zkušeností dává brouk?',
  'Hledám skupinu na jeskyni, kdo má čas?',
  'Díky za pomoc, příště to oplatím.',
  'Sorry, musel jsem odejít od klávesnice.',
  'Jdu tam.To je jasné.',
  'Domluvíme se zítra večer, ano?',
  'Ten bagr na stavbě je pořád rozbitý.',
  'Zahrajeme si ještě jednu výpravu.',
  'Nemám ponětí, kde je hospoda.',
  'Prší, takže zůstanu ve vesnici.',
  'Kotlina je nebezpečná pro nováčky.',
  'Teplota v jeskyni je nízká.',
  'Fagot a klarinet hrají v hospodě.',
  'Can you pick me up at the gate?',
  'I need to assess the damage first.',
  'Which class is best for beginners?',
  'We met a guy from Scunthorpe yesterday.',
  'Pickup at the ford in five minutes.',
  'Good game everyone, see you tomorrow.',
  'The cocktail had a strange name.',
  'Let us skip the boss this time.',
  'Version 1.5 fixed the map, a.b is not a link.',
  'Level 12 at 10:30, 3 wolves left.',
  'Hra je super :) 😀😀',
] as const;

describe('real moderation filter (content/moderation.yaml)', () => {
  it.each(ORDINARY)('lets %j through untouched', (text) => {
    expect(serverCheck(text)).toEqual({ ok: true });
    expect(findProfanitySpans(text, filter)).toEqual([]);
    expect(maskProfanity(text, filter)).toBe(text);
  });

  it('has at least 30 ordinary sentences in this test', () => {
    expect(ORDINARY.length).toBeGreaterThanOrEqual(30);
  });

  it.each([
    'Kurva, zase jsem umřel',
    'kurvá',
    'KURVA',
    'kuuuurva',
    'k u r v a',
    'k.u.r.v.a',
    'ty k0kote',
    '$h1t happens',
    'sh!t',
    'fuuuck',
    'f.u.c.k',
    'f u c k this',
    'ty debile',
    'to je hovno',
    'a$$hole',
  ])('masks profanity in %j but delivers it', (text) => {
    expect(serverCheck(text)).toEqual({ ok: true });
    const masked = maskProfanity(text, filter);
    expect(masked).not.toBe(text);
    expect(masked).toContain('•');
    expect([...masked]).toHaveLength([...text].length);
  });

  it('allows the allow-listed look-alikes', () => {
    for (const text of ['Picasso', 'shiitake', 'shitake', 'retardéry na silnici']) {
      expect(maskProfanity(text, filter)).toBe(text);
    }
  });

  it('refuses severe words in every disguise', () => {
    // The first exact entry of `blocked` (also what the E2E scenario sends).
    const exact = filter.blocked.find((entry) => !entry.endsWith('*'));
    expect(exact).toBeDefined();
    const word = exact!;
    const spaced = [...word].join(' ');
    const upper = word.toUpperCase();
    const stretched = word.replace(/(.)$/u, '$1$1$1$1');
    for (const text of [word, `ty ${upper}!`, spaced, stretched]) {
      expect(serverCheck(text)).toEqual({ ok: false, reason: 'blocked_word' });
    }
    for (const entry of filter.blocked.filter((e) => e.endsWith('*'))) {
      const stem = entry.slice(0, -1);
      expect(serverCheck(`${stem}ovi`)).toEqual({ ok: false, reason: 'blocked_word' });
    }
  });

  it('refuses web addresses', () => {
    for (const text of ['https://x.cz', 'www.example.com', 'mrkni na priklad.cz', 'kup.gg levně']) {
      expect(serverCheck(text)).toEqual({ ok: false, reason: 'link' });
    }
  });

  it('gives the same spam key to trivial variants', () => {
    expect(chatSpamKey('Prodám meč!!!', filter)).toBe(chatSpamKey('prodam  MEC', filter));
  });
});

/**
 * Disguises that only work below the filter's level (security review of M4.7): the server checks
 * texts after the wire normalisation (`normalizePlainText` in the chat schema), so invisible
 * characters, fullwidth forms, look-alike letters of other scripts and look-alike dots are seen
 * through.
 */
describe('real moderation filter after the wire normalisation', () => {
  /** Schema (normalise) -> server (collapse runs) -> check, like ChatService. */
  const wireCheck = (text: string) => serverCheck(normalizePlainText(text));
  const blockedWords = () =>
    filter.blocked.map((w) => w.replace(/\*$/, '')).filter((w) => w.length >= 4);
  const middle = (w: string) => Math.floor(w.length / 2);
  const CYRILLIC: Record<string, string> = {
    a: 'а',
    e: 'е',
    o: 'о',
    c: 'с',
    p: 'р',
    x: 'х',
    y: 'у',
    k: 'к',
    i: 'і',
    h: 'н',
    t: 'т',
  };
  const toFullwidth = (w: string) =>
    [...w].map((ch) => String.fromCodePoint(ch.codePointAt(0)! + 0xfee0)).join('');

  it('sees through invisible characters inside a word', () => {
    for (const word of blockedWords()) {
      for (const invisible of ['\u200B', '\u2060', '\u00AD', '\uFEFF', '\u200D']) {
        const split = word.slice(0, middle(word)) + invisible + word.slice(middle(word));
        expect(wireCheck(`ty ${split}`), JSON.stringify(split)).toEqual({
          ok: false,
          reason: 'blocked_word',
        });
      }
    }
  });

  it('sees through fullwidth forms and look-alike letters of other scripts', () => {
    for (const word of blockedWords()) {
      expect(wireCheck(toFullwidth(word)), word).toEqual({ ok: false, reason: 'blocked_word' });
      const mixed = [...word].map((ch) => CYRILLIC[ch] ?? ch).join('');
      if (mixed !== word) {
        expect(wireCheck(mixed), mixed).toEqual({ ok: false, reason: 'blocked_word' });
      }
    }
    expect(findProfanitySpans(normalizePlainText('kurvа'), filter)).toHaveLength(1);
  });

  it('sees through look-alike dots and invisible characters in addresses', () => {
    for (const text of [
      'example\uFF0Ecom',
      'example\u3002com',
      'example\uFF61com',
      'example\u200B.com',
      'ｗｗｗ.example.org',
    ]) {
      expect(wireCheck(text), JSON.stringify(text)).toEqual({ ok: false, reason: 'link' });
    }
  });

  it('gives an invisible-split text the spam key of the plain one', () => {
    expect(chatSpamKey(normalizePlainText('ah\u200Boj'), filter)).toBe(chatSpamKey('ahoj', filter));
  });

  it('keeps ordinary sentences unchanged', () => {
    for (const text of ORDINARY) {
      expect(normalizePlainText(text)).toBe(text);
      expect(wireCheck(text), text).toEqual({ ok: true });
    }
  });
});
