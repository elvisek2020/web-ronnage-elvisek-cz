/**
 * M6.3 (docs/milestones/M6.3.md §8.3): the content of the coast, release R1. content-build refuses a
 * person without texts, but says nothing about a text nobody uses: every id of `cs.coast.yaml` must
 * belong to something in the bundle, and no text may name land that is not open yet (release R2).
 */
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import type { ContentBundle } from '@ronnage/content-schema';
import { beforeAll, describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { checkContent, formatIssues } from './index';
import { textsOfContract, textsOfQuest } from './quest-texts';

const REAL_CONTENT = resolve(import.meta.dirname, '../../../content');
const ZONE_ID = 'zone.greenhollow';
/** Everything south of the old rim belongs to the coast. */
const COAST_Z = 1024;
/** Places of release R2 (bible 17.1): mountains until then. */
const CLOSED_LAND =
  /slanisk|solničk|solnick|vraní(?:ch)? útes|vraní kruh|podmajáč|olšový průlaz|popelný průsmyk|bludic/i;
const PEOPLE = [
  'alchemist_stela',
  'armourer_marketa',
  'boatman_ondra',
  'captain_vendula',
  'farmer_vojta',
  'fishmonger_alois',
  'harbormaster_vavrinec',
  'innkeeper_matous',
  'keeper_prokop',
  'mayor_ctirad',
  'priestess_judita',
  'smith_krystof',
  'trader_nela',
];

/**
 * The exception to the rule of the default camera (docs/milestones/M6.3.md §17.5): these two greet whoever
 * arrives, and everybody arrives from here (the passage of the north gate, the road from the town).
 */
const FACES_THE_WAY_IN: Readonly<Record<string, { x: number; z: number }>> = {
  'npc.captain_vendula': { x: 520, z: 1231 },
  'npc.keeper_prokop': { x: 700, z: 1405 },
};

let bundle: ContentBundle;
/** Flat texts of cs.coast.yaml. */
let texts: Map<string, string>;

function flatten(value: unknown, path: string[], into: Map<string, string>): void {
  if (typeof value === 'string') into.set(path.join('.'), value);
  else if (value && typeof value === 'object') {
    for (const [key, below] of Object.entries(value)) flatten(below, [...path, key], into);
  }
}

beforeAll(async () => {
  const result = await checkContent(REAL_CONTENT);
  if (!result.ok) throw new Error(formatIssues(result.issues));
  bundle = result.bundle;
  texts = new Map();
  flatten(parse(await readFile(resolve(REAL_CONTENT, 'i18n/cs.coast.yaml'), 'utf8')), [], texts);
}, 60_000);

describe('texts of the coast', () => {
  it('belong to something in the content', () => {
    const quests = bundle.quests!;
    const used = new Set<string>([
      ...Object.values(bundle.mobs).map((mob) => mob.name_key),
      ...Object.values(bundle.items).map((item) => item.name_key),
      ...Object.values(bundle.shops).map((shop) => shop.name_key),
      ...Object.values(bundle.npcs).map((npc) => npc.name_key),
      ...Object.values(bundle.npcs).map((npc) => npc.role_key),
      ...Object.values(bundle.dialogues).flatMap((dialogue) =>
        Object.values(dialogue.nodes).flatMap((node) => [
          node.text_key,
          ...node.options.map((option) => option.text_key),
        ]),
      ),
      ...quests.quests.flatMap((quest) => textsOfQuest(quest).map(({ key }) => key)),
      ...quests.boards
        .flatMap((board) => board.contracts)
        .flatMap((contract) => textsOfContract(contract).map(({ key }) => key)),
      ...Object.values(bundle.zones).flatMap((zone) => [
        ...zone.areas.map((area) => area.name_key),
        ...(zone.waystones ?? []).map((stone) => stone.name_key),
      ]),
      ...Object.values(bundle.maps).flatMap((map) =>
        map.props.flatMap((prop) => prop.label_key ?? []),
      ),
    ]);
    expect(texts.size).toBeGreaterThan(130);
    expect([...texts.keys()].filter((key) => !used.has(key))).toEqual([]);
  });

  it('never name land that is still closed', () => {
    expect([...texts].filter(([, text]) => CLOSED_LAND.test(text))).toEqual([]);
    // The rule itself works.
    expect(CLOSED_LAND.test('Osada Solničky')).toBe(true);
    expect(CLOSED_LAND.test('Solná brána')).toBe(false);
  });
});

describe('people of the coast', () => {
  it('are thirteen, all with a place, a question of their own and the same rows in every node', () => {
    const placed = bundle.zones[ZONE_ID]!.npcs.filter(({ z }) => z >= COAST_Z);
    expect(placed.map(({ npc }) => npc.slice('npc.'.length)).sort()).toEqual(PEOPLE);
    for (const { npc: id } of placed) {
      const { nodes, start } = bundle.dialogues[bundle.npcs[id]!.dialogue]!;
      expect(start.at(-1)?.node, id).toBe('again');
      const questions = nodes.first!.options.filter(({ kind }) => kind === 'goto');
      expect(questions.length, id).toBe(1);
      for (const row of nodes.again!.options) expect(nodes.first!.options, id).toContainEqual(row);
    }
  });

  it('look towards the default camera (south-east), never with the back to the player', () => {
    const wrong = bundle.zones[ZONE_ID]!.npcs.filter(({ z }) => z >= COAST_Z).flatMap((npc) => {
      if (Object.hasOwn(FACES_THE_WAY_IN, npc.npc)) return [];
      const heading = Math.atan2(npc.face.x - npc.x, npc.face.z - npc.z);
      const off = Math.abs((heading * 180) / Math.PI - 45);
      return off > 65 ? [`${npc.npc}: ${off.toFixed(0)}° off`] : [];
    });
    expect(wrong).toEqual([]);
  });

  it('look at the way in where everybody comes from one side', () => {
    for (const [id, from] of Object.entries(FACES_THE_WAY_IN)) {
      const npc = bundle.zones[ZONE_ID]!.npcs.find((entry) => entry.npc === id)!;
      const looks = Math.atan2(npc.face.x - npc.x, npc.face.z - npc.z);
      const comes = Math.atan2(from.x - npc.x, from.z - npc.z);
      const off = Math.abs(Math.atan2(Math.sin(looks - comes), Math.cos(looks - comes)));
      expect((off * 180) / Math.PI, id).toBeLessThan(35);
    }
  });

  it('sell at the prices of the plan: gear a tenth dearer, potions and food as everywhere', () => {
    const own = Object.values(bundle.shops).filter(({ id }) => id.startsWith('shop.port_'));
    expect(Object.fromEntries(own.map((shop) => [shop.id, shop.price_factor]))).toEqual({
      'shop.port_armor': 1.1,
      'shop.port_fish': 1,
      'shop.port_general': 1.1,
      'shop.port_inn': 1,
      'shop.port_potions': 1,
      'shop.port_weapons': 1.1,
    });
    // Together the three gear shops hold the whole crafted tiers up to the highland one, nothing twice.
    const gear = own
      .filter((shop) => shop.price_factor > 1)
      .flatMap((shop) => shop.stock.map(({ item }) => item));
    expect(new Set(gear).size).toBe(gear.length);
    const crafted = Object.keys(bundle.items).filter((id) =>
      /^item\.(?:guild|lakeside|highland)_/.test(id),
    );
    expect([...gear].sort()).toEqual(crafted.sort());
  });

  it('heal no cheaper with a smoked fish than with the strong draught', () => {
    const goldPerHp = (id: string) => {
      const item = bundle.items[id]!;
      return item.price / (item.use as { amount: number }).amount;
    };
    expect(goldPerHp('item.smoked_fish')).toBeGreaterThan(goldPerHp('item.strong_healing_draught'));
  });
});
