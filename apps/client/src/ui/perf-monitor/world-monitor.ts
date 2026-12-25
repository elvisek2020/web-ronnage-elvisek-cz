/** „Monitor výkonu“ in the world: what it asks the game for (creatures around, the place, the browser). */
import { isTouchMode, whenTouch } from '../../input/touch-mode';
import type { PlayerSnapshot } from '../../net';
import { bakedNpcGuide, peopleNow } from '../../npc/npc-guide';
import type { WorldView } from '../../render';
import { nearbyCount } from '../../util/intents';
import { inOwnWindow } from '../fullscreen';
import type { WorldHud } from '../screens/world-hud';
import { watchBackground, type Background } from './background';
import { browserName } from './browser-name';
import type { PerfTablet } from './contracts';
import { createPerfMonitor, type PerfMonitor, type PerfMonitorOptions } from './monitor';

/** People within this distance count as „around“ (m). */
const PEOPLE_NEARBY_M = 48;

/** The visit of the world, as far as the monitor reads it. */
export interface MonitoredWorld {
  readonly selfId: number | null;
  readonly zoneId: string | null;
  readonly players: ReadonlyMap<number, PlayerSnapshot>;
  readonly mobs: ReadonlyMap<number, unknown>;
  readonly connection: { ping: PerfMonitorOptions['ping'] };
}

export interface WorldMonitorOptions extends Pick<PerfMonitorOptions, 't' | 'quality' | 'staff'> {
  readonly view: Pick<WorldView, 'setFrameMeter' | 'renderStats' | 'picture'> | null;
  readonly hud: Pick<WorldHud, 'mountMonitor' | 'showNotice'>;
  readonly version: string;
  /** Null while there is none. */
  readonly own: () => MonitoredWorld | null;
  readonly personAt: Parameters<typeof peopleNow>[2];
}

/** Once per page: a visit of the world is shorter than a stay in the background. */
let background: Background | null = null;
/** One function for every visit: `whenTouch` keeps it while no finger comes, and with it all it knows. */
const startBackground = () => void (background ??= watchBackground(document));

/** M6.7: what only a tablet has to say, undefined = a computer. */
function tabletOf(view: WorldMonitorOptions['view']): PerfTablet | undefined {
  if (!isTouchMode()) return undefined;
  return {
    touchPoints: navigator.maxTouchPoints,
    ownWindow: inOwnWindow(window, navigator),
    scale: view?.picture.resolutionScale ?? null,
    picturesLost: view?.picture.picturesLost ?? 0,
    backgroundS: background?.longestS() ?? 0,
  };
}

export function createWorldMonitor(options: WorldMonitorOptions): PerfMonitor {
  const { t, hud, own } = options;
  const self = (active: MonitoredWorld | null) =>
    active?.selfId == null ? undefined : active.players.get(active.selfId);
  whenTouch(startBackground);
  const monitor = createPerfMonitor({
    t,
    view: options.view,
    quality: options.quality,
    staff: options.staff,
    ping: (answer) => own()?.connection.ping(answer),
    around: () => {
      const active = own();
      const at = self(active);
      if (!active || !at) return null;
      const people = peopleNow(bakedNpcGuide(), active.zoneId ?? '', options.personAt).filter(
        (person) => Math.hypot(person.x - at.x, person.z - at.z) <= PEOPLE_NEARBY_M,
      );
      const bots = [...active.players.values()].filter((player) => player.bot).length; // M4.19
      return {
        players: nearbyCount(new Set(active.players.keys()), active.selfId) - bots,
        mobs: active.mobs.size,
        people: people.length,
        bots,
      };
    },
    place: () => {
      const active = own();
      const at = self(active);
      const tablet = tabletOf(options.view);
      return {
        at: new Date().toLocaleString(document.documentElement.lang || undefined),
        version: options.version,
        zone: active?.zoneId ?? null,
        position: at ? { x: at.x, z: at.z } : null,
        browser: browserName(navigator.userAgent, t),
        viewport: {
          width: window.innerWidth,
          height: window.innerHeight,
          pixelRatio: window.devicePixelRatio,
        },
        ...(tablet && { tablet }),
      };
    },
    notice: (i18nKey) => hud.showNotice(i18nKey),
  });
  hud.mountMonitor(monitor.element);
  return monitor;
}
