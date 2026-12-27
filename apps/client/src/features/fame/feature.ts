/**
 * „Síň slávy“ at the totems of the settlements (ADR 0065, docs/modules/client-fame.md). It opens by the rules of a talk
 * (docs/modules/npc.md): not in a fight, a character that did not come for it stops first, and a blow ends the reading.
 */
import { ENDS_READING, readingEnds, TOTEM_RANGES, TotemVisit } from '../../fame/totem-visit';
import type { FameTotem } from '../../fame/totems';
import { defineClientFeature } from '../../host/context';
import { endsWalk } from '../../host/intents';
import { KEY_ORDER } from '../../host/parts';
import { CLASS_COLORS, DROPS } from '../../host/tokens';
import { bakedNpcGuide } from '../../npc/npc-guide';
import { PICK_IDS } from '../../render/pick-ids';
import { TotemPlates } from '../../render/totem-plates';
import { createFameHud } from '../../ui/fame/fame-hud';

/** A drop this near (m, like `balance.loot.nearest_radius_m`) and the key at a totem in a fight stays a pickup. */
const FIGHT_LOOT_M = 12;

export const fameFeature = defineClientFeature({
  id: 'fame',
  // A person or a quest object at hand has the key before a totem.
  after: ['npc', 'quests'],
  create(ctx) {
    const { t, me, world, audio, walk, character } = ctx;
    const drops = ctx.use(DROPS);
    const colors = ctx.use(CLASS_COLORS);
    let left = false;

    const hall = createFameHud({
      t,
      slot: ctx.slot,
      guest: character.nameGiven === true,
      load: () => ctx.api((api, token) => api.hallOfFame(token, character.id)),
      classColor: (classId) => colors.of(classId),
      sounds: {
        open: () => audio.ui('menu_open'),
        close: () => audio.ui('menu_close'),
      },
      changed(open) {
        if (open) ctx.windows.opened('fame');
        else {
          if (!left) world?.lookAt(null);
          ctx.windows.closed('fame');
        }
      },
      keysEnabled: ctx.ready,
    });
    const refused = () => ctx.notice('ui.fame.in_combat');
    const open = (totem: FameTotem, walked: boolean) => {
      if (me.dead) return;
      if (me.fighting) {
        refused();
        return;
      }
      if (!walked) walk.halt();
      hall.open();
      world?.lookAt(totem);
    };
    const totems = new TotemVisit({
      ranges: bakedNpcGuide()?.rules ?? TOTEM_RANGES,
      totems: () => plates?.totems ?? [],
      self: () => me.pose(),
      grid: () => walk.grid(),
      keyFree: () => world?.questKeyFree() === true,
      fighting: () => me.fighting,
      taken: () => ctx.keys.taken(KEY_ORDER.place),
      objectInSight: () => ctx.keys.nextAt(KEY_ORDER.place),
      dropNear: () => {
        const self = me.pose();
        return self !== null && drops.near(self, FIGHT_LOOT_M);
      },
      moveTo: (x, z) => walk.to(x, z),
      open,
      isOpen: () => hall.isOpen,
      close: () => hall.close(),
    });
    /** The names in the world, null without WebGL: then nobody ever gets to a totem. */
    const plates: TotemPlates | null =
      world?.addLayer(
        (layer) =>
          new TotemPlates(layer, { atHand: () => totems.atHand(), fighting: () => me.fighting }),
      ) ?? null;
    /** The totem behind a pick id. */
    const totemOf = (pickId: number) => {
      const index = PICK_IDS.totem.indexOf(pickId);
      return plates?.totems.find((totem) => totem.index === index) ?? null;
    };
    const leave = () => {
      totems.cancelIntent();
      hall.close();
    };

    return {
      ...hall.part,
      picks: {
        owns: (pickId) => totemOf(pickId) !== null,
        interact(pickId) {
          const totem = totemOf(pickId);
          if (totem) totems.interact(totem);
        },
      },
      keys: [
        {
          order: KEY_ORDER.place,
          offer() {
            const totem = totems.atHand();
            if (totem) return { take: () => totems.interact(totem) };
            return totems.refusedInFight() ? { take: refused } : null;
          },
        },
      ],
      hears: {
        // A blow on the character, also a miss, or its own on somebody.
        combat_events({ events }) {
          const end = hall.isOpen ? readingEnds(events, me.id, me.unhurt) : null;
          if (end === null) return;
          hall.close();
          if (end === 'attacked') ctx.notice('ui.fame.interrupted');
        },
      },
      otherIntent(kind) {
        if (endsWalk(kind)) totems.cancelIntent();
        if (ENDS_READING.has(kind)) hall.close();
      },
      selfReady: leave,
      roomChanged: leave,
      died: () => hall.close(),
      frame: () => totems.update(),
      dispose() {
        left = true;
        if (plates) world?.removeLayer(plates);
        hall.destroy();
      },
    };
  },
});
