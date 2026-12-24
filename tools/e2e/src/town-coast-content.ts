/**
 * M6.4 E2E, step 8 of the scenario `town` (docs/milestones/M6.4.md §13): the constants of ./town-coast. The numbers mirror
 * content/ (town-coast.test.ts compares them).
 */
import type { Point } from './movement';

type Named = Point & { readonly name: string };

export const COAST_CONTENT = {
  level: 19,
  ctirad: { id: 'npc.mayor_ctirad', x: 505, z: 1291.5 },
  vavrinec: { id: 'npc.harbormaster_vavrinec', x: 532, z: 1391.5 },
  blazena: { id: 'npc.trader_blazena', shop: 'shop.salt_trader', x: 172, z: 1250 },
  ambroz: { id: 'npc.elder_ambroz', x: 166, z: 1238 },
  zora: { id: 'npc.trader_zora', x: 780, z: 1363 },
  /** Out in the wild everything costs 15 % more. */
  fish: { id: 'item.smoked_fish', price: 75, factor: 1.15 },
  gold: 200,
  anchor: {
    id: 'quest.anchor_moved',
    object: 'salt_marks',
    uses: 3,
    points: [
      { x: 126, z: 1305.75 },
      { x: 98, z: 1290.75 },
      { x: 70, z: 1275.75 },
    ],
  },
  bludice: { id: 'quest.what_bludice_took', object: 'ships_log', at: { x: 214, z: 1436.5 } },
  salt: { id: 'quest.salt_over_gold', item: 'item.brine_crystal', count: 10 },
  storm: {
    id: 'quest.storm_on_cliffs',
    mob: 'mob.storm_aurochs',
    places: [{ x: 968, z: 1472 }],
    choice: 'item.ashen_armor',
  },
  /** Hidden places: XP once in a life. */
  wreck: { id: 'wreck', xp: 1800 },
  ravenStones: { id: 'raven_stones', xp: 2600 },
  weaver: 'mob.wreck_weaver',
  /** One hunt at most (ms): Bouřný tur is back ten minutes after his last death. */
  huntMs: 660_000,
  /** The new kill contracts of the board of the port and where the creatures live. */
  contracts: [
    {
      id: 'contract.tide_swarm',
      mob: 'mob.tide_hornet',
      count: 8,
      places: [
        { x: 55, z: 1370 },
        { x: 98, z: 1405 },
      ],
    },
    {
      id: 'contract.brine_boars',
      mob: 'mob.brine_boar',
      count: 8,
      places: [
        { x: 232, z: 1145 },
        { x: 270, z: 1175 },
      ],
    },
    {
      id: 'contract.gale_pack',
      mob: 'mob.gale_wolf',
      count: 10,
      places: [
        { x: 875, z: 1308 },
        { x: 918, z: 1345 },
      ],
    },
  ],
} as const;

/** One click per leg, all on the roads. */
export const TO_SOLNICKY: readonly Named[] = [
  { name: 'Solná brána', x: 420, z: 1307 },
  { name: 'the border of Slaniska', x: 300, z: 1273 },
  { name: 'the stone of Solničky', x: 180, z: 1238.5 },
];
export const TO_THE_WRECK: readonly Named[] = [
  { name: 'the way to the wreck', x: 176, z: 1312 },
  { name: 'the wreck', x: 209, z: 1434 },
];
export const TO_PODMAJACI: readonly Named[] = [
  { name: 'Říční brána', x: 612, z: 1308 },
  { name: 'the border of Vraní útesy', x: 736, z: 1304 },
  { name: 'the stone of Podmajáčí', x: 796, z: 1352.5 },
];
export const TO_THE_RING: readonly Named[] = [
  { name: 'raven path', x: 850, z: 1392 },
  { name: 'Vraní kruh', x: 940, z: 1398.5 },
];
