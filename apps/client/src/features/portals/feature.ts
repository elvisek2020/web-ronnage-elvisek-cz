/**
 * Portals of the zone (R2.4, docs/modules/client-portals.md): the arch in its three looks, `F`, click and tap, the walk to it and the mark on
 * the atlas. The messages stay with `travel` (`travel_state` with `portal`, `travel_rejected`), which stands behind this feature
 * and tells it through `PORTALS`: the other way round `travel` would move in the order of the features. A zone without portals: nothing
 * is made.
 */
import { defineClientFeature } from '../../host/context';
import { endsWalk } from '../../host/intents';
import { KEY_ORDER } from '../../host/parts';
import { PEOPLE } from '../../host/tokens';
import { metresTo, nearestSpot, SpotVisit } from '../../input/spot-visit';
import { portalUsePayload } from '../../net/world-messages';
import { portalsNow, type PortalNow } from '../../portals/portal-look';
import { PICK_IDS } from '../../render/pick-ids';
import { PORTAL_LABEL_M, PortalGates } from '../../render/portals';
import { zoneGuideOf } from '../../world-guide';
import { ENCOUNTERS } from '../encounters/public';
import { QUESTS_IN_TALK } from '../npc/public';
import { PORTALS } from './public';

/** What the room tells right after `self` was so before the character came (ms). */
const OLD_NEWS_MS = 2_500;

/**
 * The first look around behind an arch that called: out of it, a little to the side, low enough for the sky. Any own step gives the view
 * back, and it is played once.
 */
const FIRST_LOOK = { asideDeg: 38, tiltDeg: 6, distanceM: 24, seconds: 7 } as const;
/** He came out there (m), and the jump follows the end of the channel within this time (ms). */
const CAME_OUT_M = 2;
const COMES_OUT_MS = 2_500;
/** A channel that ends so shortly before its time was not broken (ms). */
const NEARLY_MS = 500;

export const portalsFeature = defineClientFeature({
  id: 'portals',
  after: ['quests'],
  create(ctx) {
    const { audio, find, guide, intents, me, nav, notice, provide, send, t, walk, world } = ctx;
    if (!Object.values(guide?.zones ?? {}).some(({ portals }) => portals?.length)) return {};
    const store = find(QUESTS_IN_TALK)?.store;
    const people = find(PEOPLE);
    const calm =
      typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    let now: readonly PortalNow[] = [];
    let selfAtMs = Number.NEGATIVE_INFINITY;
    /** The own way through one, as the server last said it. */
    let channel: { index: number; endsAtMs: number; totalMs: number } | null = null;
    /** The way through an arch that called ended a moment ago, and those that were looked out of already. */
    let coming: { readonly index: number; readonly untilMs: number } | null = null;
    const lookedOut = new Set<string>();
    let looking = false;

    const lookOut = (nowMs: number) => {
      if (!coming) return;
      const portals = zoneGuideOf(guide, me.zoneId).portals ?? [];
      const through = portals[coming.index];
      const self = me.pose();
      if (!through || nowMs > coming.untilMs) coming = null;
      if (!through || !self || metresTo(through.arrive, self) > CAME_OUT_M) return;
      coming = null;
      lookedOut.add(through.id);
      const { arrive } = through;
      const others = portals.filter(({ id }) => id !== through.id);
      const [back] = others.sort((a, b) => metresTo(a, arrive) - metresTo(b, arrive));
      if (!back || calm) return;
      const outDeg = (Math.atan2(arrive.x - back.x, arrive.z - back.z) * 180) / Math.PI;
      const { asideDeg, distanceM, seconds, tiltDeg } = FIRST_LOOK;
      world?.rig.playVista(outDeg + asideDeg, tiltDeg, distanceM, seconds);
      looking = true;
    };
    const lookBack = () => {
      if (looking) world?.rig.endVista();
      looking = false;
    };

    const awake = () => now.filter(({ look }) => look !== 'asleep');
    const keyFree = () =>
      !me.dead && !me.fighting && channel === null && world?.questKeyFree() === true;
    const atHand = (): PortalNow | null => {
      const self = keyFree() ? me.pose() : null;
      return self && nearestSpot(awake(), self, ({ useRadiusM }) => useRadiusM);
    };

    const visit = new SpotVisit<PortalNow>({
      self: () => me.pose(),
      grid: () => walk.grid(),
      moveTo: (x, z) => walk.to(x, z),
      // A movement intent like a trip from a stone (ADR 0040): whatever the player does later breaks it.
      use: ({ id }) =>
        intents.start('travel', (seq) => send('portal_use', portalUsePayload(id, seq))) !== null,
    });

    const layer =
      world?.addLayer(
        (layers) =>
          new PortalGates(layers, {
            label: ({ look, nameKey }) => (look === 'asleep' ? t('ui.portal.asleep') : t(nameKey)),
            atHand: () => atHand()?.index ?? null,
            going(nowMs) {
              if (!channel) return null;
              const { endsAtMs, index, totalMs } = channel;
              return { index, share: Math.min(Math.max(1 - (endsAtMs - nowMs) / totalMs, 0), 1) };
            },
            quiet: () => me.fighting || find(ENCOUNTERS)?.own() != null,
            calm,
          }),
      ) ?? null;
    const freePeople = people?.addThingAtHand(() => atHand() !== null);

    const refresh = () => {
      const before = now;
      const portals = zoneGuideOf(guide, me.zoneId).portals ?? [];
      const old = performance.now() - selfAtMs < OLD_NEWS_MS;
      now = portalsNow(portals, store?.who() ?? null, before);
      const same = ({ id, look }: PortalNow, i: number) =>
        before[i]?.id === id && before[i]?.look === look;
      if (now.length === before.length && now.every(same)) return;
      layer?.setPortals(now, old);
      nav.setPortals(
        now.flatMap(({ boat, id, index, look, nameKey, x, z }) => {
          if (look !== 'open') return [];
          const words = boat ? 'ui.portal.boat.marker' : 'ui.portal.marker';
          const boatTo = boat && portals[index]?.arrive;
          return [{ id, label: t(words, { name: t(nameKey) }), x, z, ...(boatTo && { boatTo }) }];
        }),
      );
      const { walkingTo } = visit;
      if (walkingTo && !awake().some(({ id }) => id === walkingTo.id)) visit.cancel();
      // It wakes before the eyes of the character that has just taken the quest.
      const self = me.pose();
      const woke = now.find(
        ({ look, id }) =>
          look === 'calling' && before.find((one) => one.id === id)?.look === 'asleep',
      );
      if (!old && woke && self && metresTo(woke, self) <= PORTAL_LABEL_M * 3)
        audio.soundAt('gate_wake', woke);
    };
    const stop = store?.subscribe(refresh);

    provide(PORTALS, {
      nameKeyOf: (id) => now.find((portal) => portal.id === id)?.nameKey ?? null,
      channel({ castMs, remainingMs, to }, nowMs) {
        const portal = now.find(({ id }) => id === to);
        if (portal && !channel) audio.soundAt('gate_open', portal);
        const last = channel && now.find(({ index }) => index === channel?.index);
        const isOver = channel !== null && nowMs >= channel.endsAtMs - NEARLY_MS;
        if (!portal && isOver && last?.look === 'calling' && !lookedOut.has(last.id))
          coming = { index: last.index, untilMs: nowMs + COMES_OUT_MS };
        channel = portal
          ? { index: portal.index, endsAtMs: nowMs + remainingMs, totalMs: Math.max(castMs, 1) }
          : null;
        if (portal) world?.lookAt(portal);
      },
    });
    const forget = () => {
      channel = null;
      coming = null;
      lookBack();
      visit.cancel();
    };
    const offer = (portal: PortalNow | null) =>
      portal && { take: () => visit.interact(portal, performance.now()), at: portal };

    return {
      picks: {
        owns: (pickId) => PICK_IDS.portal.indexOf(pickId) !== null,
        interact(pickId) {
          const portal = awake().find(({ index }) => index === PICK_IDS.portal.indexOf(pickId));
          if (!portal || me.dead || channel) return;
          if (me.fighting) notice('error.travel_in_combat');
          else visit.interact(portal, performance.now());
        },
      },
      // Only at hand: from farther away the key would lead back down whoever has just come up.
      keys: [{ order: KEY_ORDER.portal, offer: () => offer(atHand()) }],
      otherIntent(kind) {
        if (endsWalk(kind)) visit.cancel();
        lookBack();
      },
      selfReady() {
        selfAtMs = performance.now();
        forget();
      },
      roomChanged: forget,
      zoneChanged: refresh,
      died: forget,
      frame(nowMs) {
        visit.update(nowMs);
        lookOut(nowMs);
      },
      dispose() {
        stop?.();
        freePeople?.();
        if (layer) world?.removeLayer(layer);
      },
    };
  },
});
