/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { journalOfEventReward } from '../chat/journal';
import { chainEntry, TEST_GUIDE } from '../events/chain-fixture';
import { eventRewardText } from '../events/event-reward';
import { createTranslator } from '../i18n/translator';
import { EVENT_CHAIN_KEYS, EVENT_UI_KEYS, type EventText } from './event-banner-model';
import { chainBannerView, takesPart } from './event-chain-banner';

const read = (path: string) =>
  readFileSync(new URL(`../../../../${path}`, import.meta.url), 'utf8');
/** The own texts, one level deep, and the few of the raid the banner shares. */
const own = Object.fromEntries(
  [...read('content/i18n/cs.event-chain.yaml').matchAll(/^ {2}([a-z_]+): (.*)$/gmu)].map(
    ([, key, text = '']) => [
      `ui.events.chain.${key}`,
      text.startsWith("'") ? text.slice(1, -1) : text,
    ],
  ),
);
const t = createTranslator('cs', {
  ...own,
  'ui.events.banner_time_left': 'Zbývá {time}',
  'ui.events.banner_mobs_left': '{count} útočníci',
  'mob.master.name': 'Popelmistr',
});
const line = (parts: readonly EventText[] = []) =>
  parts.map(({ key, params }) => t(key, params)).join(' · ');
const view = (
  over: Parameters<typeof chainEntry>[0],
  { level = 5, nowMs = 0, share = null as number | null } = {},
) =>
  chainBannerView(
    chainEntry(over),
    share === null ? null : { id: 'event.fire', share, eligible: share > 0.1 },
    TEST_GUIDE,
    level,
    nowMs,
    t,
  );

describe('the banner of a step (R2.3)', () => {
  it('says which chain, which step, what to do and how long', () => {
    expect(view({})).toMatchObject({
      label: { key: 'event.fire.name' },
      title: { key: 'event.fire.smoke.name' },
      state: 'running',
      ticks: true,
    });
    expect(line(view({ done: 1 }, { nowMs: 60_000 })?.parts)).toBe('Uhas ohně 1 / 3 · Zbývá 4:00');
    expect(line(view({ need: 1 })?.parts)).toBe('Uhas oheň · Zbývá 5:00');
    expect(line(view({ step: 'trail', need: 1 })?.parts)).toBe(
      'Najdi a zažeň: Popelmistr · Zbývá 5:00',
    );
    expect(line(view({ phase: 'announced', remainingMs: 45_000 })?.parts)).toBe('Začátek za 0:45');
  });

  it('tells of the waves, then of who stands at the store, then how long until it is lost', () => {
    const store = { step: 'store', wave: 2, waves: 3, mobsLeft: 3 };
    expect(line(view(store)?.parts)).toBe('Ubraň sklad, vlna 2 / 3 · 3 útočníci · Zbývá 5:00');
    expect(line(view({ ...store, wave: 0 })?.parts)).toMatch(/^Ubraň sklad · /u);
    const near = view({ ...store, threat: { count: 2, need: 3 } });
    expect(line(near?.parts)).toBe('Ubraň sklad, vlna 2 / 3 · U skladu stojí 2 / 3 · Zbývá 5:00');
    expect(near?.threat).toBeUndefined();
    const threat = { count: 3, need: 3, remainingMs: 20_000 };
    const losing = view({ ...store, threat }, { nowMs: 8_000 });
    expect(line(losing?.parts)).toBe('Sklad padne za 0:12! · Zbývá 4:52');
    expect(losing).toMatchObject({ threat: true, ticks: true });
  });

  it('shows the own part also after a lost step: it still pays', () => {
    expect(view({}, { share: 0.4 })?.contribution).toMatchObject({ pct: 40, eligible: true });
    const lost = view({ phase: 'failure' }, { share: 0.4 });
    expect(lost).toMatchObject({
      state: 'failure',
      ticks: false,
      contribution: { eligible: true },
    });
    expect(line(lost?.parts)).toBe('Tentokrát to nevyšlo.');
    expect(line(view({ phase: 'success' })?.parts)).toBe('Povedlo se!');
  });

  it('is nothing below the level, for a raid and without a step', () => {
    expect(view({}, { level: 4 })).toBeNull();
    expect(view({ kind: 'invasion' })).toBeNull();
    expect(chainBannerView(null, null, TEST_GUIDE, 5, 0, t)).toBeNull();
    // A chain this build does not know has no level either: better its name than nothing.
    expect(takesPart(TEST_GUIDE, 'event.new', 1)).toBe(true);
    expect(view({ id: 'event.new' })).toMatchObject({ title: { key: 'event.fire.name' } });
  });

  it('is urgent in the last minute', () => {
    expect(view({}, { nowMs: 239_000 })?.urgent).toBe(false);
    expect(view({}, { nowMs: 241_000 })?.urgent).toBe(true);
  });
});

describe('the reward of a step', () => {
  const reward = { nameKey: 'event.fire.name', xp: 40, sp: 0, currency: 0, items: [] };

  it('is no reward for the defence of the town, and a lost step pays for the help', () => {
    const key = (value: string) => value;
    const title = (partial: boolean, ofChain: boolean) =>
      eventRewardText(
        { id: 'event.fire', ...reward, ...(partial && { partial: true as const }) },
        null,
        key,
        ofChain,
      ).title;
    expect(title(false, false)).toBe(EVENT_UI_KEYS.rewardTitle);
    expect(title(false, true)).toBe(EVENT_CHAIN_KEYS.reward);
    expect(title(true, true)).toBe(EVENT_CHAIN_KEYS.rewardPartial);
    const lines = journalOfEventReward({ id: 'event.fire', ...reward, partial: true }, null, key);
    expect(lines[0]?.i18nKey).toBe(EVENT_CHAIN_KEYS.journalPartial);
  });
});

describe('the texts', () => {
  it('has a text for every key, and content-build asks for the same ones', () => {
    const keys = Object.values(EVENT_CHAIN_KEYS).sort();
    expect(Object.keys(own).sort()).toEqual(keys);
    const required = read('tools/content-build/src/event-chain-i18n-keys.ts');
    expect(
      [...required.matchAll(/'(ui\.events\.chain\.[a-z_]+)'/gu)].map((m) => m[1]).sort(),
    ).toEqual(keys);
  });
});

describe('two banners in the place of one (styles/events.css)', () => {
  const css = readFileSync(new URL('./styles/events.css', import.meta.url), 'utf8');

  it('keeps the reserved height, so the target frame does not move twice', () => {
    // No own value of the height of the stack for two.
    expect(css).not.toMatch(/data-event-banner='2'\][^{]*\{[^}]*--event-[a-z]+-h:/u);
    expect(css).toContain('height: calc((var(--event-banner-h) - 6px - 4px) / 2);');
    expect(css).toContain('margin-top: calc((var(--event-banner-h) - 6px + 4px) / 2);');
  });
});
