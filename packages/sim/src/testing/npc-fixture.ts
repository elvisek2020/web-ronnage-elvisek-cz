/**
 * M6 test fixture (docs/milestones/M6.md §9): two invented people, their dialogues, a shop and a
 * handful of items as plain content, shared by the sim (`npc`, `shop`), server room and tool tests.
 * Never the real game content. Pure data: imports nothing from `./index`.
 */
import {
  EQUIP_SLOTS,
  type BuckleRules,
  type ChestRules,
  type ContentBundle,
  type Dialogue,
  type Item,
  type Npc,
  type NpcWalkRules,
  type Shop,
  type WalkLeg,
  type WalkPlan,
} from '@ronnage/content-schema';

export const TEST_TRADER_ID = 'npc.test_trader';
/** A person without a shop. */
export const TEST_KEEPER_ID = 'npc.test_keeper';
export const TEST_SHOP_ID = 'shop.test_goods';
/** Default place of the trader (8 m east of the usual test spawn (50, 50)) and of the keeper. */
export const TEST_TRADER_AT = { x: 58, z: 50 };
export const TEST_KEEPER_AT = { x: 50, z: 62 };

function item(partial: Pick<Item, 'id' | 'type' | 'price'> & Partial<Item>): Item {
  return {
    name_key: `${partial.id}.name`,
    grade: 'none',
    rarity: 'common',
    icon: 'junk',
    req_level: 1,
    stackable: false,
    enchantable: false,
    ...partial,
  };
}

/** `trade_*` items: names that no other fixture uses. */
export const TEST_TRADE_ITEMS: Readonly<Record<string, Item>> = {
  // Buy 46 (40 × 1.15), sell 10.
  'item.trade_draught': item({
    id: 'item.trade_draught',
    type: 'consumable',
    price: 40,
    stackable: true,
    use: { kind: 'restore_hp', amount: 60 },
  }),
  // Buy 552 (480 × 1.15), sell 96; needs level 6.
  'item.trade_mace': item({
    id: 'item.trade_mace',
    type: 'weapon',
    slot: 'right_hand',
    price: 480,
    req_level: 6,
    stats: { patk: 14 },
  }),
  // Buy 29 (25 × 1.15 = 28.75), sell 5.
  'item.trade_cap': item({
    id: 'item.trade_cap',
    type: 'armor',
    slot: 'head',
    price: 25,
    stats: { pdef: 2 },
  }),
  // Not in stock; sells for its full price 6.
  'item.trade_pelt': item({
    id: 'item.trade_pelt',
    type: 'material',
    price: 6,
    stackable: true,
  }),
  // Price 0: nobody buys it.
  'item.trade_relic': item({ id: 'item.trade_relic', type: 'material', price: 0 }),
};

export const TEST_SHOP: Shop = {
  id: TEST_SHOP_ID,
  name_key: `${TEST_SHOP_ID}.name`,
  price_factor: 1.15,
  stock: [{ item: 'item.trade_draught' }, { item: 'item.trade_mace' }, { item: 'item.trade_cap' }],
};

function person(id: Npc['id'], rest: Pick<Npc, 'role' | 'dialogue'> & Partial<Npc>): Npc {
  return {
    id,
    name_key: `${id}.name`,
    role_key: `${id}.role`,
    look: { outfit: 'test', color: '#808080', appearance: {} },
    idle: 'stand',
    kit: 'none',
    ...rest,
  };
}

/** Trader: nodes `first` / `again` / `news`; option `secret` only from level 5. */
export const TEST_NPCS: Readonly<Record<string, Npc>> = {
  [TEST_TRADER_ID]: person(TEST_TRADER_ID, {
    role: 'trader',
    dialogue: 'dialogue.test_trader',
    shop: TEST_SHOP_ID,
  }),
  [TEST_KEEPER_ID]: person(TEST_KEEPER_ID, { role: 'keeper', dialogue: 'dialogue.test_keeper' }),
};

const BYE = { id: 'bye', kind: 'end', text_key: 'npc_text.test.bye' } as const;
const TRADER_ROWS: Dialogue['nodes'][string]['options'] = [
  { id: 'shop', kind: 'shop', text_key: 'npc_text.test.shop' },
  { id: 'news', kind: 'goto', node: 'news', text_key: 'npc_text.test.q_news' },
  {
    id: 'secret',
    kind: 'goto',
    node: 'secret',
    text_key: 'npc_text.test.q_secret',
    when: { level_min: 5 },
  },
  BYE,
];

export const TEST_DIALOGUES: Readonly<Record<string, Dialogue>> = {
  'dialogue.test_trader': {
    id: 'dialogue.test_trader',
    start: [{ when: { first_visit: true }, node: 'first' }, { node: 'again' }],
    nodes: {
      first: { text_key: 'npc_text.test.first', options: TRADER_ROWS },
      again: { text_key: 'npc_text.test.again', options: TRADER_ROWS },
      news: { text_key: 'npc_text.test.a_news', options: TRADER_ROWS },
      secret: { text_key: 'npc_text.test.a_secret', options: TRADER_ROWS },
    },
  },
  'dialogue.test_keeper': {
    id: 'dialogue.test_keeper',
    start: [{ node: 'hello' }],
    nodes: { hello: { text_key: 'npc_text.test.hello', options: [BYE] } },
  },
};

export interface TestPeopleOptions {
  trader?: { x: number; z: number };
  keeper?: { x: number; z: number };
}

/** `content` with both people placed in `zoneId`, their dialogues, the shop and its items. */
export function withTestPeople(
  content: ContentBundle,
  zoneId: string,
  options: TestPeopleOptions = {},
): ContentBundle {
  const zone = content.zones[zoneId];
  if (!zone) throw new Error(`withTestPeople: no zone ${zoneId}`);
  const trader = options.trader ?? TEST_TRADER_AT;
  const keeper = options.keeper ?? TEST_KEEPER_AT;
  const face = { ...zone.spawn_point };
  return {
    ...content,
    items: { ...content.items, ...TEST_TRADE_ITEMS },
    shops: { ...content.shops, [TEST_SHOP_ID]: TEST_SHOP },
    npcs: { ...content.npcs, ...TEST_NPCS },
    dialogues: { ...content.dialogues, ...TEST_DIALOGUES },
    zones: {
      ...content.zones,
      [zoneId]: {
        ...zone,
        npcs: [
          ...zone.npcs,
          { npc: TEST_TRADER_ID, ...trader, face },
          { npc: TEST_KEEPER_ID, ...keeper, face },
        ],
      },
    },
  };
}

/** M6.5: `balance.chest` of the tests, switched on. */
export const TEST_CHEST_RULES: ChestRules = {
  enabled: true,
  own_slots: 48,
  shared_slots: 48,
  shared_put_min_level: 5,
  ledger_burst: 240,
  ledger_per_s: 4,
};

/** M6.5: the trader of `withTestPeople` also keeps the chests: its flag, the first row in every node, `balance.chest`. */
export function withTestChests(
  content: ContentBundle,
  rules: Partial<ChestRules> = {},
): ContentBundle {
  const trader = content.npcs[TEST_TRADER_ID];
  const dialogue = trader && content.dialogues[trader.dialogue];
  if (!trader || !dialogue) throw new Error('withTestChests: no test trader');
  const row = { id: 'chest', kind: 'chest', text_key: 'npc_text.test.chest' } as const;
  const nodes = Object.entries(dialogue.nodes).map(
    ([id, node]): [string, Dialogue['nodes'][string]] => [
      id,
      { ...node, options: [row, ...node.options] },
    ],
  );
  return {
    ...content,
    balance: { ...content.balance, chest: { ...TEST_CHEST_RULES, ...rules } },
    npcs: { ...content.npcs, [TEST_TRADER_ID]: { ...trader, chest: true } },
    dialogues: {
      ...content.dialogues,
      [trader.dialogue]: { ...dialogue, nodes: Object.fromEntries(nodes) },
    },
  };
}

/** V3: a cheap `balance.buckles` of the tests, switched on; pelts are the grains. Every step adds 1 patk per place, the third 5 health as well. */
export function testBuckleRules(classIds: readonly string[]): BuckleRules {
  const added = [{ patk: 1 }, { patk: 1 }, { patk: 1, max_hp: 5 }];
  const places = Object.fromEntries(EQUIP_SLOTS.map((slot) => [slot, added]));
  return {
    enabled: true,
    min_level: 20,
    grain: 'item.trade_pelt',
    steps: [
      { gold: 10, grains: 1 },
      { gold: 20, grains: 2 },
      { gold: 40, grains: 4 },
    ],
    bonus: Object.fromEntries(classIds.map((id) => [id, places])) as BuckleRules['bonus'],
  };
}

/** V3 (ADR 0097): the trader of `withTestPeople` also tempers buckles. */
export function withTestBuckles(
  content: ContentBundle,
  rules: Partial<BuckleRules> = {},
): ContentBundle {
  const trader = content.npcs[TEST_TRADER_ID];
  if (!trader) throw new Error('withTestBuckles: no test trader');
  const buckles = { ...testBuckleRules(Object.keys(content.classes)), ...rules };
  return {
    ...content,
    balance: { ...content.balance, buckles },
    npcs: { ...content.npcs, [TEST_TRADER_ID]: { ...trader, buckles: true } },
  };
}

// --- M6.5: somebody who walks (ADR 0085) -----------------------------------------------------------

/** A carter with the shop of the trader; she says something else at `east`, on the road and at home. */
export const TEST_WALKER_ID = 'npc.test_carter';
/** Her stops: 60 m of straight road, 30 s of walking at 2 m/s. */
export const TEST_WALK_STOPS = { west: { x: 20, z: 80 }, east: { x: 80, z: 80 } } as const;
/** As in content/balance.yaml. */
export const TEST_WALK_RULES: NpcWalkRules = {
  min_stay_s: 10,
  hold_max_s: 180,
  hold_pause_s: 60,
  hold_min_s: 1,
  late_max_s: 600,
  reset_range_m: 150,
  raid_range_m: 60,
  clock_jump_s: 2,
  clock_slew_ms: 50,
};

const [WEST, EAST] = [TEST_WALK_STOPS.west, TEST_WALK_STOPS.east];
const leg = (depart_ms: number, from: 'west' | 'east'): WalkLeg => ({
  depart_ms,
  arrive_ms: depart_ms + 30_000,
  from,
  to: from === 'west' ? 'east' : 'west',
  path:
    from === 'west'
      ? [
          [WEST.x, WEST.z],
          [EAST.x, EAST.z],
        ]
      : [
          [EAST.x, EAST.z],
          [WEST.x, WEST.z],
        ],
});

/** East at 0:10 and 3:20, back at 1:40 and 5:00, then the rest of the game day (48 min) at `west`. */
export const TEST_WALK_PLAN: WalkPlan = {
  cycle_ms: 2_880_000,
  min_stay_ms: 10_000,
  stops: [
    { id: 'west', ...WEST, heading: 0 },
    { id: 'east', ...EAST, heading: 0 },
  ],
  legs: [leg(10_000, 'west'), leg(100_000, 'east'), leg(200_000, 'west'), leg(300_000, 'east')],
};

const WALKER_ROWS = [{ id: 'shop', kind: 'shop', text_key: 'npc_text.test.shop' } as const, BYE];

/** `content` (after `withTestPeople`) with the carter on her road; `rules` change those of the walk. */
export function withTestWalker(
  content: ContentBundle,
  zoneId: string,
  rules: Partial<NpcWalkRules> = {},
): ContentBundle {
  const zone = content.zones[zoneId];
  if (!zone) throw new Error(`withTestWalker: no zone ${zoneId}`);
  const face = { ...zone.spawn_point };
  const stops = Object.entries(TEST_WALK_STOPS).map(([id, at]) => ({
    ...{ id, ...at, face },
    name_key: `area.test.${id}`,
  }));
  return {
    ...content,
    npcs: {
      ...content.npcs,
      [TEST_WALKER_ID]: person(TEST_WALKER_ID, {
        role: 'traveller',
        dialogue: 'dialogue.test_carter',
        shop: TEST_SHOP_ID,
      }),
    },
    dialogues: {
      ...content.dialogues,
      'dialogue.test_carter': {
        id: 'dialogue.test_carter',
        start: [
          { when: { at_stop: 'road' }, node: 'road' },
          { when: { at_stop: 'east' }, node: 'east' },
          { node: 'home' },
        ],
        nodes: Object.fromEntries(
          ['home', 'road', 'east'].map((node) => [
            node,
            { text_key: `npc_text.test.${node}`, options: WALKER_ROWS },
          ]),
        ),
      },
    },
    walks: { ...content.walks, [TEST_WALKER_ID]: TEST_WALK_PLAN },
    zones: {
      ...content.zones,
      [zoneId]: {
        ...zone,
        npcs: [
          ...zone.npcs,
          {
            npc: TEST_WALKER_ID,
            ...WEST,
            face,
            route: {
              speed_mps: 2,
              name_key: 'route.test_carter',
              stops,
              trips: [
                { to: 'east', departs: 10 / 120 },
                { to: 'west', departs: 100 / 120 },
                { to: 'east', departs: 200 / 120 },
                { to: 'west', departs: 300 / 120 },
              ],
            },
          },
        ],
      },
    },
    balance: {
      ...content.balance,
      npc: { ...content.balance.npc, walk: { ...TEST_WALK_RULES, ...rules } },
    },
  };
}
