import { existsSync, readFileSync } from 'node:fs';
import { ENCOUNTER_LIMITS, type MapProp } from '@ronnage/content-schema';
import { expect, it } from 'vitest';
import { totemsOf } from '../fame/totems';
import { PICK_IDS } from './pick-ids';

/**
 * Golden list of M4.20 (docs/milestones/M4.20.md §3): which negative id belongs to what. Entities of the server are
 * positive; everything the client draws itself shares the numbers below zero (`pick-ids.ts`), and a click must find one
 * owner. Free: -923 … -926, -929 … -936, -971 … -979; -969 and -970 are the plates of the ropes over Nikdo, -961 and -962 are the plates of the things in the castle, -947 and -948 that of the companion, -945 and -946 are the plates of the lamps, -901 and -902 are the two plates of the quest objects, -911 the one of the fires of an event, -921, -922, -927 and
 * -928 those of portals and private fights, -998 and -999 those of the finds of the ebb, which are never picked. Nobody asks whose label of a waystone an id is, so the list names only the first:
 * 15 stones today, room for 99, content allows 256. Write anew: `pnpm vitest run --project client golden -u`.
 */

/** What can be picked. */
const OWNERS = [
  ['chest', PICK_IDS.chest.indexOf],
  ['totem', PICK_IDS.totem.indexOf],
  ['quest object', PICK_IDS.questObject.indexOf],
  ['fire of an event', PICK_IDS.eventFire.indexOf],
  ['portal', PICK_IDS.portal.indexOf],
  ['private fight', PICK_IDS.encounter.indexOf],
  ['lamp', PICK_IDS.lamp.indexOf],
  ['thing in the castle', PICK_IDS.castle.indexOf],
  ['rope of a trial', PICK_IDS.rope.indexOf],
  ['find of the ebb', PICK_IDS.find.indexOf],
  ['person', PICK_IDS.person.indexOf],
] as const;

it('every negative id has at most one owner, in the known ranges', async () => {
  const ranges: { owner: string; from: number; to: number }[] = [];
  for (let id = -1; id >= -2000; id--) {
    const owners = OWNERS.filter(([, indexOf]) => indexOf(id) !== null).map(([owner]) => owner);
    expect(owners.length, `id ${id}: ${owners.join(', ')}`).toBeLessThanOrEqual(1);
    const [owner] = owners;
    if (owner === undefined) continue;
    const last = ranges.at(-1);
    if (last?.owner === owner && last.to === id + 1) last.to = id;
    else ranges.push({ owner, from: id, to: id });
  }
  const lines = [
    `waystone label ${PICK_IDS.waystoneLabel.id(0)} and below, one per stone`,
    ...ranges.map(({ owner, from, to }) =>
      `${owner} ${from} … ${to === -2000 ? '' : to}`.trimEnd(),
    ),
  ];
  await expect(`${lines.join('\n')}\n`).toMatchFileSnapshot('./__golden__/pick-ids.txt');
});

it('the first id of each area is the one its index function reads back', () => {
  expect(PICK_IDS.totem.indexOf(PICK_IDS.totem.id(0))).toBe(0);
  expect(PICK_IDS.questObject.indexOf(PICK_IDS.questObject.id(0))).toBe(0);
  expect(
    PICK_IDS.questObject.indexOf(PICK_IDS.questObject.id(PICK_IDS.questObject.count - 1)),
  ).toBe(PICK_IDS.questObject.count - 1);
  expect(PICK_IDS.person.indexOf(PICK_IDS.person.id(0))).toBe(0);
});

it('no two ranges of the table meet, the labels and the plates included', () => {
  for (let id = 1; id >= -2000; id--) {
    const owners = Object.entries(PICK_IDS)
      .filter(([, { indexOf }]) => indexOf(id) !== null)
      .map(([owner]) => owner);
    expect(owners.length, `id ${id}: ${owners.join(', ')}`).toBeLessThanOrEqual(id < 0 ? 1 : 0);
  }
  for (const { id, indexOf, count } of Object.values(PICK_IDS)) {
    expect([indexOf(id(0)), indexOf(id(1)), indexOf(id(0) - 0.5)]).toEqual([0, 1, null]);
    if (Number.isFinite(count))
      expect([indexOf(id(count - 1)), indexOf(id(count))]).toEqual([count - 1, null]);
  }
});

it('has an id for as many private fights as the content may have', () => {
  expect(PICK_IDS.encounter.count).toBe(ENCOUNTER_LIMITS.maxEncounters);
});

const BUNDLE_URL = new URL('../../../../content/dist/content.bundle.json', import.meta.url);

it.skipIf(!existsSync(BUNDLE_URL))('the real zones have room for their stones and totems', () => {
  const { zones, maps } = JSON.parse(readFileSync(BUNDLE_URL, 'utf8')) as {
    zones: Record<string, { waystones?: unknown[] }>;
    maps: Record<string, { props: MapProp[] }>;
  };
  for (const { waystones = [] } of Object.values(zones))
    expect(waystones.length).toBeLessThanOrEqual(PICK_IDS.waystoneLabel.count);
  for (const { props } of Object.values(maps))
    expect(totemsOf(props).length).toBeLessThanOrEqual(PICK_IDS.totem.count);
});
