/**
 * M6.2 waystones and discoveries in the world HUD (docs/milestones/M6.2.md §12.2,
 * docs/modules/client-travel.md). One controller per world visit: it subscribes the four M6.2
 * owner messages on every room (`net/world-messages.ts`), keeps `TravelModel` current, feeds the
 * nav HUD (atlas discoveries, the stone the character stands at), shows the travel panel, the
 * channel bar, notices, toasts and Deník lines, and calls the render effects (waystone awakening
 * by W3, the vista camera move by W4) when the app provides them. The app wires it with a few
 * `// M6.2` lines; it sends `waystone_travel` through `send`.
 */
import type { WorldGuide } from '@ronnage/content-schema';
import type { ZoneInfo } from '@ronnage/protocol';
import type { JournalEntry } from '../../chat/journal';
import type { MessageParams, Translate } from '../../i18n/translator';
import { watchWorldMessages, type WorldMessageRoom } from '../../net/world-messages';
import { zoneGuideOf } from '../../world-guide';
import { isRegionArea } from '../nav/area-tracker';
import type { QuestGoal } from '../nav/quest-map';
import { nearestTo, TravelModel, type TravelText } from './travel-model';
import { createTravelUi, type DiscoveryToastView, type TravelPanelStone } from './travel-ui';

export { TravelModel } from './travel-model';

/** Pose / panel refresh period (ms). */
export const TRAVEL_TICK_MS = 200;
/** How long the vista camera move lasts (s, docs/world bible §8). */
export const VISTA_SECONDS = 6;

/** Render hooks (W3/W4: `WorldView.playWaystoneAwakening`, `CameraRig.playVista`); each optional. */
export interface TravelEffects {
  /** `WorldView.playWaystoneAwakening(id)`: rune ring, light pillar, bloom (W3/W4). */
  awaken?(waystoneId: string): void;
  /** `CameraRig.playVista(yawDeg, tiltDeg, distanceM, seconds)` (W4). */
  vista?(yawDeg: number, tiltDeg: number, distanceM: number, seconds: number): void;
  /** A celebratory one-shot (bell) for a waystone discovery. */
  chime?(): void;
  /** `WorldView.setDiscoveredWaystones` (W3): ids of the known stones after every change. */
  discovered?(waystones: ReadonlySet<string>): void;
}

export interface WorldTravelOptions {
  t: Translate;
  /** The world HUD element (the panel, bar, veil and toasts are appended to it). */
  host: HTMLElement;
  /** M6.1: right column of the HUD (`WorldHud.rightColumn`) for the waystone panel. */
  column?: HTMLElement;
  guide: WorldGuide | null;
  /** Sends `waystone_travel {to, seq}`; false when nothing was sent. */
  send(to: string): boolean;
  notice(key: string, params?: MessageParams): void;
  journal(entry: JournalEntry): void;
  /** Atlas / minimap side of the nav HUD. */
  nav: {
    setDiscoveries(waystones: ReadonlySet<string>, landmarks: ReadonlySet<string>): void;
    setNearWaystone(id: string | null): void;
    toggleMap(): void;
    readonly mapOpen: boolean;
  };
  /**
   * The map button of the waystone panel: opens the map like the `map` key (the first-steps guide
   * and the window buttons follow). Without it the nav HUD opens it directly.
   */
  openMap?(): void;
  /**
   * M6.1: a discovery waits for its turn at the top of the screen (`ui/quests/quests-ui.ts`);
   * `showDiscovery` then draws the oldest one that waits. Without it the toast shows at once.
   */
  announceDiscovery?(name: string): void;
  /** M6.1: where the tracked quests go on: the known stone nearest to it carries the mark. */
  questGoal?(from: { x: number; z: number }): QuestGoal | null;
  selfPose(): { x: number; z: number } | null;
  /** Current text of the `map` key. */
  mapKey(): string;
  effects?: TravelEffects;
  now?: () => number;
}

export interface WorldTravel {
  /** `welcome`: the zone (its guide: stones, respawn points, areas). */
  setZone(zone: ZoneInfo): void;
  /** `onRoom`: subscribe the M6.2 messages of the new room (null = gone). */
  setRoom(room: WorldMessageRoom | null): void;
  /** Panel button / atlas click: travel to a known stone. */
  travelTo(stoneId: string): void;
  /** Own `dead` flag (a dead → alive change looks for a relocated respawn). */
  setDead(dead: boolean): void;
  /** False hides the panel (game menu open, world hidden). */
  setActive(active: boolean): void;
  readonly model: TravelModel | null;
  /** M6.1: the turn of the oldest waiting discovery, and its end. */
  showDiscovery(): void;
  hideDiscovery(): void;
  destroy(): void;
}

export function createWorldTravel(options: WorldTravelOptions): WorldTravel {
  const { t } = options;
  const now =
    options.now ?? (() => (typeof performance === 'undefined' ? Date.now() : performance.now()));
  let model: TravelModel | null = null;
  let zone: ZoneInfo | null = null;
  let stopWatch: (() => void) | null = null;
  let active = true;
  let destroyed = false;
  let dead = false;
  /** M6.1: discoveries whose turn has not come yet. */
  const waiting: DiscoveryToastView[] = [];

  const ui = createTravelUi({
    t,
    travel: (id) => travelTo(id),
    openMap: () => {
      if (options.nav.mapOpen) return;
      if (options.openMap) options.openMap();
      else options.nav.toggleMap();
    },
  });
  for (const element of ui.elements) {
    // M6.1: the panel leads the right column, the tracked quests stand under it.
    const column = element.classList.contains('travel-panel') ? options.column : undefined;
    (column ?? options.host).append(element);
  }

  const say = (text: TravelText) => options.notice(text.key, text.params);

  const regionLevels = (x: number, z: number): string | null => {
    if (!zone) return null;
    const guide = zoneGuideOf(options.guide, zone.id);
    for (const area of guide.areas) {
      if (!isRegionArea(area) || !area.levelRange) continue;
      const r = area.rect;
      if (x < r.x || z < r.z || x >= r.x + r.width || z >= r.z + r.depth) continue;
      const { min, max } = area.levelRange;
      return min === max
        ? t('ui.atlas.region_level', { level: min })
        : t('ui.atlas.region_levels', { min, max });
    }
    return null;
  };

  const refreshPanel = () => {
    if (!model) return;
    const near = model.near;
    if (!active || dead || !near || model.channel) {
      ui.showPanel(null);
      return;
    }
    const left = model.cooldownLeft(now());
    const pose = options.selfPose();
    const goal = (pose && options.questGoal?.(pose)) ?? null;
    const nearest = goal && nearestTo(goal, model.knownStones());
    const stones: TravelPanelStone[] = model.stones.map((stone) => ({
      ...(goal && stone === nearest ? { quest: { kind: goal.kind, goal: goal.goal } } : {}),
      id: stone.id,
      name: t(stone.nameKey),
      levels: regionLevels(stone.x, stone.z),
      state: stone.id === near.id ? 'here' : model?.isKnown(stone.id) ? 'travel' : 'unknown',
    }));
    ui.showPanel({
      hereName: t(near.nameKey),
      stones,
      cooldown:
        left > 0
          ? { key: 'ui.travel.cooldown', params: { seconds: Math.ceil(left / 1000) } }
          : null,
      mapKey: options.mapKey(),
    });
  };

  const pushDiscoveries = () => {
    if (!model) return;
    options.nav.setDiscoveries(model.waystones, model.landmarks);
    options.effects?.discovered?.(model.waystones);
  };

  const tick = () => {
    if (!model || destroyed) return;
    const pose = options.selfPose();
    if (dead || !pose) {
      if (model.clearNear()) options.nav.setNearWaystone(null);
    } else {
      if (model.updatePose(pose.x, pose.z)) options.nav.setNearWaystone(model.near?.id ?? null);
      if (zone) {
        const line = model.respawnArrival(pose.x, pose.z, now(), {
          x: zone.spawnX,
          z: zone.spawnZ,
        });
        if (line) {
          say(line);
          options.journal({ i18nKey: line.key, ...(line.params ? { params: line.params } : {}) });
        }
      }
    }
    refreshPanel();
  };
  const timer = setInterval(tick, TRAVEL_TICK_MS);

  function travelTo(stoneId: string) {
    if (!model || destroyed) return;
    const refusal = model.precheck(stoneId, now());
    if (refusal) {
      say(refusal);
      return;
    }
    options.send(stoneId);
  }

  const handlers = {
    discoveries: (message: Parameters<TravelModel['applyDiscoveries']>[0]) => {
      if (!model) return;
      model.applyDiscoveries(message);
      pushDiscoveries();
      tick();
    },
    discoveryFound: (message: Parameters<TravelModel['found']>[0]) => {
      if (!model) return;
      const shown = model.found(message);
      pushDiscoveries();
      if (!shown) return;
      const toast = { kind: shown.kind, name: shown.name, text: shown.toast };
      if (options.announceDiscovery) {
        waiting.push(toast);
        options.announceDiscovery(shown.name);
      } else ui.toast(toast);
      options.journal({
        i18nKey: shown.journal.key,
        ...(shown.journal.params ? { params: shown.journal.params } : {}),
      });
      if (shown.kind === 'waystone') {
        options.effects?.awaken?.(shown.id);
        options.effects?.chime?.();
      }
      if (shown.vista) {
        options.effects?.vista?.(
          shown.vista.yawDeg,
          shown.vista.tiltDeg,
          shown.vista.distanceM,
          VISTA_SECONDS,
        );
      }
      tick();
    },
    travelState: (message: Parameters<TravelModel['applyTravelState']>[0]) => {
      if (!model) return;
      const change = model.applyTravelState(message, now());
      const channel = model.channel;
      ui.showChannel(
        channel
          ? {
              name: channel.name,
              remainingMs: Math.max(0, channel.endsAt - now()),
              totalMs: channel.totalMs,
            }
          : null,
      );
      // A channel started from the atlas: close it, the character and the bar are what matter now.
      if (change.kind === 'started' && options.nav.mapOpen) options.nav.toggleMap();
      if (change.kind === 'arrived') {
        ui.flash();
        if (change.name) options.notice('ui.travel.arrived', { name: change.name });
      } else if (change.kind === 'interrupted') {
        options.notice('ui.travel.interrupted');
      }
      refreshPanel();
    },
    travelRejected: (message: Parameters<TravelModel['rejected']>[0]) => {
      if (!model) return;
      say(model.rejected(message));
    },
  };

  return {
    setZone(next) {
      if (zone?.id === next.id && model) {
        zone = next;
        return;
      }
      zone = next;
      model = new TravelModel(
        zoneGuideOf(options.guide, next.id),
        t,
        options.guide?.travel?.waystoneUseRadiusM ?? 0,
      );
      ui.showChannel(null);
      pushDiscoveries();
      tick();
    },
    setRoom(room) {
      stopWatch?.();
      stopWatch = null;
      model?.resetRoom();
      ui.showChannel(null);
      ui.showPanel(null);
      if (room && !destroyed) stopWatch = watchWorldMessages(room, handlers);
    },
    travelTo,
    showDiscovery() {
      const next = waiting.shift();
      if (next) ui.toast(next);
    },
    hideDiscovery: () => ui.hideToast(),
    setDead(next) {
      if (next === dead) return;
      const wasDead = dead;
      dead = next;
      if (wasDead && !next) model?.respawned(now());
      if (next) ui.showChannel(null);
      tick();
    },
    setActive(next) {
      active = next;
      refreshPanel();
    },
    get model() {
      return model;
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      clearInterval(timer);
      stopWatch?.();
      stopWatch = null;
      ui.destroy();
    },
  };
}
