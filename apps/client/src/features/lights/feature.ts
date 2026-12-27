/**
 * P3, P5 (docs/milestones/T2.md §7.4): lights over the sea as one sees them from the quay of Kotvín: the string of nine lamps, each one hung by a finished quest of the
 * own character, the lamp of Pan domácí from afar, and once all nine burn something that answers from the fog at dusk, short, long, short. Nobody says a word about it.
 */
import { defineClientFeature } from '../../host/context';
import { mobTenantOf } from '../../render/figures/mob-tenant';
import { ROOF_LOOKS } from '../../render/figures/roofs';
import { renderCatalog } from '../../render/assets/catalog';
import { nightLightLevel } from '../../render/atmosphere/night-lights';
import { eveningBegan, SeaLights } from '../../render/lights';
import { bakedShoalGuide, shoalZoneOf } from '../../shoals/shoal-guide';
import { bakedTideGuide } from '../../tide/tide-now';
import { bakedWorldGuide } from '../../world-guide';
import { QUESTS_IN_TALK } from '../npc/public';
import { TIDE } from '../tide/public';
import { FarLamp, looksForLight, WANTED_LIGHT, wantedWalk } from './far-lamp';
import { isStringWhole, lightsNow, type LightNow } from './model';

const LOOK_MS = 500;
/** So far he wanders round his home (m). */
const HOME_M = 14;
/** What the log says right after `self` hung there before. */
const OLD_NEWS_MS = 4_000;
/** The answer lets the evening begin first. */
const ANSWER_AFTER_MS = 6_000;
/** So long the light goes on walking after the last look at it. */
const LAST_LOOK_MS = 9_000;
/** The boat puts off where the ferry home lies. */
const PIER = 'boat_home';

export const lightsFeature = defineClientFeature({
  id: 'lights',
  // The sea is asked when it is needed (`find(TIDE)`): naming `tide` here would move it before others that hear the same.
  after: ['quests'],
  create({ find, me, nav, t, world }) {
    const guide = bakedTideGuide();
    const shoals = bakedShoalGuide();
    // A sea without lights over it needs none of this.
    const has =
      Object.values(guide?.zones ?? {}).some(({ lights = [] }) => lights.length > 0) ||
      Object.values(shoals).some(({ tidal }) => tidal.length > 0);
    if (!world || !has) return {};
    const layer = world.addLayer((layers) => new SeaLights(layers));
    const catalog = renderCatalog();
    /** Whoever comes with the tide and carries a lamp on its house. */
    const hasLamp = (mob: string) =>
      mobTenantOf(catalog, mob)?.roof?.some((roof) => ROOF_LOOKS[roof].lamp !== null) === true;
    let far: FarLamp | null = null;
    let farId: number | null = null;
    /** The quest of the light that walks looks for it now. */
    let isWanted = false;
    let lastWantedMs = Number.NEGATIVE_INFINITY;
    let lights: LightNow[] | null = null;
    let stop: (() => void) | null = null;
    let selfAtMs = Number.NEGATIVE_INFINITY;
    let lookedAt = Number.NEGATIVE_INFINITY;
    let night: number | null = null;
    let answersAt: number | null = null;

    const zoneLights = () => {
      const { zones = {} } = guide ?? {};
      return Object.hasOwn(zones, me.zoneId) ? zones[me.zoneId]?.lights : undefined;
    };
    const refresh = () => {
      const store = find(QUESTS_IN_TALK)?.store;
      // A closed log says nothing about what is done.
      if (!store?.who()) return;
      const nowMs = performance.now();
      const before = lights;
      lights = lightsNow(zoneLights(), (questId) => store.isDone(questId));
      if (before && before.every(({ burns }, i) => burns === lights![i]?.burns)) return;
      const fresh =
        nowMs - selfAtMs > OLD_NEWS_MS
          ? lights.find(({ burns, id }) => burns && before?.some((it) => it.id === id && !it.burns))
          : undefined;
      const pier = bakedWorldGuide()?.zones[me.zoneId]?.portals?.find(({ id }) => id === PIER);
      const sea = find(TIDE)?.now();
      // Over dry sand nobody rows: then it simply hangs there.
      const rows = fresh && pier && sea?.phase === 'flood';
      layer.setString(
        lights.filter(({ burns }) => burns),
        rows ? { id: fresh.id, from: pier, nowMs } : undefined,
      );
    };

    let marked = false;
    /** Whoever has him to find sees him on the maps, but only while he is there. */
    const showMark = () => {
      const store = find(QUESTS_IN_TALK)?.store;
      const who = far?.isHome(find(TIDE)?.now() ?? null) ? far.who : null;
      const isMarked = who !== null && store?.wantedMobs().has(who.mob) === true;
      if (isMarked === marked) return;
      marked = isMarked;
      const label = t('ui.shoals.landlord_marker');
      nav.setEvents(
        isMarked ? [{ key: 'tidal', kind: 'step', ...who.at, radius: HOME_M, label }] : [],
        'tidal',
      );
    };

    return {
      bodyChanged(body) {
        if (!('templateId' in body) || body.templateId !== far?.who.mob) return;
        farId = body.id;
        far.sees(body.dead);
      },
      bodyGone(id) {
        if (id !== farId) return;
        farId = null;
        far?.loses();
      },
      selfReady() {
        selfAtMs = performance.now();
        stop ??= find(QUESTS_IN_TALK)?.store.subscribe(refresh) ?? null;
      },
      roomChanged() {
        farId = null;
        far?.loses();
      },
      zoneChanged() {
        const who = shoalZoneOf(shoals, me.zoneId)?.tidal.find(({ mob }) => hasLamp(mob));
        if (who?.mob !== far?.who.mob) far = who ? new FarLamp(who) : null;
        lights = null;
        refresh();
      },
      frame(nowMs) {
        if (answersAt !== null && nowMs >= answersAt) {
          answersAt = null;
          layer.answer(nowMs);
        }
        if (isWanted) lastWantedMs = nowMs;
        // The last look goes on for a moment after the quest has what it wants.
        const walks =
          far && nowMs - lastWantedMs < LAST_LOOK_MS ? wantedWalk(far.who, me.pose(), nowMs) : null;
        if (walks) layer.setFarLamp(walks, WANTED_LIGHT);
        if (nowMs - lookedAt < LOOK_MS) return;
        lookedAt = nowMs;
        const log = find(QUESTS_IN_TALK)?.store;
        isWanted = log !== undefined && looksForLight(log);
        if (!walks) layer.setFarLamp(far?.at(find(TIDE)?.now() ?? null, me.pose()) ?? null);
        showMark();
        const level = nightLightLevel();
        if (eveningBegan(night, level) && lights && isStringWhole(lights))
          answersAt = nowMs + ANSWER_AFTER_MS;
        night = level;
      },
      dispose() {
        stop?.();
        if (marked) nav.setEvents([], 'tidal');
        world.removeLayer(layer);
      },
    };
  },
});
