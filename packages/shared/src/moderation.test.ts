/**
 * M4.7 chat text rules (docs/milestones/M4.7.md §6.2) against small inline filters. The real word
 * lists of content/moderation.yaml are tested in apps/server/test/chat-filter-content.test.ts
 * (the shared package has no YAML loader).
 */
import type { ChatFilter } from '@ronnage/content-schema';
import { describe, expect, it } from 'vitest';
import {
  chatSpamKey,
  checkChatText,
  collapseRepeatedChars,
  containsLink,
  findProfanitySpans,
  maskProfanity,
  normalizeChatToken,
  tokenizeChat,
  tokenMatches,
} from './moderation';

const LEET: ChatFilter['leet'] = {
  '0': 'o',
  '1': 'i',
  '3': 'e',
  '4': 'a',
  '5': 's',
  '7': 't',
  '8': 'b',
  '@': 'a',
  $: 's',
  '!': 'i',
  '+': 't',
};

const FILTER: ChatFilter = {
  leet: LEET,
  blocked: ['zlobr*', 'kys'],
  profanity: ['kurv*', 'fuck*', 'shit*', 'kokot*', 'hovno', 'ashole*'],
  allow: ['shiitake', 'shitake'],
  links: { block: true, tlds: ['cz', 'com', 'net', 'org'] },
};

const words = (text: string, filter = FILTER) => tokenizeChat(text, filter).map((t) => t.plain);

describe('normalizeChatToken', () => {
  it('lower-cases, removes diacritics, maps leet and drops other digits', () => {
    expect(normalizeChatToken('Kurvá', LEET)).toEqual({ plain: 'kurva', collapsed: 'kurva' });
    expect(normalizeChatToken('ŽLUŤOUČKÝ', LEET)).toEqual({
      plain: 'zlutoucky',
      collapsed: 'zlutoucky',
    });
    expect(normalizeChatToken('k0k0t', LEET).plain).toBe('kokot');
    expect(normalizeChatToken('$h1+', LEET).plain).toBe('shit');
    expect(normalizeChatToken('lvl2', LEET).plain).toBe('lvl');
  });

  it('cuts runs to two (plain) and to one (collapsed)', () => {
    expect(normalizeChatToken('fuuuuck', LEET)).toEqual({ plain: 'fuuck', collapsed: 'fuck' });
    expect(normalizeChatToken('shiitake', LEET)).toEqual({
      plain: 'shiitake',
      collapsed: 'shitake',
    });
  });

  it('folds decomposed input and special lower-casing to the same form', () => {
    expect(normalizeChatToken('Cafe\u0301', LEET).plain).toBe('cafe');
    expect(normalizeChatToken('İ', LEET).plain).toBe('i');
  });
});

describe('tokenizeChat', () => {
  it('splits on everything that is not a letter, digit, mark or leet key', () => {
    expect(words('Ahoj, jak se máš? Já fajn.')).toEqual(['ahoj', 'jak', 'se', 'mas', 'ja', 'fajn']);
  });

  it('keeps UTF-16 spans of the original text', () => {
    const text = '😀 Kůň!';
    const [token] = tokenizeChat(text, FILTER);
    expect(token).toMatchObject({ plain: 'kun', start: 3, end: 6 });
    expect(text.slice(token!.start, token!.end)).toBe('Kůň');
  });

  it('keeps leet symbols inside and at the start of words but drops trailing ones', () => {
    expect(words('sh!t $hit ahoj!!! +++')).toEqual(['shit', 'shit', 'ahoj']);
    const [token] = tokenizeChat('Ahoj!!!', FILTER);
    expect(token).toMatchObject({ start: 0, end: 4 });
  });

  it('keeps a decomposed diacritic inside its word', () => {
    expect(words('kurva\u0301 ok')).toEqual(['kurva', 'ok']);
  });

  it('joins three or more single letters into one spaced-out word', () => {
    expect(words('k u r v a')).toEqual(['kurva']);
    expect(words('f.u.c.k off')).toEqual(['fuck', 'off']);
    const [token] = tokenizeChat('hej k-u-r-v-a', FILTER).slice(1);
    expect(token).toMatchObject({ plain: 'kurva', start: 4, end: 13 });
    // Two single letters stay separate words (Czech "a", "v", "s", "k" are real words).
    expect(words('jdu a v lese')).toEqual(['jdu', 'a', 'v', 'lese']);
  });

  it('drops tokens without letters', () => {
    expect(words('2 22 !!! 1')).toEqual(['i']);
    expect(tokenizeChat('   ', FILTER)).toEqual([]);
  });
});

describe('tokenMatches', () => {
  const list = ['kurv*', 'hovno'];
  it('matches exact entries on plain or collapsed form', () => {
    expect(tokenMatches({ plain: 'hovno', collapsed: 'hovno' }, list, [])).toBe(true);
    expect(tokenMatches({ plain: 'hovnoo', collapsed: 'hovno' }, list, [])).toBe(true);
    expect(tokenMatches({ plain: 'hovna', collapsed: 'hovna' }, list, [])).toBe(false);
  });
  it('matches prefix entries by their stem', () => {
    expect(tokenMatches({ plain: 'kurvy', collapsed: 'kurvy' }, list, [])).toBe(true);
    expect(tokenMatches({ plain: 'kuurva', collapsed: 'kurva' }, list, [])).toBe(true);
    expect(tokenMatches({ plain: 'kur', collapsed: 'kur' }, list, [])).toBe(false);
  });
  it('never matches allowed tokens', () => {
    expect(tokenMatches({ plain: 'kurvak', collapsed: 'kurvak' }, list, ['kurvak'])).toBe(false);
  });
});

describe('checkChatText', () => {
  it.each(['zlobr', 'ty Zlobře', 'zl0br', 'zzllooobbrr', 'z l o b r', 'k.y.s', 'kys!'])(
    'refuses %j as blocked_word',
    (text) => {
      expect(checkChatText(text, FILTER)).toEqual({ ok: false, reason: 'blocked_word' });
    },
  );

  it('never refuses profanity', () => {
    expect(checkChatText('kurva fuck shit', FILTER)).toEqual({ ok: true });
  });

  it('refuses links only while links.block is on', () => {
    expect(checkChatText('mrkni na priklad.cz', FILTER)).toEqual({ ok: false, reason: 'link' });
    const open = { ...FILTER, links: { ...FILTER.links, block: false } };
    expect(checkChatText('mrkni na priklad.cz', open)).toEqual({ ok: true });
  });

  it('reports a blocked word before a link', () => {
    expect(checkChatText('zlobr www.example.com', FILTER)).toEqual({
      ok: false,
      reason: 'blocked_word',
    });
  });

  it('accepts ordinary text', () => {
    expect(checkChatText('Kdo jde na vlky? Sraz u brány.', FILTER)).toEqual({ ok: true });
  });
});

describe('containsLink', () => {
  const links = FILTER.links;
  it.each([
    'https://x.cz',
    'HTTP://example',
    'www.example.com',
    'jdi na WWW.nekde',
    'priklad.cz',
    'příklad.CZ, hned',
    'moje-stranka.net/x',
    'sub.domena.org',
    'priklad\u3002cz',
    'priklad\uFF0Ecz',
    'priklad\uFF61cz',
    'www\uFE52priklad',
  ])('finds %j', (text) => expect(containsLink(text, links)).toBe(true));

  it.each(['1.5', 'a.b', 'verze 2.0', 'konec.Další věta', 'cz', 'tečka. cz', 'xcz.czech'])(
    'ignores %j',
    (text) => expect(containsLink(text, links)).toBe(false),
  );
});

describe('profanity masking', () => {
  it('finds merged, ascending spans', () => {
    expect(findProfanitySpans('ok kurva hovno', FILTER)).toEqual([
      { start: 3, end: 8 },
      { start: 9, end: 14 },
    ]);
    expect(findProfanitySpans('nic', FILTER)).toEqual([]);
  });

  it('masks every code point of a span and keeps the length in code points', () => {
    const text = 'Ty k0k0te 😀 fuuuck!';
    const masked = maskProfanity(text, FILTER);
    expect(masked).toBe('Ty •••••• 😀 ••••••!');
    expect([...masked]).toHaveLength([...text].length);
  });

  it('masks a spaced-out word including its separators', () => {
    expect(maskProfanity('hej k u r v a!', FILTER)).toBe('hej •••••••••!');
  });

  it('masks letters with diacritics and astral letters by code point', () => {
    expect(maskProfanity('KURVÁ', FILTER, '*')).toBe('*****');
    expect(maskProfanity('kurva\u0301', FILTER, '*')).toBe('******');
  });

  it('leaves allowed words and ordinary text alone', () => {
    expect(maskProfanity('Shiitake a shitake', FILTER)).toBe('Shiitake a shitake');
    expect(maskProfanity('Kurýr nese počítač', FILTER)).toBe('Kurýr nese počítač');
  });

  it('masks nothing without profanity entries', () => {
    expect(maskProfanity('kurva', { ...FILTER, profanity: [] })).toBe('kurva');
  });
});

describe('collapseRepeatedChars', () => {
  it('cuts runs of one code point longer than max', () => {
    expect(collapseRepeatedChars('jóóóóóóóó', 5)).toBe('jóóóóó');
    expect(collapseRepeatedChars('aaaaa', 5)).toBe('aaaaa');
    expect(collapseRepeatedChars('!!!!!!!!??', 3)).toBe('!!!??');
  });

  it('counts emoji as one code point each', () => {
    expect(collapseRepeatedChars('😀'.repeat(9), 5)).toBe('😀'.repeat(5));
    // Alternating code points (emoji + skin tone) never form a run.
    expect(collapseRepeatedChars('👍🏻'.repeat(7), 5)).toBe('👍🏻'.repeat(7));
  });

  it('cuts runs of combining characters by code point', () => {
    expect(collapseRepeatedChars(`a${'\u0301'.repeat(10)}`, 5)).toBe(`a${'\u0301'.repeat(5)}`);
  });

  it('is case-sensitive and leaves short runs alone', () => {
    expect(collapseRepeatedChars('AAAaaaAAA', 2)).toBe('AAaaAA');
  });
});

describe('chatSpamKey', () => {
  it('treats case, punctuation, spacing, diacritics and leet alike', () => {
    const key = chatSpamKey('ahoj ahoj', FILTER);
    expect(key).toBe('ahoj ahoj');
    for (const variant of ['Ahoj!!!  AHOJ', 'ahooooj, ahoj.', 'áhoj ahoj', '@h0j ahoj']) {
      expect(chatSpamKey(variant, FILTER)).toBe(key);
    }
    expect(chatSpamKey('ahoj ahoj ahoj', FILTER)).not.toBe(key);
  });

  it('uses the trimmed lower-case text when there are no tokens', () => {
    expect(chatSpamKey('  ?!? ', FILTER)).toBe('?!?');
    expect(chatSpamKey('😀😀', FILTER)).toBe('😀😀');
  });
});
