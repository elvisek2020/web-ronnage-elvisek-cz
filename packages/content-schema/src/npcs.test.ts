import { describe, expect, it } from 'vitest';
import {
  buyUnitPrice,
  DialogueConditionSchema,
  DialogueSchema,
  NPC_CONTENT_LIMITS,
  npcGuideOf,
  NpcRulesSchema,
  NpcSchema,
  sellUnitPrice,
  ShopRulesSchema,
  ShopSchema,
  type NpcGuideSource,
} from './index';

const npc = {
  id: 'npc.smith',
  name_key: 'npc.smith.name',
  role: 'weaponsmith',
  role_key: 'npc.smith.role',
  look: { outfit: 'ranger', color: '#6c7889', appearance: { body: 'sturdy' } },
  dialogue: 'dialogue.smith',
};
const BYE = { id: 'bye', kind: 'end', text_key: 'ui.npc.option.bye' };
const dialogue = {
  id: 'dialogue.smith',
  start: [{ when: { first_visit: true }, node: 'first' }, { node: 'again' }],
  nodes: {
    first: { text_key: 'npc_text.smith.first', options: [BYE] },
    again: { text_key: 'npc_text.smith.again', options: [BYE] },
  },
};
const RULES = {
  sell_factor: { material: 1, weapon: 0.2, armor: 0.2, consumable: 0.25 },
  max_buy_qty: 99,
  buyback_slots: 10,
  buyback_keep_s: 900,
  confirm_price_share: 0.5,
};
const NPC_RULES = { talk_range_m: 2.5, approach_max_m: 40, leave_range_m: 6, prompt_range_m: 5 };

describe('clothes of a person (M6)', () => {
  const look = (extra: object) =>
    NpcSchema.safeParse({ ...npc, look: { ...npc.look, ...extra } }).success;

  it('takes every piece at most once, the bun without a colour', () => {
    expect(look({ legs: '#443322', wear: [{ piece: 'bun' }] })).toBe(true);
    expect(
      look({
        wear: [
          { piece: 'cloak', color: '#224466' },
          { piece: 'skirt', color: '#fff' },
        ],
      }),
    ).toBe(false);
    const twice = { piece: 'shawl', color: '#224466' };
    expect(look({ wear: [twice, twice] })).toBe(false);
    expect(look({ wear: [{ piece: 'crown' }] })).toBe(false);
  });
});

describe('people, dialogues and shops (M6)', () => {
  it('fills the defaults of an NPC and refuses unknown roles and fields', () => {
    expect(NpcSchema.parse(npc)).toMatchObject({ idle: 'stand', kit: 'none' });
    expect(NpcSchema.parse(npc).shop).toBeUndefined();
    expect(NpcSchema.safeParse({ ...npc, role: 'king' }).success).toBe(false);
    expect(NpcSchema.safeParse({ ...npc, name: 'Radim' }).success).toBe(false);
  });

  it('types dialogue options by kind', () => {
    expect(DialogueSchema.safeParse(dialogue).success).toBe(true);
    const withOption = (option: object) =>
      DialogueSchema.safeParse({
        ...dialogue,
        nodes: { first: { text_key: 'npc_text.smith.first', options: [option] } },
      }).success;
    expect(withOption({ ...BYE, kind: 'goto', node: 'edge' })).toBe(true);
    expect(withOption({ ...BYE, kind: 'goto' })).toBe(false);
    expect(withOption({ ...BYE, kind: 'shop', node: 'edge' })).toBe(false);
    expect(withOption({ ...BYE, kind: 'teleport' })).toBe(false);
    const options = Array.from({ length: NPC_CONTENT_LIMITS.maxOptions + 1 }, () => BYE);
    expect(
      DialogueSchema.safeParse({ ...dialogue, nodes: { first: { text_key: 'a.b', options } } })
        .success,
    ).toBe(false);
  });

  it('refuses an empty condition (it would mean "always")', () => {
    expect(DialogueConditionSchema.safeParse({}).success).toBe(false);
    expect(DialogueConditionSchema.safeParse({ first_visit: false }).success).toBe(false);
    expect(DialogueConditionSchema.safeParse({ level_min: 5, class: 'class.w' }).success).toBe(
      true,
    );
  });

  it('bounds shops and the two rule blocks', () => {
    const shop = { id: 'shop.a', name_key: 'shop.a.name', stock: [{ item: 'item.a' }] };
    expect(ShopSchema.parse(shop).price_factor).toBe(1);
    expect(ShopSchema.safeParse({ ...shop, price_factor: 0.9 }).success).toBe(false);
    expect(ShopSchema.safeParse({ ...shop, stock: [] }).success).toBe(false);
    expect(ShopRulesSchema.safeParse(RULES).success).toBe(true);
    expect(ShopRulesSchema.safeParse({ ...RULES, buyback_slots: 21 }).success).toBe(false);
    expect(NpcRulesSchema.safeParse(NPC_RULES).success).toBe(true);
    expect(NpcRulesSchema.safeParse({ ...NPC_RULES, leave_range_m: 2.5 }).success).toBe(false);
  });
});

describe('unit prices (M6)', () => {
  it('rounds purchases up and sales down without binary surprises', () => {
    expect(buyUnitPrice({ price: 480 }, { price_factor: 1 })).toBe(480);
    expect(buyUnitPrice({ price: 100 }, { price_factor: 1.15 })).toBe(115);
    expect(buyUnitPrice({ price: 22 }, { price_factor: 1.15 })).toBe(26);
    expect(buyUnitPrice({ price: 0 }, { price_factor: 1 })).toBe(1);
    expect(sellUnitPrice({ type: 'weapon', price: 480 }, RULES)).toBe(96);
    expect(sellUnitPrice({ type: 'consumable', price: 26 }, RULES)).toBe(6);
    expect(sellUnitPrice({ type: 'material', price: 6 }, RULES)).toBe(6);
    expect(sellUnitPrice({ type: 'armor', price: 1 }, RULES)).toBe(1);
    expect(sellUnitPrice({ type: 'armor', price: 0 }, RULES)).toBe(0);
  });
});

describe('npcGuideOf', () => {
  const source: NpcGuideSource = {
    npcs: { 'npc.smith': NpcSchema.parse({ ...npc, shop: 'shop.a' }) },
    zones: {
      'zone.b': { npcs: [] },
      'zone.a': { npcs: [{ npc: 'npc.smith', x: 10, z: 20, face: { x: 15, z: 20 } }] },
    },
    appearance: {
      slots: [
        { id: 'body', kind: 'body', name_key: 'a.body' },
        { id: 'hair', kind: 'part', name_key: 'a.hair' },
      ],
      options: {
        body: [{ id: 'sturdy', name_key: 'a.b.sturdy', deprecated: false }],
        hair: [
          { id: 'old', name_key: 'a.h.old', deprecated: true },
          { id: 'none', name_key: 'a.h.none', deprecated: false },
        ],
      },
      outfits: {},
    },
    balance: { npc: NPC_RULES, shop: RULES },
  };

  it('lists the people of every zone with heading, look and rules', () => {
    const guide = npcGuideOf(source);
    expect(Object.keys(guide.zones)).toEqual(['zone.a', 'zone.b']);
    expect(guide.zones['zone.b']).toEqual([]);
    const [smith] = guide.zones['zone.a']!;
    expect(smith).toMatchObject({
      id: 'npc.smith',
      nameKey: 'npc.smith.name',
      role: 'weaponsmith',
      roleKey: 'npc.smith.role',
      x: 10,
      z: 20,
      idle: 'stand',
      kit: 'none',
      sells: true,
      look: { outfit: 'ranger', appearance: { body: 'sturdy', hair: 'none' }, weapon: null },
    });
    expect(smith!.heading).toBeCloseTo(Math.PI / 2, 12);
    expect(guide.rules).toEqual({
      talkRangeM: 2.5,
      approachMaxM: 40,
      leaveRangeM: 6,
      promptRangeM: 5,
    });
    expect(guide.shop).toEqual({ maxBuyQty: 99, buybackSlots: 10, confirmPriceShare: 0.5 });
  });
});
