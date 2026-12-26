/**
 * Chests of the keepers (M6.5, ADR 0083, docs/modules/client-chest.md): the chest beside every keeper in the world and the window,
 * a guest of the talk (`NPC_TALK`): the npc feature owns its place, `Esc`, the sounds and every end.
 */
import type { ChestRejectedMessage } from '@ronnage/protocol';
import type { ChestTab } from '../../chest/chest-desk';
import { defineClientFeature } from '../../host/context';
import { on } from '../../host/messages';
import { BAG } from '../../host/tokens';
import { toChestDelta, toChestOpen, toChestRejected } from '../../net/chest-messages';
import { NO_NEEDED_ITEMS } from '../../npc/contracts';
import { bakedNpcGuide, npcsOfZone } from '../../npc/npc-guide';
import { Chests } from '../../render/chests';
import { createChestWindow, type ChestWindow } from '../../ui/chest';
import { NPC_TALK, QUESTS_IN_TALK } from '../npc/public';

export const chestFeature = defineClientFeature({
  id: 'chest',
  after: ['npc'],
  create(ctx) {
    const { t, me } = ctx;
    const talk = ctx.use(NPC_TALK);
    const bag = ctx.use(BAG);
    const people = Object.values(bakedNpcGuide()?.zones ?? {}).flat();
    let window: { readonly it: ChestWindow; readonly takeFocus: boolean } | null = null;
    /** The next window opens on the chest the last one was left on. */
    let tab: ChestTab = 'own';
    /** Somebody talks: the dialogue, the shop or this window stands there. */
    let talking = false;
    const stops = [
      talk.onGreeting(() => {
        talking = true;
      }),
      talk.onEnd(() => {
        talking = false;
      }),
    ];

    talk.registerView({
      id: 'chest',
      mount(slot, npcId, takeFocus) {
        if (!ctx.items) throw new Error('no item catalog');
        const it = createChestWindow({
          t,
          person: people.find(({ id }) => id === npcId) ?? {
            id: npcId,
            nameKey: `${npcId}.name`,
            role: 'keeper',
            roleKey: `${npcId}.role`,
          },
          catalog: ctx.items,
          bag,
          needed: ctx.find(QUESTS_IN_TALK)?.needed ?? NO_NEEDED_ITEMS,
          level: () => me.level,
          classId: me.id === null ? null : (ctx.around.player(me.id)?.classId ?? null),
          send: ctx.send,
          drag: ctx.hud.drag,
          tab,
          coins: () => ctx.audio.ui('coins'),
          close: () => talk.close(),
        });
        window = { it, takeFocus };
        slot.append(it.element);
        return it.element;
      },
      unmount() {
        if (window) tab = window.it.tab;
        window?.it.destroy();
        window = null;
      },
      key: (event) => window?.it.key(event) ?? 'pass',
      escape: () => window?.it.escape() ?? false,
      focusBag: () => window?.it.focusBag(),
    });

    const layer = ctx.world?.addLayer((world) => new Chests(world)) ?? null;

    function rejected(message: ChestRejectedMessage): void {
      if (window) window.it.rejected(message);
      else if (message.action === 'open') {
        ctx.notice(message.i18nKey, message.params);
        talk.viewRefused();
        // After a click straight on a chest nobody talks here, but the server still holds the talk.
        if (!talking) ctx.send('npc_close', {});
      }
    }

    return {
      messages: {
        chest_open: on(toChestOpen, (message) => {
          const opens = window === null;
          if (!talk.showView('chest', message.npcId)) return;
          window?.it.open(message, window.takeFocus);
          const at = opens && layer?.placeOf(message.npcId);
          if (at) ctx.world?.showMomentAt('chest_open', at.x, at.z, at.heading);
        }),
        chest_delta: on(toChestDelta, (message) => void window?.it.delta(message)),
        chest_rejected: on(toChestRejected, rejected),
      },
      picks: {
        owns: (pickId) => (layer?.keeperOf(pickId) ?? null) !== null,
        interact(pickId) {
          const npcId = layer?.keeperOf(pickId);
          if (npcId) talk.talk(npcId, { open: 'chest' });
        },
      },
      zoneChanged: ({ id }) => layer?.setKeepers(npcsOfZone(bakedNpcGuide(), id)),
      levelChanged: () => window?.it.refresh(),
      dispose() {
        for (const stop of stops) stop();
        if (layer) ctx.world?.removeLayer(layer);
      },
    };
  },
});
