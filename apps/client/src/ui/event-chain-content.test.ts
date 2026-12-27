/// <reference types="node" />
/**
 * R2.3: the banner has one sentence for every kind of step („Uhas ohně“, „Ubraň sklad“), so a new step of the content has to fit it.
 * Here every step of every shipped chain in Czech, in all forms (needs `pnpm content:build`). A line that is new here is read by a
 * person before it is written down.
 */
import { existsSync, readFileSync } from 'node:fs';
import { eventGuideOf } from '@ronnage/content-schema';
import type { EventStateMessage } from '@ronnage/protocol';
import { describe, expect, it } from 'vitest';
import { createTranslator } from '../i18n/translator';
import { chainBannerView } from './event-chain-banner';

const FILE = new URL('../../../../content/dist/content.bundle.json', import.meta.url);
const bundle = existsSync(FILE)
  ? (JSON.parse(readFileSync(FILE, 'utf8')) as {
      events?: Parameters<typeof eventGuideOf>[0];
      i18n: { cs: Record<string, string> };
    })
  : null;

describe.skipIf(!bundle)('the banner of the shipped chains', () => {
  const texts = bundle?.i18n.cs ?? {};
  const t = createTranslator('cs', texts);
  const guide = eventGuideOf(bundle?.events);
  /** Label, title and the line below, as the player reads them. */
  const reads = (id: string, step: string, over: Partial<EventStateMessage> = {}) => {
    const state: EventStateMessage = {
      ...{ id, kind: 'chain', nameKey: `${id}.name`, phase: 'running', step, need: 1, done: 0 },
      ...{ remainingMs: 300_000, ...over },
    };
    const view = chainBannerView({ state, receivedAtMs: 0 }, null, guide, 20, 0, t);
    const say = ({ key, params }: { key: string; params?: Record<string, string | number> }) =>
      t(key, params);
    return view && [say(view.label), say(view.title), view.parts.map(say).join(' · ')].join(' | ');
  };

  it('the fires: one, and three of them', () => {
    expect(reads('event.fire_drill', 'spark')).toBe(
      'Cvičný oheň | Oheň u brány | Uhas oheň · Zbývá 5:00',
    );
    expect(
      [0, 1, 2, 3].map((done) => reads('event.foreign_fire', 'smoke', { need: 3, done })),
    ).toEqual(
      [0, 1, 2, 3].map((n) => `Cizí oheň | Kouř nad cestou | Uhas ohně ${n} / 3 · Zbývá 5:00`),
    );
  });

  it('the hunt', () => {
    expect(reads('event.foreign_fire', 'trail')).toBe(
      'Cizí oheň | Po stopě | Najdi a zažeň: Popelmistr na útěku · Zbývá 5:00',
    );
  });

  it('the store: waves, how many are left, who stands there and how long until it is lost', () => {
    const store = (over: Partial<EventStateMessage>) =>
      reads('event.foreign_fire', 'store', { need: 3, wave: 1, waves: 3, ...over })?.split(
        ' | ',
      )[2];
    expect([0, 1, 2, 5].map((mobsLeft) => store({ mobsLeft }))).toEqual(
      ['Zbývá 0 útočníků', 'Zbývá 1 útočník', 'Zbývají 2 útočníci', 'Zbývá 5 útočníků'].map(
        (left) => `Ubraň sklad, vlna 1 / 3 · ${left} · Zbývá 5:00`,
      ),
    );
    expect([1, 2].map((count) => store({ threat: { count, need: 3 } }))).toEqual(
      [1, 2].map((n) => `Ubraň sklad, vlna 1 / 3 · U skladu stojí ${n} / 3 · Zbývá 5:00`),
    );
    expect(store({ threat: { count: 3, need: 3, remainingMs: 12_000 } })).toBe(
      'Sklad padne za 0:12! · Zbývá 5:00',
    );
  });

  it('the high water: lamps, a boat that waits for the sea, a track', () => {
    const line = (step: string, over: Partial<EventStateMessage> = {}) =>
      reads('event.high_water', step, over)?.split(' | ')[2];
    expect([line('lamps', { need: 3, done: 1 }), line('lamps')]).toEqual([
      'Rozsviť lucerny 1 / 3 · Zbývá 5:00',
      'Rozsviť lucernu · Zbývá 5:00',
    ]);
    const boat = (over: Partial<EventStateMessage> = {}) =>
      line('stranded', { need: 3, wave: 1, waves: 3, mobsLeft: 2, ...over });
    expect(boat()).toContain('Vydrž, dokud voda člun nezvedne');
    expect(boat({ threat: { count: 2, need: 3 } })).toContain('U člunu stojí 2 / 3');
    expect(boat({ threat: { count: 3, need: 3, remainingMs: 12_000 } })).toContain(
      'Člun odtáhnou za 0:12!',
    );
    expect(line('dragged')).toMatch(/^Jdi po stopě a zažeň: .+ · Zbývá 5:00$/);
  });

  it('no other step is shipped: whoever adds one reads its banner first', () => {
    const steps = guide.flatMap((chain) =>
      chain.steps.map(({ id, kind }) => `${chain.id} ${id} ${kind}`),
    );
    expect(steps.sort()).toEqual([
      'event.fire_drill spark douse',
      'event.foreign_fire smoke douse',
      'event.foreign_fire store defend',
      'event.foreign_fire trail hunt',
      'event.high_water dragged hunt',
      'event.high_water lamps douse',
      'event.high_water stranded defend',
    ]);
  });
});
