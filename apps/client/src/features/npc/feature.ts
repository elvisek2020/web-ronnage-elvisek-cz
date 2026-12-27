/** People, dialogue and shops (M6, ADR 0049 and 0050, docs/modules/client-npc.md): `ui/npc` in the world. */
import type { NpcRejectedMessage } from '@ronnage/protocol';
import { defineClientFeature } from '../../host/context';
import { on } from '../../host/messages';
import { KEY_ORDER } from '../../host/parts';
import { Signal } from '../../host/signal';
import { BAG, FIRST_STEPS, PEOPLE } from '../../host/tokens';
import {
  toNpcClosed,
  toNpcDialogue,
  toNpcRejected,
  toShopBuybackList,
  toShopOpen,
  toShopRejected,
} from '../../net/npc-messages';
import { bakedNpcGuide } from '../../npc/npc-guide';
import { followStories } from '../../npc/presence';
import { NEAR_M } from '../../render/npc-world';
import { createNpcWindows } from '../../ui/npc';
import { SIT_STAND_FIRST_KEY } from '../../ui/rest-model';
import { NPC_TALK, OPEN_SHOP, QUESTS_IN_TALK } from './public';

export const npcFeature = defineClientFeature({
  id: 'npc',
  // Nothing of them is used: a feature behind npc whose name comes early (chest) must not turn them around.
  after: ['combat', 'events'],
  create(ctx) {
    const { t, me, world, audio, walk, settings } = ctx;
    const people = ctx.use(PEOPLE);
    const bag = ctx.use(BAG);
    const firstSteps = ctx.use(FIRST_STEPS);
    const greeting = new Signal<[npcId: string, textKey: string]>();
    const greeted = new Signal<[npcId: string, textKey: string]>();
    const end = new Signal<[]>();
    const near = new Signal<[npcId: string | null]>();
    let nearest: string | null = null;

    const talk = createNpcWindows({
      t,
      slot: ctx.slot,
      guide: bakedNpcGuide(),
      catalog: ctx.items,
      model: bag.model,
      inventory: bag.net,
      budget: bag.budget,
      send: ctx.send,
      movement: ctx.intents.approach,
      world: people,
      talkBox: () => world?.talkBox() ?? null,
      buyer: () => bag.buyer(),
      notice: ctx.notice,
      sounds: {
        open: () => audio.ui('menu_open'),
        close: () => audio.ui('menu_close'),
        coins: () => audio.ui('coins'),
      },
      viewChanged(view) {
        if (view === 'none') ctx.windows.closed('npc');
        else {
          // A click straight on a chest is no talk.
          if (view !== 'chest') firstSteps.talked();
          ctx.windows.opened('npc');
        }
      },
      began: (npcId, textKey) => greeting.emit(npcId, textKey),
      greeted: (npcId, textKey) => greeted.emit(npcId, textKey),
      ended: () => end.emit(),
      keysEnabled: ctx.ready,
      confirms: (code) => settings.get().controls.bindings.pickup.includes(code),
      confirmKey: () => ctx.keyText('pickup'),
      quests: () => ctx.find(QUESTS_IN_TALK),
    });
    const { controller } = talk;
    // P4: who stands elsewhere after a story, or nowhere. Without a quest log everybody stands where the stories begin.
    const log = ctx.find(QUESTS_IN_TALK)?.store;
    const rows = Object.values(bakedNpcGuide()?.zones ?? {}).flat();
    const stopStories = log && followStories(rows, log);
    ctx.provide(NPC_TALK, {
      onGreeting: greeting.on,
      onGreetingRead: greeted.on,
      onEnd: end.on,
      onNear: near.on,
      talk: (npcId, options) => controller.talk(npcId, options),
      registerView: talk.registerView,
      registerTab: talk.registerTab,
      showView: talk.showView,
      viewRefused: () => controller.guestRefused(),
      close: () => controller.close(),
    });
    ctx.provide(OPEN_SHOP, {
      refused: (message) => talk.onInventoryRejected(message),
      focusBag: () => talk.focusBag(),
    });

    /** Seated and too far = the hint with the sit key instead of the words of the server. */
    const rejected = (message: NpcRejectedMessage) => {
      const seated = message.i18nKey === SIT_STAND_FIRST_KEY;
      if (message.seq !== undefined) walk.refused(message.seq);
      controller.onRejected(message, !seated);
      if (seated) walk.standFirst();
    };

    return {
      ...talk.part,
      messages: {
        npc_dialogue: on(toNpcDialogue, (message) => controller.onDialogue(message)),
        npc_closed: on(toNpcClosed, (message) => controller.onClosed(message)),
        npc_rejected: on(toNpcRejected, rejected),
        shop_open: on(toShopOpen, (message) => controller.onShopOpen(message)),
        shop_buyback_list: on(toShopBuybackList, (message) => controller.onBuybackList(message)),
        shop_rejected: on(toShopRejected, (message) => talk.onShopRejected(message)),
      },
      hears: {
        path: ({ seq }) => controller.path(seq),
        inventory_delta: (message) => talk.onInventoryDelta(message),
      },
      picks: {
        owns: (pickId) => people.personOf(pickId) !== null,
        interact(pickId) {
          const npcId = people.personOf(pickId);
          if (npcId !== null) controller.talk(npcId);
        },
      },
      keys: [
        {
          order: KEY_ORDER.person,
          offer() {
            const npcId = people.atHand();
            return npcId === null ? null : { take: () => controller.talk(npcId) };
          },
        },
      ],
      // What can be worn is another thing now.
      levelChanged: () => talk.refresh(),
      frame() {
        if (near.idle) return;
        const self = me.pose();
        const npcId = self && people.layer.nearest(self.x, self.z, NEAR_M);
        if (npcId === nearest) return;
        nearest = npcId;
        near.emit(npcId);
      },
      dispose() {
        stopStories?.();
        talk.destroy();
      },
    };
  },
});
