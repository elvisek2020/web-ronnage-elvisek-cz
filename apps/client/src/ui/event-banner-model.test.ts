/// <reference types="node" />
import { readFileSync } from 'node:fs';
import {
  EVENT_GM_REJECT_REASONS,
  EVENT_GM_SUCCESS_KEYS,
  EVENT_GM_XP_OFF_KEY,
  EVENT_PROTOCOL_I18N_KEYS,
  type EventStateMessage,
} from '@ronnage/protocol';
import { describe, expect, it } from 'vitest';
import { journalOfEventReward } from '../chat/journal';
import { eventRewardText } from '../events/event-reward';
import type { EventEntry } from '../events/event-store';
import { createTranslator } from '../i18n/translator';
import { TEST_ITEM_CATALOG } from '../inventory/item-catalog';
import {
  EVENT_UI_KEYS,
  EVENT_URGENT_MS,
  eventBannerView,
  formatClock,
  xpBoostBadgeView,
  type EventText,
} from './event-banner-model';

/**
 * Scalars of content/i18n/cs.yaml by flattened key (nested maps by indentation, dotted top-level
 * blocks prefix their children; single-quoted values unquoted), as in maintenance-model.test.ts.
 */
function catalog(): Record<string, string> {
  const source = readFileSync(new URL('../../../../content/i18n/cs.yaml', import.meta.url), 'utf8');
  const out: Record<string, string> = {};
  const stack: Array<{ indent: number; key: string }> = [];
  for (const line of source.split('\n')) {
    const match = /^(\s*)([A-Za-z0-9_.]+):(.*)$/.exec(line);
    if (!match || line.trimStart().startsWith('#')) continue;
    const indent = match[1]?.length ?? 0;
    while (stack.length > 0 && (stack.at(-1)?.indent ?? 0) >= indent) stack.pop();
    const parent = stack.at(-1)?.key;
    const path = parent ? `${parent}.${match[2] ?? ''}` : (match[2] ?? '');
    const raw = (match[3] ?? '').trim();
    if (raw === '') {
      stack.push({ indent, key: path });
      continue;
    }
    out[path] =
      raw.startsWith("'") && raw.endsWith("'") ? raw.slice(1, -1).replaceAll("''", "'") : raw;
  }
  return out;
}

function requiredKeys(): string[] {
  const source = readFileSync(
    new URL('../../../../tools/content-build/src/events-i18n-keys.ts', import.meta.url),
    'utf8',
  );
  return [...source.matchAll(/'(ui\.events\.[a-z_]+)'/g)].map((match) => match[1] ?? '');
}

const cs = catalog();
const t = createTranslator('cs', cs);
const text = (value: EventText) => t(value.key, value.params);

const entry = (patch: Partial<EventStateMessage>, receivedAtMs = 0): EventEntry => ({
  state: {
    id: 'event.ashen_raid',
    kind: 'invasion',
    nameKey: 'event.ashen_raid.name',
    phase: 'running',
    wave: 2,
    waves: 3,
    mobsLeft: 4,
    remainingMs: 422_000,
    ...patch,
  },
  receivedAtMs,
});

describe('formatClock', () => {
  it('formats m:ss, rounds seconds up and switches to h:mm:ss', () => {
    expect(formatClock(0)).toBe('0:00');
    expect(formatClock(1)).toBe('0:01');
    expect(formatClock(59_001)).toBe('1:00');
    expect(formatClock(422_000)).toBe('7:02');
    expect(formatClock(600_000)).toBe('10:00');
    expect(formatClock(3_725_000)).toBe('1:02:05');
    expect(formatClock(-5)).toBe('0:00');
  });
});

describe('eventBannerView', () => {
  it('is hidden without an invasion, for ended and for a boost entry', () => {
    expect(eventBannerView(null, null, 0)).toBeNull();
    expect(eventBannerView(entry({ phase: 'ended', outcome: 'stopped' }), null, 0)).toBeNull();
    expect(
      eventBannerView(
        entry({ id: 'xp_boost', kind: 'xp_boost', nameKey: 'event.xp_boost.name', xpFactor: 2 }),
        null,
        0,
      ),
    ).toBeNull();
  });

  it('counts down to the first wave while announced', () => {
    const view = eventBannerView(
      entry({ phase: 'announced', wave: 0, mobsLeft: undefined, remainingMs: 60_000 }, 1000),
      null,
      21_000,
    );
    expect(view?.state).toBe('announced');
    expect(view?.ticks).toBe(true);
    expect(view?.contribution).toBeNull();
    expect(text(view!.title)).toBe('Popelavý nájezd');
    expect(view?.parts.map(text)).toEqual(['Začátek za 0:40']);
  });

  it('shows wave, mobs left, time left and the own share while running', () => {
    const view = eventBannerView(
      entry({}, 0),
      { id: 'event.ashen_raid', share: 0.123, eligible: true },
      2000,
    );
    expect(view?.state).toBe('running');
    expect(view?.parts.map(text)).toEqual(['Vlna 2/3', 'Zbývají 4 útočníci', 'Zbývá 7:00']);
    expect(view?.contribution?.pct).toBe(12.3);
    // ICU percent in Czech: non-breaking space before the sign.
    expect(text(view!.contribution!.text)).toMatch(/^Tvůj podíl: 12\s%$/u);
    expect(text(view!.contribution!.note)).toBe('Na odměnu máš nárok.');
    expect(view?.urgent).toBe(false);

    const late = eventBannerView(
      entry({ mobsLeft: 1 }, 0),
      { id: 'event.ashen_raid', share: 0.004, eligible: false },
      422_000 - EVENT_URGENT_MS,
    );
    expect(late?.urgent).toBe(true);
    expect(late?.parts.map(text)).toContain('Zbývá 1 útočník');
    expect(late?.contribution?.eligible).toBe(false);
    expect(text(late!.contribution!.note)).toBe('Pro odměnu se zapoj víc do boje.');
    expect(t(EVENT_UI_KEYS.bannerMobsLeft, { count: 7 })).toBe('Zbývá 7 útočníků');
  });

  it('shows the result and keeps the final share on success only', () => {
    const progress = { id: 'event.ashen_raid', share: 0.5, eligible: true };
    const success = eventBannerView(entry({ phase: 'success', outcome: 'success' }), progress, 0);
    expect(success?.state).toBe('success');
    expect(success?.ticks).toBe(false);
    expect(success?.parts.map(text)).toEqual(['Město je ubráněné!']);
    expect(success?.contribution?.pct).toBe(50);
    const failure = eventBannerView(entry({ phase: 'failure', outcome: 'failure' }), progress, 0);
    expect(failure?.state).toBe('failure');
    expect(failure?.contribution).toBeNull();
    expect(failure?.parts.map(text)).toEqual(['Útok se odrazit nepodařilo.']);
  });

  it('omits parts the server did not send', () => {
    const view = eventBannerView(
      entry({ wave: undefined, mobsLeft: undefined, remainingMs: undefined }),
      null,
      0,
    );
    expect(view?.parts).toEqual([]);
    expect(view?.ticks).toBe(false);
  });
});

describe('xpBoostBadgeView', () => {
  const boost = (patch: Partial<EventStateMessage>, receivedAtMs = 0): EventEntry =>
    entry(
      {
        id: 'xp_boost',
        kind: 'xp_boost',
        nameKey: 'event.xp_boost.name',
        wave: undefined,
        waves: undefined,
        mobsLeft: undefined,
        xpFactor: 2,
        xpSource: 'schedule',
        ...patch,
      },
      receivedAtMs,
    );

  it('shows the factor, the end time and the manual source', () => {
    const view = xpBoostBadgeView(boost({ remainingMs: 3_600_000 }, 1_000));
    expect(text(view!.text)).toBe('XP ×2');
    expect(view?.title.map((line) => line.key)).toEqual([
      EVENT_UI_KEYS.xpBadgeTitle,
      EVENT_UI_KEYS.xpBadgeUntil,
    ]);
    expect(view?.title[1]?.params).toEqual({ at: 3_601_000 });
    const manual = xpBoostBadgeView(
      boost({ xpFactor: 1.5, xpSource: 'manual', remainingMs: undefined }),
    );
    expect(text(manual!.text)).toBe('XP ×1,5');
    expect(manual?.title.map(text)).toEqual([
      'Zkušenosti z boje jsou zvýšené: ×1,5',
      'Zapnuto správou hry',
    ]);
  });

  it('is hidden at factor 1, ended or for an invasion', () => {
    expect(xpBoostBadgeView(null)).toBeNull();
    expect(xpBoostBadgeView(boost({ xpFactor: 1 }))).toBeNull();
    expect(xpBoostBadgeView(boost({ phase: 'ended', xpFactor: undefined }))).toBeNull();
    expect(xpBoostBadgeView(entry({}))).toBeNull();
  });
});

describe('reward texts (cs.yaml)', () => {
  it('renders XP and SP with Czech plurals, money and items', () => {
    const reward = {
      id: 'event.ashen_raid',
      nameKey: 'event.ashen_raid.name',
      xp: 300,
      sp: 30,
      currency: 120,
      items: [{ itemId: 'item.test_draught', qty: 2 }],
    };
    const view = eventRewardText(reward, TEST_ITEM_CATALOG, t);
    expect(view.title).toBe('Odměna za obranu města');
    expect(view.name).toBe('Popelavý nájezd');
    expect(view.parts[0]).toBe('+300 zkušeností, +30 bodů dovedností');
    expect(view.parts[2]).toMatch(/^2× /);
    expect(view.forfeited).toBeNull();
    expect(t(EVENT_UI_KEYS.rewardXp, { xp: 1, sp: 0 })).toBe('+1 zkušenost');
    expect(t(EVENT_UI_KEYS.rewardXp, { xp: 3, sp: 2 })).toBe('+3 zkušenosti, +2 body dovedností');
    const [line] = journalOfEventReward(reward, TEST_ITEM_CATALOG, t);
    expect(t(line!.i18nKey, line!.params)).toMatch(
      /^Odměna za událost Popelavý nájezd: \+300 zkušeností, \+30 bodů dovedností, /,
    );
  });
});

describe('i18n (M5.1)', () => {
  it('uses exactly the required ui.events keys, all present and renderable in cs.yaml', () => {
    expect(new Set(Object.values(EVENT_UI_KEYS))).toEqual(new Set(requiredKeys()));
    const params = { time: '1:00', wave: 1, waves: 3, count: 2, share: 0.5, xp: 5, sp: 1, at: 0 };
    for (const key of Object.values(EVENT_UI_KEYS)) {
      expect(cs[key], key).toBeTypeOf('string');
      expect(
        t(key, { ...params, factor: 2, name: 'X', details: 'Y', item: 'Z', qty: 2 }),
        key,
      ).not.toBe(key);
    }
  });

  it('has every server and GM key of the events (protocol lists)', () => {
    const keys = [
      ...EVENT_PROTOCOL_I18N_KEYS,
      ...Object.values(EVENT_GM_SUCCESS_KEYS),
      EVENT_GM_XP_OFF_KEY,
      ...Object.values(EVENT_GM_REJECT_REASONS).map((reason) => reason.i18nKey),
      'ui.gm.help_event_start',
      'ui.gm.help_event_stop',
      'ui.gm.help_event_xp',
    ];
    for (const key of keys) {
      expect(cs[key], key).toBeTypeOf('string');
      const rendered = t(key, {
        name: 'Popelavý nájezd',
        event: 'Popelavý nájezd',
        seconds: 60,
        wave: 2,
        waves: 3,
        factor: 2,
        max: 3,
      });
      expect(rendered, key).not.toBe(key);
    }
    expect(t('notice.event.announced', { name: 'Popelavý nájezd', seconds: 3 })).toContain(
      '3 sekundy',
    );
    expect(t('notice.event.xp_boost_on', { factor: 1.5 })).toContain('×1,5');
  });
});
