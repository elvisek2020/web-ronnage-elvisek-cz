import type { NpcDialogueMessage, ShopOpenMessage } from '@ronnage/protocol';
import { beforeEach, describe, expect, it } from 'vitest';
import { CHOOSE_RETRY_MS, NpcController } from './npc-controller';

const A = 'npc.smith_radim';
const B = 'npc.herbalist_vesna';

const dialogue = (npcId: string, node = 'first'): NpcDialogueMessage => ({
  npcId,
  node,
  textKey: `npc_text.x.${node}`,
  options: [
    { id: 'shop', kind: 'shop', textKey: 'ui.npc.option.shop_weapons' },
    { id: 'edge', kind: 'goto', textKey: 'npc_text.x.q_edge' },
    { id: 'bye', kind: 'end', textKey: 'ui.npc.option.bye' },
  ],
});
const shop = (npcId: string): ShopOpenMessage => ({
  npcId,
  shopId: 'shop.x',
  nameKey: 'shop.x.name',
  offers: [],
  buyback: [],
});

function setup() {
  let now = 0;
  let seq = 0;
  const log: string[] = [];
  const sent: [string, unknown][] = [];
  const talk = new NpcController({
    send: (type, payload) => {
      sent.push([type, payload]);
      return true;
    },
    movement: { next: () => seq + 1, commit: (next) => void (seq = next) },
    windows: {
      showDialogue: (message) => log.push(`dialogue ${message.npcId} ${message.node}`),
      showShop: (message, first) => log.push(`shop ${message.npcId} ${first}`),
      setBuyback: () => log.push('buyback'),
      hide: () => log.push('hide'),
    },
    world: {
      setWalkingTo: (npcId) => log.push(`walk ${npcId}`),
      conversation: (npcId) => log.push(`talk ${npcId}`),
    },
    notice: (key) => log.push(key),
    viewChanged: (view, before) => log.push(`${before}>${view}`),
    now: () => now,
  });
  const take = () => log.splice(0);
  return { talk, sent, take, wait: (ms: number) => (now += ms) };
}

describe('NpcController', () => {
  let s: ReturnType<typeof setup>;
  beforeEach(() => {
    s = setup();
  });

  it('walks to a person with the shared movement counter and opens on arrival', () => {
    s.talk.talk(A);
    expect(s.sent).toEqual([['npc_interact', { npcId: A, seq: 1 }]]);
    expect(s.take()).toEqual([]);
    s.talk.path(1);
    expect(s.take()).toEqual([`walk ${A}`]);
    s.talk.onDialogue(dialogue(A));
    expect(s.take()).toEqual(['walk null', 'none>dialogue', `dialogue ${A} first`, `talk ${A}`]);
    expect(s.talk.npcId).toBe(A);
  });

  it('ends the walk on another intent, a foreign path and a refusal', () => {
    for (const end of [
      () => s.talk.otherIntent(),
      () => s.talk.path(99),
      () =>
        s.talk.onRejected({ npcId: A, reason: 'unreachable', i18nKey: 'no', seq: s.sent.length }),
    ]) {
      s.talk.talk(A);
      s.talk.path(s.sent.length);
      expect(s.talk.walkingTo).toBe(A);
      end();
      expect(s.talk.walkingTo).toBeNull();
    }
    expect(s.take()).toContain('no');
  });

  it('the answer to an earlier click does not end the walk to a person', () => {
    s.talk.talk(A);
    s.talk.talk(B);
    s.talk.path(1);
    expect(s.talk.walkingTo).toBeNull();
    s.talk.path(2);
    expect(s.talk.walkingTo).toBe(B);
    // A leg or a new pace of the walk before the click, late.
    s.talk.path(1);
    expect(s.talk.walkingTo).toBe(B);
    s.talk.path(3);
    expect(s.talk.walkingTo).toBeNull();
  });

  it('a refused talk leaves the conversation with somebody else open', () => {
    s.talk.onDialogue(dialogue(A));
    s.talk.talk(B);
    s.talk.onRejected({ npcId: B, reason: 'too_far', i18nKey: 'error.npc.too_far', seq: 1 });
    expect([s.talk.view, s.talk.npcId]).toEqual(['dialogue', A]);
  });

  it('closes the window of the person the message names, not another one', () => {
    s.talk.onDialogue(dialogue(A));
    s.talk.onDialogue(dialogue(B));
    s.talk.onClosed({ npcId: A, reason: 'left' });
    expect(s.talk.npcId).toBe(B);
    s.take();
    s.talk.onClosed({ npcId: B, reason: 'attacked' });
    expect(s.take()).toEqual(['hide', 'talk null', 'dialogue>none', 'ui.npc.interrupted']);
    s.talk.onDialogue(dialogue(A));
    s.take();
    s.talk.onClosed({ npcId: A, reason: 'left' });
    expect(s.take()).not.toContain('ui.npc.interrupted');
  });

  it('closes at once and ignores answers that were still under way', () => {
    s.talk.onDialogue(dialogue(A));
    s.talk.choose('edge');
    s.talk.close();
    expect(s.sent.at(-1)).toEqual(['npc_close', {}]);
    s.talk.onDialogue(dialogue(A, 'edge'));
    s.talk.onShopOpen(shop(A));
    expect(s.talk.view).toBe('none');
    s.talk.onClosed({ npcId: A, reason: 'ended' });
    s.talk.talk(A);
    s.talk.onDialogue(dialogue(A));
    expect(s.talk.view).toBe('dialogue');
    s.talk.close();
    s.talk.close();
    expect(s.sent.filter(([type]) => type === 'npc_close')).toHaveLength(2);
  });

  it('answers a node once, again after a lost answer, and remembers questions', () => {
    s.talk.onDialogue(dialogue(A));
    s.talk.choose('edge');
    s.talk.choose('edge');
    s.talk.choose('nothing');
    expect(s.sent).toEqual([['npc_choose', { npcId: A, node: 'first', option: 'edge' }]]);
    s.wait(CHOOSE_RETRY_MS);
    s.talk.choose('shop');
    expect(s.sent).toHaveLength(2);
    expect([...s.talk.heard]).toEqual([`${A}:edge`]);
    s.talk.choose('bye');
    expect(s.sent.at(-1)?.[0]).toBe('npc_close');
  });

  it('goes back to the kept talk without a message and into the shop again', () => {
    s.talk.onDialogue(dialogue(A));
    s.talk.choose('shop');
    s.talk.onShopOpen(shop(A));
    expect(s.talk.view).toBe('shop');
    s.talk.onShopOpen(shop(A));
    expect(s.take().slice(-2)).toEqual([`shop ${A} true`, `shop ${A} false`]);
    const before = s.sent.length;
    s.talk.backToTalk();
    expect(s.take()).toEqual(['shop>dialogue', `dialogue ${A} first`]);
    expect(s.sent).toHaveLength(before);
    // Renewed goods after a refused trade do not bring the shop back.
    s.talk.onShopOpen(shop(A));
    expect(s.talk.view).toBe('dialogue');
    s.talk.choose('shop');
    s.talk.onShopOpen(shop(A));
    expect(s.take().at(-1)).toBe(`shop ${A} true`);
  });

  it('a new talk with the same person leaves the shop, a reset closes everything silently', () => {
    s.talk.onDialogue(dialogue(A));
    s.talk.onShopOpen(shop(A));
    s.talk.onDialogue(dialogue(A, 'again'));
    expect(s.talk.view).toBe('dialogue');
    expect(s.talk.greeting).toBe('npc_text.x.first');
    s.talk.talk(B);
    s.talk.path(1);
    s.take();
    s.talk.reset();
    expect(s.take()).toEqual(['walk null', 'hide', 'talk null', 'dialogue>none']);
    expect(s.sent.some(([type]) => type === 'npc_close')).toBe(false);
    s.talk.reset();
    expect(s.take()).toEqual([]);
  });
});
