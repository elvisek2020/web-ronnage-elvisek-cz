/**
 * M6 test fixture (docs/milestones/M6.md §9): two invented people, their dialogues, a shop and a
 * handful of items as plain content, shared by the sim (`npc`, `shop`), server room and tool tests.
 * Never the real game content. Pure data: imports nothing from `./index`.
 */
import type { ContentBundle, Dialogue, Item, Npc, Shop } from '@ronnage/content-schema';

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
