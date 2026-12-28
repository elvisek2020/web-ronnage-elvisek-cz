/** Waystones, discoveries and fast travel (M6.2, docs/modules/client-travel.md): `ui/travel` in the world. */
import { toAdminGmResult } from '../../admin/admin-model';
import { defineClientFeature } from '../../host/context';
import { on } from '../../host/messages';
import { MAP, QUEST_GUIDE, STAFF_COMMANDS, VEIL } from '../../host/tokens';
import {
  toDiscoveries,
  toDiscoveryFound,
  toTravelRejected,
  toTravelState,
  waystoneTravelPayload,
} from '../../net/world-messages';
import { createWorldTravel } from '../../ui/travel';
import { AREA_FADE_MS } from '../../ui/world-loading';
import { PARTY } from '../party/public';
import { PORTALS } from '../portals/public';
import { TRAVEL } from './public';

export const travelFeature = defineClientFeature({
  id: 'travel',
  create(ctx) {
    const { t, hud, guide, nav, world, me, intents } = ctx;
    const map = ctx.use(MAP);
    const quests = ctx.use(QUEST_GUIDE);
    const staff = ctx.use(STAFF_COMMANDS);
    const veil = ctx.use(VEIL);
    const travel = createWorldTravel({
      t,
      host: hud.element,
      column: hud.rightColumn,
      guide,
      // A movement intent (ADR 0040): `move_to`, `steer` and `stop` cancel the channel on the server.
      send: (to) =>
        intents.start('travel', (seq) =>
          ctx.send('waystone_travel', waystoneTravelPayload(to, seq)),
        ) !== null,
      sendStaff: (payload) => staff.send(payload),
      // M4.17: every walk and attack of before stays behind, like on an ordinary trip.
      onStaffJump: () => intents.began('staff_jump'),
      notice: ctx.notice,
      journal: ctx.journal,
      nav,
      openMap: () => map.toggle(),
      announceDiscovery: (name) => quests.announceDiscovery(name),
      questGoal: (from) => quests.goalFrom(from),
      portalNameKey: (id) => ctx.find(PORTALS)?.nameKeyOf(id) ?? null,
      meeting: () => ctx.find(PARTY)?.meeting() ?? null,
      selfPose: () => me.pose(),
      mapKey: () => ctx.keyText('map') ?? t('ui.keybind.unbound'),
      effects: {
        awaken: (id) => world?.playWaystoneAwakening(id),
        vista: (yaw, tilt, distance, seconds) => world?.rig.playVista(yaw, tilt, distance, seconds),
        chime: () => ctx.audio.levelUp(),
        discovered: (ids) => world?.setDiscoveredWaystoneIds(ids),
      },
    });
    ctx.provide(TRAVEL, travel);

    /** A stone is called now: both shine in the world. */
    let calling = false;

    /** The last moment of an own cast: the veil closes before the jump arrives. */
    const closeVeil = (nowMs: number) => {
      const channel = travel.model?.channel;
      const leftMs = channel ? channel.endsAt - nowMs : -1;
      if (leftMs >= 0 && leftMs <= AREA_FADE_MS) veil.close();
    };

    return {
      messages: {
        discoveries: on(toDiscoveries, (message) => travel.discoveries(message)),
        discovery_found: on(toDiscoveryFound, (message) => travel.discoveryFound(message)),
        travel_state: on(toTravelState, (message) => {
          travel.travelState(message);
          const calls = message.to !== null;
          // The message also comes after every `self` and only for its cooldown.
          if (calls || calling) world?.setTravelling(calls ? message.castMs : null);
          calling = calls;
          // R2.4: the arch itself answers, too; a message without `portal` ends that as well.
          ctx
            .find(PORTALS)
            ?.channel(
              message.portal === true ? message : { ...message, to: null },
              performance.now(),
            );
        }),
        travel_rejected: on(toTravelRejected, (message) => travel.travelRejected(message)),
        gm_result: on(toAdminGmResult, (message) => travel.staffResult(message)),
      },
      roomChanged: () => {
        travel.roomChanged();
        // The world was cleared with the old room.
        calling = false;
      },
      zoneChanged: (zone) => travel.setZone(zone),
      // By the state, not by `died` or a frame: „you wake at …“ follows also a death nobody saw drawn.
      selfChanged: ({ dead }) => travel.setDead(dead),
      frame: closeVeil,
      dispose: () => travel.destroy(),
    };
  },
});
