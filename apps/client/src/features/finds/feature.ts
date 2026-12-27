/**
 * What the ebb leaves (P1, docs/milestones/T1.md §7.3, docs/modules/client-finds.md): one find a day on the sand beside the chain, dug out like an
 * object of a quest (`quest_use` of `FIND_OBJECT_ID`), then on the shelf in Brodec. The server says what the character has and at which place
 * today's lies; which one it is follows from the content. The shelf opens by the rules of a totem of the hall of fame. A content without finds:
 * nothing is made, the two messages have a listener that does nothing.
 */
import { FIND_OBJECT_ID } from '@ronnage/content-schema';
import type { FindsMessage } from '@ronnage/protocol';
import { ENDS_READING, readingEnds, TOTEM_RANGES, TotemVisit } from '../../fame/totem-visit';
import { defineClientFeature } from '../../host/context';
import { endsWalk } from '../../host/intents';
import { on } from '../../host/messages';
import { KEY_ORDER } from '../../host/parts';
import { DROPS, PEOPLE, QUEST_CASTING, QUEST_GUIDE } from '../../host/tokens';
import { QuestUseIntent } from '../../input/quest-use-intent';
import { toFindFound, toFinds } from '../../net/tide-messages';
import { bakedNpcGuide } from '../../npc/npc-guide';
import { loadQuestCatalog } from '../../quests/quest-catalog';
import { FIND_LABEL_M, FindThings } from '../../render/finds';
import { PICK_IDS } from '../../render/pick-ids';
import { bakedTideGuide } from '../../tide/tide-now';
import { createFindCard } from './card';
import { isNear, NO_FINDS, openFind, type OpenFind, type ZoneFinds } from './model';
import { createShelfHud } from './shelf-window';

/** Index in `PICK_IDS.find`. */
const FIND = 0;
const SHELF = 1;
/** How often the maps ask whether the character is near the shore (ms). */
const NEAR_EVERY_MS = 1_000;
/** A drop this near (m, like `balance.loot.nearest_radius_m`) and the key at the shelf in a fight stays a pickup. */
const FIGHT_LOOT_M = 12;

export const findsFeature = defineClientFeature({
  id: 'finds',
  after: ['quests'],
  create(ctx) {
    const guide = bakedTideGuide();
    if (!Object.values(guide?.zones ?? {}).some(({ finds }) => finds))
      return {
        messages: {
          finds: on(toFinds, () => undefined),
          find_found: on(toFindFound, () => undefined),
        },
      };
    const { audio, hud, journal, me, nav, notice, send, t, use, walk, world } = ctx;
    const drops = use(DROPS);
    const casting = use(QUEST_CASTING);
    const moments = use(QUEST_GUIDE);
    const calm =
      typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    let zone: ZoneFinds | null = null;
    let state: FindsMessage = NO_FINDS;
    let find: OpenFind | null = null;
    /** `rules.use_radius_m` of the quests, for the find as for their objects; 0 = not loaded yet, nobody digs. */
    let reachM = 0;
    let intent = new QuestUseIntent(0);
    let digging = false;
    let near = false;
    let askedAtMs = Number.NEGATIVE_INFINITY;
    let left = false;
    void loadQuestCatalog().then((catalog) => {
      if (left || !catalog) return;
      reachM = catalog.rules.use_radius_m;
      intent = new QuestUseIntent(reachM);
    });
    casting.name(FIND_OBJECT_ID, () => t('ui.finds.digging'));

    const card = createFindCard(t);
    hud.element.append(card.element);
    const window = createShelfHud({
      t,
      slot: ctx.slot,
      sounds: { open: () => audio.ui('menu_open'), close: () => audio.ui('menu_close') },
      changed(open) {
        if (open) ctx.windows.opened('finds');
        else {
          if (!left) world?.lookAt(null);
          ctx.windows.closed('finds');
        }
      },
      keysEnabled: ctx.ready,
    });

    // --- the find on the sand ------------------------------------------------------------------------
    const metres = () => {
      const self = me.pose();
      return self && find ? Math.hypot(find.x - self.x, find.z - self.z) : Number.POSITIVE_INFINITY;
    };
    const mayDig = () =>
      find !== null && !digging && !me.dead && !me.fighting && world?.questKeyFree() === true;
    const atHand = () => (mayDig() && metres() <= reachM ? find : null);
    const inSight = () => (mayDig() && metres() <= FIND_LABEL_M ? find : null);
    const pointOf = ({ place, x, z }: OpenFind) => ({
      objectId: FIND_OBJECT_ID,
      index: place,
      x,
      z,
    });
    const dig = () => {
      if (send('quest_use', { objectId: FIND_OBJECT_ID })) intent.sent(performance.now());
    };
    const interact = (thing: OpenFind) => {
      const self = me.pose();
      if (!self || digging || reachM === 0) return;
      const point = pointOf(thing);
      const plan = intent.plan(point, self, performance.now());
      if (plan === 'use') dig();
      // The walk is an own intent like any other and forgets the one before it, so this one comes after.
      else if (plan === 'walk' && walk.to(point.x, point.z)) intent.walk(point);
    };
    const offer = (thing: OpenFind | null) =>
      thing && { take: () => interact(thing), at: { x: thing.x, z: thing.z } };
    /** While he digs one more press is no wish for loot or a word. */
    const goesOn = () => (digging ? { take: () => undefined } : null);

    // --- the shelf -------------------------------------------------------------------------------------
    const shelf = new TotemVisit({
      ranges: bakedNpcGuide()?.rules ?? TOTEM_RANGES,
      totems: () => (zone ? [{ index: SHELF, ...zone.shelf }] : []),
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
      open(at, walked) {
        if (me.dead || !zone) return;
        if (me.fighting) return notice('ui.finds.in_combat');
        if (!walked) walk.halt();
        window.open(zone, state);
        world?.lookAt(at);
      },
      isOpen: () => window.isOpen,
      close: () => window.close(),
    });

    const layer =
      world?.addLayer(
        (layers) =>
          new FindThings(layers, {
            findLabel: t('ui.finds.plate'),
            shelfLabel: t('ui.finds.shelf'),
            atHand: () => (atHand() ? 'find' : shelf.atHand() ? 'shelf' : null),
            digging: () => digging,
            calm,
          }),
      ) ?? null;
    const freePeople = use(PEOPLE).addThingAtHand(() => digging || atHand() !== null);

    const showMaps = () =>
      nav.setFind(find && { label: t('ui.finds.marker'), x: find.x, z: find.z, near });
    /** `taken` = the thing that goes was dug out just now. */
    const refresh = (taken = false) => {
      const before = find;
      find = openFind(zone, state);
      if (before?.place !== find?.place || before?.id !== find?.id) intent.cancel();
      layer?.setThing(find, taken);
      layer?.setShelf(zone?.shelf ?? null, zone?.ids ?? [], state.found);
      near = find !== null && isNear(find, me.pose());
      if (zone) window.update(zone, state);
      showMaps();
    };
    const forget = () => {
      intent.cancel();
      shelf.cancelIntent();
      window.close();
    };

    return {
      ...window.part,
      messages: {
        finds: on(toFinds, (message) => {
          // Before `find_found` when the database was slow: it lies there no more, the card comes later.
          const taken = message.found.length > state.found.length && find !== null;
          state = message;
          refresh(taken);
        }),
        find_found: on(toFindFound, ({ id }) => {
          if (!state.found.includes(id)) state = { found: [...state.found, id], place: null };
          refresh(true);
          const total = zone?.ids.length ?? 0;
          const count = state.found.length;
          journal({ i18nKey: 'ui.finds.journal', params: { name: t(`find.${id}.name`) } });
          moments.afterMoment(() => {
            if (left) return;
            card.show(id, count, total);
            audio.ui(count >= total ? 'quest_complete' : 'quest_progress');
          });
        }),
      },
      hears: {
        combat_events({ events }) {
          if (window.isOpen && readingEnds(events, me.id, me.unhurt) !== null) window.close();
        },
      },
      picks: {
        owns: (pickId) => PICK_IDS.find.indexOf(pickId) !== null,
        interact(pickId) {
          const index = PICK_IDS.find.indexOf(pickId);
          if (index === FIND && find && !me.dead) interact(find);
          if (index === SHELF && zone) shelf.interact({ index: SHELF, ...zone.shelf });
        },
      },
      keys: [
        { order: KEY_ORDER.object, offer: () => goesOn() ?? offer(atHand()) },
        {
          order: KEY_ORDER.place,
          offer() {
            const at = shelf.atHand();
            return at && { take: () => shelf.interact(at) };
          },
        },
        { order: KEY_ORDER.in_sight, offer: () => offer(inSight()) },
      ],
      otherIntent(kind) {
        if (endsWalk(kind)) {
          intent.cancel();
          shelf.cancelIntent();
        }
        if (ENDS_READING.has(kind)) window.close();
      },
      selfReady: forget,
      roomChanged() {
        forget();
        card.hide();
        // The room says it again after its `self`.
        state = NO_FINDS;
        refresh();
      },
      zoneChanged() {
        const { zones } = guide!;
        zone = (Object.hasOwn(zones, me.zoneId) ? zones[me.zoneId]?.finds : null) ?? null;
        refresh();
      },
      died: forget,
      frame(nowMs) {
        const digs = casting.objectAt(nowMs) === FIND_OBJECT_ID;
        if (digs !== digging) {
          digging = digs;
          if (digs) {
            intent.cancel();
            world?.setUsing(true, find);
          }
        }
        shelf.update();
        const self = digging || me.dead ? null : me.pose();
        if (self && intent.arrived(self, nowMs)) dig();
        if (nowMs - askedAtMs < NEAR_EVERY_MS) return;
        askedAtMs = nowMs;
        const was = near;
        near = find !== null && isNear(find, me.pose());
        if (near !== was) showMaps();
      },
      dispose() {
        left = true;
        freePeople();
        card.hide();
        card.element.remove();
        if (layer) world?.removeLayer(layer);
        window.destroy();
      },
    };
  },
});
