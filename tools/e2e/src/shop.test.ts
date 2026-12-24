import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { NpcDialogueMessage, ShopOpenMessage } from '@ronnage/protocol';
import { describe, expect, it } from 'vitest';
import { distance } from './movement';
import {
  dialogueProblem,
  freshShopPlayer,
  offerPrice,
  SHOP_CONTENT,
  SHOP_LIMITS,
  tradeLedger,
} from './shop';

const read = (path: string) =>
  readFileSync(fileURLToPath(new URL(`../../../content/${path}`, import.meta.url)), 'utf8');
/** `<key>: <value>` at the start of a line. */
const field = (yaml: string, key: string) =>
  new RegExp(`^\\s*${key}:\\s*([^#\\n]+?)\\s*(?:#.*)?$`, 'm').exec(yaml)?.[1];
const itemFile = (id: string) => read(`items/${id.replace(/^item\./, '')}.yaml`);

describe('shop scenario constants', () => {
  it('match the placed people and their shops', () => {
    const zone = read('zones/greenhollow.yaml');
    for (const npc of [SHOP_CONTENT.vesna, SHOP_CONTENT.radim, SHOP_CONTENT.jarmil]) {
      expect(zone).toMatch(
        new RegExp(`npc: ${npc.id.replace('.', '\\.')}, x: ${npc.x}, z: ${npc.z},`),
      );
    }
    for (const npc of [SHOP_CONTENT.vesna, SHOP_CONTENT.radim]) {
      const yaml = read(`npcs/${npc.id.replace(/^npc\./, '')}.yaml`);
      expect(field(yaml, 'shop')).toBe(npc.shop);
      expect(field(read(`shops/${npc.shop.replace(/^shop\./, '')}.yaml`), 'price_factor')).toBe(
        '1',
      );
    }
  });

  it('match the distances of balance.npc and the way of the scenario', () => {
    const balance = read('balance.yaml');
    const leave = Number(field(balance, 'leave_range_m'));
    const approach = Number(field(balance, 'approach_max_m'));
    const { spawn, vesna, radim, jarmil } = SHOP_CONTENT;
    expect(leave).toBe(SHOP_CONTENT.leaveRangeM);
    expect(distance(spawn, vesna)).toBeLessThan(approach);
    expect(distance(spawn, radim)).toBeGreaterThan(leave + 2);
    expect(distance(vesna, radim)).toBeGreaterThan(2 * leave);
    expect(distance(spawn, jarmil)).toBeGreaterThan(approach + 50);
  });

  it('match prices and levels, and the money suffices', () => {
    const { draught, club, pelt } = SHOP_CONTENT;
    expect(Number(field(itemFile(draught.id), 'price'))).toBe(draught.price);
    expect(Number(field(itemFile(club.id), 'price'))).toBe(club.price);
    expect(Number(field(itemFile(club.id), 'req_level'))).toBe(club.reqLevel);
    expect(Number(field(itemFile(pelt.id), 'price'))).toBe(pelt.sells);
    expect(Math.floor(club.price * 0.2)).toBe(club.sells);
    const factors = { material: 1, weapon: 0.2, consumable: 0.25 };
    for (const { id, have, sell, sells } of SHOP_CONTENT.bulk) {
      const type = field(itemFile(id), 'type') as keyof typeof factors;
      expect(Math.floor(Number(field(itemFile(id), 'price')) * factors[type]), id).toBe(sells);
      expect(sell, id).toBeLessThanOrEqual(have);
    }
    expect(Number(field(read('balance.yaml'), 'buyback_slots'))).toBe(SHOP_CONTENT.buybackSlots);
    expect(read('balance.yaml')).toMatch(/sell_factor:.*material: 1\b.*weapon: 0\.2\b/);
    expect(SHOP_LIMITS.gold).toBeGreaterThan(2 * draught.price + club.price);
    expect(read(`shops/lipovec_potions.yaml`)).toContain(draught.id);
    expect(read(`shops/lipovec_weapons.yaml`)).toContain(club.id);
  });
});

describe('shop scenario helpers', () => {
  const dialogue: NpcDialogueMessage = {
    npcId: 'npc.a',
    node: 'first',
    textKey: 'npc_text.a.first',
    options: [
      { id: 'shop', kind: 'shop', textKey: 'x.shop' },
      { id: 'bye', kind: 'end', textKey: 'x.bye' },
    ],
  };

  it('checks a dialogue', () => {
    expect(dialogueProblem(dialogue, 'npc.a', 'first')).toBeNull();
    expect(dialogueProblem(dialogue, 'npc.b', 'first')).toMatch(/of npc\.a/);
    expect(dialogueProblem(dialogue, 'npc.a', 'again')).toMatch(/node first/);
    const [shop, bye] = dialogue.options;
    expect(dialogueProblem({ ...dialogue, options: [bye!, shop!] }, 'npc.a', 'first')).toMatch(
      /not the shop/,
    );
    expect(dialogueProblem({ ...dialogue, options: [shop!] }, 'npc.a', 'first')).toMatch(/goodbye/);
  });

  it('finds the price of an offer', () => {
    const shop: ShopOpenMessage = {
      npcId: 'npc.a',
      shopId: 'shop.a',
      nameKey: 'shop.a.name',
      offers: [{ itemId: 'item.a', price: 7 }],
      buyback: [],
    };
    expect(offerPrice(shop, 'item.a')).toBe(7);
    expect(offerPrice(shop, 'item.b')).toBeUndefined();
  });

  it('sums the ledger per trade reason and names foreign sources', () => {
    const row = (reason: string, currencyDelta: number, sourceRef: string | null) => ({
      reason,
      currencyDelta,
      sourceRef,
    });
    const stdout = `> pnpm header\n${JSON.stringify([
      row('gm_grant', 500, 'gm:1'),
      row('shop_buy', 0, 'npc.a'),
      row('shop_buy', -40, 'npc.a'),
      row('shop_buy', -2, 'npc.a'),
      row('shop_sell', 9, null),
    ])}`;
    expect(tradeLedger(stdout, ['npc.a'])).toEqual({
      money: { shop_buy: -42, shop_sell: 9 },
      foreign: ['shop_sell'],
    });
  });

  it('makes a fresh player with a letters-only name', () => {
    const player = freshShopPlayer();
    expect(player.characterName).toMatch(/^Kupec[a-z]{8}$/);
    expect(player.email).toMatch(/@ronnage\.test$/);
  });
});
