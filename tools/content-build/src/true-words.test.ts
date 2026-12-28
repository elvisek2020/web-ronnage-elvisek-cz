/**
 * Words that say where something is, who has it and what comes next must stay true when the world around them changes (the game was read
 * against its rules after release 20261228.0800). Each of these was wrong once.
 */
import { resolve } from 'node:path';
import type { ContentBundle } from '@ronnage/content-schema';
import { areaAt } from '@ronnage/shared';
import { beforeAll, expect, it } from 'vitest';
import { checkContent, formatIssues } from './index';

const ZONE = 'zone.greenhollow';
let bundle: ContentBundle;
const say = (key: string): string => {
  const text = bundle.i18n.cs[key];
  if (text === undefined) throw new Error(`no text ${key}`);
  return text;
};
beforeAll(async () => {
  const result = await checkContent(resolve(import.meta.dirname, '../../../content'));
  if (!result.ok) throw new Error(formatIssues(result.issues));
  bundle = result.bundle;
});

it('who falls wakes at the nearest known respawn point, so no text promises a town or its square', () => {
  expect(bundle.zones[ZONE]!.respawn_points!.length).toBeGreaterThan(1);
  for (const key of [
    ...['ui.death.hint', 'ui.death.respawn', 'ui.chat.journal_respawned'],
    'error.you_are_dead',
  ]) {
    expect(say(key), key).not.toMatch(/měst|náměst/);
  }
  expect(say('ui.death.hint')).toContain('nejbližší osadě');
});

it('the old lamp sends for a candle to where its seller stands', () => {
  const sellers = Object.values(bundle.shops)
    .filter(({ stock }) => stock.some(({ item }) => item === 'item.candle_of_second_thoughts'))
    .map(({ id }) => id);
  expect(sellers).toEqual(['shop.beacon_potions']);
  const zone = bundle.zones[ZONE]!;
  const { x, z } = zone.npcs.find(({ npc }) => npc === 'npc.alchemist_oldrich')!;
  const area = areaAt(zone.areas, x, z)!;
  expect(say(area.name_key)).toBe('Tábor u Hlásky');
  expect(say('ui.lamp.candles')).toContain('Oldřich v Táboře u Hlásky');
});

it('the smith of Kotvín does not call the arms of Jitka the best of all: Háta sells better ones', () => {
  const best = (shop: string) =>
    Math.max(...bundle.shops[shop]!.stock.map(({ item }) => bundle.items[item]?.stats?.patk ?? 0));
  expect(best('shop.ferry_chest')).toBeGreaterThan(best('shop.beacon_arms'));
  expect(say('npc_text.smith_krystof.a_price')).not.toMatch(/nejlepší|jen Jitka/);
});

it('Tonka has the left boot and looks for the right one, which is what the sea gives', () => {
  expect(say('npc_text.gatherer_tonka.pass1')).toContain('Levou. Nemáš pravou?');
  expect(say('find.other_boot.desc')).toMatch(/^Pravá.* Levou má Tonka\./);
});

it('quests that may be done in any order do not say what is left', () => {
  const quest = (id: string) => bundle.quests!.quests.find((one) => one.id === `quest.${id}`)!;
  const [left, right] = ['pearls_for_left_hand', 'pearls_for_right_hand'] as const;
  expect(quest(left).requires).toEqual(quest(right).requires);
  for (const id of [left, right]) {
    expect(say(`quest.${id}.complete`), id).not.toMatch(/prázdn|na dno/);
  }
  expect(say('quest.embers_for_head.summary')).not.toContain('Zbývá');
  // He says it also to who wears all four pieces.
  expect(say('npc_text.hermit_ignac.a_ember_open')).toContain('dokud něco zbývá');
  // Taken before or after the sea stood still.
  for (const text of ['summary', 'offer']) {
    expect(say(`quest.anchor_moved.${text}`), text).toContain('jedné noci otočila');
  }
});

it('says that the Bdělí of „Velká voda“ do not count for „Kdo nespí“, they have the same names', () => {
  const goal = bundle
    .quests!.quests.find(({ id }) => id === 'quest.who_does_not_sleep')!
    .stages[0]!.objectives.find(({ id }) => id === 'a')!;
  const wanted = goal.kind === 'kill' ? goal.mobs : [];
  const names = wanted.map((id) => say(bundle.mobs[id]!.name_key));
  for (const id of ['lamplighter', 'poler', 'salter'] as const) {
    expect(wanted).not.toContain(`mob.flood_${id}`);
    expect(names).toContain(say(bundle.mobs[`mob.flood_${id}`]!.name_key));
  }
  expect(say('quest.who_does_not_sleep.progress')).toContain('Ti z Velké vody se nepočítají');
});

it('Pan domácí is declined as a name, not as a lord', () => {
  const wrong = Object.entries(bundle.i18n.cs).filter(([, text]) => /Pánem domácím/.test(text));
  expect(wrong).toEqual([]);
});
